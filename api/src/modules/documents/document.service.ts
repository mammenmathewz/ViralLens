import { createHash, randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { basename } from "node:path";
import { AppError } from "../../common/errors/app-error.js";
import { storageFailure, type StorageProvider } from "../../infrastructure/storage/local-storage.provider.js";
import { logger } from "../../common/utils/logger.js";
import type { DocumentRepository } from "./document.repository.js";
import type { Filters } from "./document.schema.js";

async function inspect(path:string) {
  const file = await open(path,"r");
  try {
    const signature = Buffer.alloc(5);
    await file.read(signature,0,5,0);
    if (!signature.equals(Buffer.from("%PDF-"))) throw new AppError(400,"INVALID_PDF","Missing PDF signature");
    const hash = createHash("sha256");
    for await (const block of file.createReadStream({start:0,autoClose:false})) hash.update(block);
    return hash.digest("hex");
  } finally { await file.close(); }
}
type Upload = { path:string; originalname:string; size:number };
export class DocumentService {
  constructor(private readonly repo:DocumentRepository, readonly storage:StorageProvider) {}
  retry(owner:string,id:string) { return this.repo.retry(owner,id); }
  list(owner:string, filters:Filters) { return this.repo.list(owner,filters); }
  details(owner:string,id:string) { return this.repo.details(owner,id); }
  async upload(owner:string, file:Upload, options:{name?:string;allowDuplicateFilename:boolean}, replace?:string) {
    if (replace) await this.repo.details(owner,replace);
    const checksum = await inspect(file.path);
    const originalFilename = basename(file.originalname.replaceAll("\\","/")).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,"_").trim().slice(0,200) || "document.pdf";
    const id = randomUUID();
    const key = owner + "/" + id + ".pdf";
    try { await this.storage.upload(key,file.path); } catch { throw storageFailure(); }
    let document;
    try {
      document = await this.repo.register({id,userId:owner,name:options.name ?? originalFilename,originalFilename,
        storageKey:key,checksum,sizeBytes:file.size,mimeType:"application/pdf"}, options.allowDuplicateFilename,replace);
    } catch (error) {
      // A lost commit acknowledgement has an unknown outcome. Startup reconciles the staged file.
      if (error instanceof AppError) await this.storage.delete(key).catch(() => { throw storageFailure(); });
      throw error;
    }
    if (replace) await this.cleanup(owner,replace,owner+"/"+replace+".pdf");
    return document;
  }
  async file(owner:string,id:string) {
    const doc = await this.repo.details(owner,id);
    if (doc.status === "DELETING") throw new AppError(409,"DOCUMENT_DELETING","Document is being removed");
    const stream = await this.storage.download(owner+"/"+id+".pdf").catch(() => { throw storageFailure(); });
    // Recheck after opening: deletion may have started during filesystem I/O.
    try {
      const latest = await this.repo.details(owner,id);
      if (latest.status === "DELETING") throw new AppError(409,"DOCUMENT_DELETING","Document is being removed");
      return {name:latest.originalFilename,stream};
    } catch (error) {
      stream.destroy();
      throw error;
    }
  }
  private async cleanup(owner:string,id:string,key:string) {
    if (key !== owner+"/"+id+".pdf") throw storageFailure();
    try { await this.storage.delete(key); } catch { throw storageFailure(); }
    await this.repo.finish(owner,id);
  }
  async remove(owner:string,id:string) {
    const key = await this.repo.markDeleting(owner,id);
    await this.cleanup(owner,id,key);
  }
  // Called before accepting traffic, with exclusive use of these storage directories.
  async recover() {
    await this.storage.clearTemporary();
    for await (const key of this.storage.keys()) {
      if (!await this.repo.referenced(key)) await this.storage.delete(key);
    }
    for (const row of await this.repo.pendingCleanup()) {
      try { await this.remove(row.userId,row.id); }
      catch { logger.error("Document deletion pending retry"); }
    }
  }
}
