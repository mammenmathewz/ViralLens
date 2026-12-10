import { prisma, Prisma } from "@virallens/database";
import { AppError } from "../../common/errors/app-error.js";
import type { Filters } from "./document.schema.js";

const metadata = { id:true, name:true, originalFilename:true, mimeType:true, sizeBytes:true, status:true, pageCount:true, createdAt:true, updatedAt:true } as const;
const missing = () => new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
type Tx = Prisma.TransactionClient;
type NewDocument = { id:string; userId:string; name:string; originalFilename:string; mimeType:string; sizeBytes:number; checksum:string; storageKey:string };

export async function locked<T>(userId: string, work: (tx: Tx) => Promise<T>) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    return work(tx);
  }, { isolationLevel: "ReadCommitted", timeout: 15000 });
}
async function mark(tx: Tx, userId: string, id: string) {
  await tx.document.update({ where:{ id_userId:{ id,userId } }, data:{ status:"DELETING" } });
  await tx.ingestionJob.updateMany({ where:{documentId:id,document:{userId}}, data:{status:"CANCELLED",claimToken:null,leaseUntil:null} });
}
export class DocumentRepository {
  async details(userId:string,id:string) {
    const row = await prisma.document.findUnique({ where:{id_userId:{id,userId}},select:{...metadata,embeddingModel:true,errorMessage:true} });
    if (!row) throw missing();
    const {errorMessage,...doc}=row;
    const notice=errorMessage && /^(Pages without extractable text: [0-9, ]+|(?:PDF|EMBEDDING|INGESTION|STORAGE)_[A-Z0-9_]+)$/.test(errorMessage)?errorMessage:null;
    return {...doc,ingestionNotice:notice};
  }
  async list(userId:string,{page,limit,search,status}:Filters) {
    const where: Prisma.DocumentWhereInput = { userId,status };
    if (search) where.OR = ["name","originalFilename"].map(field => ({ [field]:{contains:search,mode:"insensitive"} }));
    const [documents,total] = await prisma.$transaction([
      prisma.document.findMany({where,select:metadata,skip:(page-1)*limit,take:limit,orderBy:[{createdAt:"desc"},{id:"desc"}]}),
      prisma.document.count({where}),
    ], {isolationLevel:"RepeatableRead"});
    return {documents,total,page,limit};
  }
  register(data:NewDocument, allowName:boolean, replace?:string) {
    const {userId,originalFilename,checksum} = data;
    return locked(userId, async tx => {
      if (replace) {
        const old = await tx.document.findUnique({where:{id_userId:{id:replace,userId}},select:{status:true}});
        if (!old) throw missing();
        if (old.status === "DELETING") throw new AppError(409,"DOCUMENT_REPLACEMENT_CONFLICT","Document removal already started");
      }
      const duplicate = await tx.document.findFirst({where:{userId,checksum},select:metadata});
      if (duplicate) throw new AppError(409,"DUPLICATE_DOCUMENT","Identical document already exists",{documents:[duplicate]});
      if (!allowName || replace) {
        const conflicts = await tx.document.findMany({where:{userId,originalFilename,id:replace ? {not:replace} : undefined},select:metadata});
        if (conflicts.length) throw new AppError(409,"DOCUMENT_NAME_CONFLICT","Filename already exists",{documents:conflicts});
      }
      if (replace) await mark(tx,userId,replace);
      return tx.document.create({data:{...data,status:"PENDING",ingestionJob:{create:{status:"PENDING"}}},select:metadata});
    });
  }
  retry(userId:string,id:string) {
    return locked(userId,async tx=>{
      const doc=await tx.document.findUnique({where:{id_userId:{id,userId}},select:{status:true}});
      if(!doc) throw missing();
      if(doc.status!=="FAILED") throw new AppError(409,"CONFLICT","Only failed documents can be retried");
      const reset=await tx.ingestionJob.updateMany({where:{documentId:id,status:"FAILED"},data:{
        status:"PENDING",attempts:0,availableAt:new Date(),errorMessage:null,claimToken:null,leaseUntil:null}});
      if(!reset.count) throw new AppError(409,"CONFLICT","Job is ineligible for retry");
      return tx.document.update({where:{id_userId:{id,userId}},data:{status:"PENDING",errorMessage:null},select:metadata});
    });
  }
  markDeleting(userId:string,id:string) {
    return locked(userId, async tx => {
      const doc = await tx.document.findUnique({where:{id_userId:{id,userId}},select:{storageKey:true}});
      if (!doc) throw missing();
      await mark(tx,userId,id);
      return doc.storageKey;
    });
  }
  finish(userId:string,id:string) {
    return locked(userId, async tx => {
      const affected = { userId, messages:{some:{userId,OR:[
        {sources:{some:{userId,documentId:id}}},{citations:{some:{userId,chunk:{documentId:id,userId}}}},
      ]}} };
      await tx.conversation.deleteMany({where:affected});
      await tx.document.deleteMany({where:{id,userId,status:"DELETING"}});
    });
  }
  pendingCleanup() { return prisma.document.findMany({where:{status:"DELETING"},select:{id:true,userId:true}}); }
  async referenced(storageKey:string) { return !!await prisma.document.findUnique({where:{storageKey},select:{id:true}}); }
}
