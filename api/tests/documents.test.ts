import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { parse } from "dotenv";

// The maintenance connection only creates and removes a new random test database.
// All schema migrations and application queries run against that database.
test("document lifecycle on PostgreSQL", {skip:process.env.RUN_DOCUMENT_DB_TESTS !== "1" && "set RUN_DOCUMENT_DB_TESTS=1"}, async t => {
  const root = fileURLToPath(new URL("../../",import.meta.url));
  const local = parse(await readFile(join(root,".env")).catch(()=>Buffer.from("")));
  const url = new URL(process.env.TEST_POSTGRES_ADMIN_URL ?? process.env.DATABASE_URL ?? local.DATABASE_URL);
  url.pathname = "/postgres";
  const admin = new pg.Client({connectionString:url.href});
  await admin.connect();
  const db = "virallens_test_" + randomUUID().replaceAll("-","");
  await admin.query("CREATE DATABASE " + db);
  const temp = await mkdtemp(join(tmpdir(),"virallens-docs-"));
  let close = async () => {};
  t.after(async () => {
    try { await close(); } finally {
      try { await admin.query("DROP DATABASE " + db); } finally { await admin.end(); await rm(temp,{recursive:true,force:true}); }
    }
  });
  url.pathname = "/" + db;
  const migration = new pg.Client({connectionString:url.href});
  await migration.connect();
  try {
    const dir = join(root,"packages/database/prisma/migrations");
    for (const entry of (await readdir(dir,{withFileTypes:true})).filter(e=>e.isDirectory()).sort((a,b)=>a.name.localeCompare(b.name)))
      await migration.query(await readFile(join(dir,entry.name,"migration.sql"),"utf8"));
  } finally { await migration.end(); }
  const origin = "http://localhost:3000";
  Object.assign(process.env,{NODE_ENV:"test",DATABASE_URL:url.href,JWT_SECRET:randomBytes(40).toString("hex"),FRONTEND_URL:origin,
    STORAGE_LOCAL_PATH:join(temp,"files"),STORAGE_TEMP_PATH:join(temp,"tmp"),MAX_UPLOAD_SIZE_MB:"1",CHAT_MAX_CONCURRENT:"2"});
  const {prisma} = await import("@virallens/database");
  close = () => prisma.$disconnect();
  const {createApp} = await import("../src/app.js");
  const {AuthRepository} = await import("../src/modules/auth/auth.repository.js");
  const {DocumentRepository} = await import("../src/modules/documents/document.repository.js");
  const {DocumentService} = await import("../src/modules/documents/document.service.js");
  const {LocalStorage} = await import("../src/infrastructure/storage/local-storage.provider.js");
  const {cookieName,issueToken} = await import("../src/common/middleware/authenticate.js");
  const storage = new LocalStorage();
  await storage.initialize();
  const service = new DocumentService(new DocumentRepository(),storage);
  const server = createApp(new AuthRepository(),service).listen(0,"127.0.0.1");
  await once(server,"listening");
  close = async () => { await new Promise<void>(resolve=>server.close(()=>resolve())); await prisma.$disconnect(); };
  const endpoint = "http://127.0.0.1:"+(server.address() as AddressInfo).port+"/api/documents";
  async function account() {
    const id = randomUUID();
    await prisma.user.create({data:{id,email:id+"@example.com",name:"Test",passwordHash:"unused"}});
    return {id,cookie:cookieName+"="+issueToken(id)};
  }
  const {ingestionChecks}=await import("./ingestion-db.js");
  await ingestionChecks(t,new URL(endpoint).origin,storage);
  const {retrievalChecks}=await import("./retrieval-db.js");
  await retrievalChecks(t,new URL(endpoint).origin,storage);
  const {chatChecks}=await import("./chat-db.js");
  await t.test("conversation and chat HTTP transactions",chatChecks);
  const a = await account(), b = await account();
  function request(method:string,path="",cookie=a.cookie,body?:FormData,from=origin) {
    return fetch(endpoint+path,{method,headers:{cookie,origin:from},body});
  }
  function form(content:string,name="report.pdf",override=false) {
    const body = new FormData();
    body.append("file",new Blob([content],{type:"application/pdf"}),name);
    if (override) body.set("allowDuplicateFilename","true");
    return body;
  }
  async function error(response:Response,status:number,code:string) {
    assert.equal(response.status,status);
    const data = await response.json();
    assert.equal(data.error.code,code);
    return data.error.details;
  }
  const pdf="%PDF-1.7\nexample";
  const upload=(s=pdf,name="report.pdf",override=false)=>request("POST","",a.cookie,form(s,name,override));
  let id = "", replacement = "";
  await t.test("auth, CSRF and bounded multipart validation",async()=>{
    await error(await request("POST","","",form(pdf)),401,"UNAUTHORIZED");
    await error(await request("POST","",a.cookie,form(pdf),"https://other.example"),403,"FORBIDDEN");
    for (const data of ["","other"]) await error(await upload(data),400,"INVALID_PDF");
    await error(await upload(pdf+"x".repeat(1024*1024)),413,"FILE_TOO_LARGE");
    const many=form(pdf);
    many.append("file",new Blob([pdf],{type:"application/pdf"}),"b.pdf");
    await error(await request("POST","",a.cookie,many),400,"VALIDATION_ERROR");
  });
  await t.test("concurrent identical uploads create one pending job",async()=>{
    const results=await Promise.all([upload(),upload()]);
    assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
    const doc=(await results.find(r=>r.status===201)!.json()).data.document;
    id=doc.id;
    assert.equal(doc.status,"PENDING");
    assert.deepEqual(Object.keys(doc).sort(),["createdAt","id","mimeType","name","originalFilename","pageCount","sizeBytes","status","updatedAt"]);
    assert.equal((await error(results.find(r=>r.status===409)!,409,"DUPLICATE_DOCUMENT")).documents[0].id,id);
    assert.equal((await prisma.ingestionJob.findUniqueOrThrow({where:{documentId:id}})).status,"PENDING");
  });
  await t.test("filename conflict and explicit override",async()=>{
    const details=await error(await upload(pdf+"2"),409,"DOCUMENT_NAME_CONFLICT");
    assert.equal(details.documents[0].id,id);
    assert.equal((await upload(pdf+"2","report.pdf",true)).status,201);
  });
  await t.test("ownership for listing, metadata, bytes, replacement and deletion",async()=>{
    assert.equal((await request("POST","",b.cookie,form(pdf))).status,201);
    const page=(await (await request("GET","?status=PENDING&search=report&limit=1")).json()).data;
    assert.equal(page.total,2); assert.equal(page.documents.length,1);
    assert.equal((await (await request("GET","",b.cookie)).json()).data.total,1);
    for (const [method,suffix] of [["GET",""],["GET","/file"],["PUT","/replace"],["DELETE",""]])
      await error(await request(method,"/"+id+suffix,b.cookie,method==="PUT"?form(pdf+"b"):undefined),404,"DOCUMENT_NOT_FOUND");
    const file=await request("GET","/"+id+"/file");
    assert.equal(file.headers.get("content-type"),"application/pdf");
    assert.equal(await file.text(),pdf);
  });
  await t.test("replacement validates first, serializes writers and cascades linked conversations",async()=>{
    const path="/"+id+"/replace";
    await error(await request("PUT",path,a.cookie,form("invalid")),400,"INVALID_PDF");
    await error(await request("PUT",path,a.cookie,form(pdf)),409,"DUPLICATE_DOCUMENT");
    assert.equal((await request("GET","/"+id+"/file")).status,200);
    const conv=await prisma.conversation.create({data:{userId:a.id}});
    const msg=await prisma.message.create({data:{conversationId:conv.id,userId:a.id,role:"ASSISTANT",content:"test"}});
    await prisma.messageSource.create({data:{messageId:msg.id,userId:a.id,documentId:id}});
    const cited=await prisma.conversation.create({data:{userId:a.id}});
    const citedMessage=await prisma.message.create({data:{conversationId:cited.id,userId:a.id,role:"ASSISTANT",content:"test"}});
    const chunk=randomUUID();
    const vector="["+Array(1024).fill(0).join(",")+"]";
    await prisma.$executeRaw`INSERT INTO document_chunks (id,"documentId","userId",content,"chunkIndex","pageStart","pageEnd","tokenCount",embedding)
      VALUES (${chunk}::uuid,${id}::uuid,${a.id}::uuid,'test',0,1,1,1,${vector}::vector)`;
    await prisma.citation.create({data:{messageId:citedMessage.id,userId:a.id,chunkId:chunk,position:0}});
    const responses=await Promise.all(["A","B"].map(s=>request("PUT",path,a.cookie,form(pdf+s,"new.pdf"))));
    const ok=responses.filter(r=>r.status===200);
    assert.equal(ok.length,1);
    assert.ok(responses.some(r=>[404,409].includes(r.status)));
    replacement=(await ok[0].json()).data.document.id;
    assert.notEqual(replacement,id);
    assert.equal(await prisma.conversation.count({where:{id:{in:[conv.id,cited.id]}}}),0);
    assert.equal(await prisma.documentChunk.count({where:{documentId:id}}),0);
    assert.equal(await prisma.ingestionJob.count({where:{documentId:id}}),0);
    assert.equal((await request("GET","/"+id)).status,404);
    assert.equal((await request("GET","/"+replacement+"/file")).status,200);
  });
  await t.test("failed unlink blocks reads, cancels lease and supports startup retry",async()=>{
    const original=storage.delete.bind(storage);
    storage.delete=async()=>{throw new Error("simulated unavailable disk");};
    try { await error(await request("DELETE","/"+replacement),503,"DOCUMENT_STORAGE_ERROR"); }
    finally { storage.delete=original; }
    await error(await request("GET","/"+replacement+"/file"),409,"DOCUMENT_DELETING");
    const job=await prisma.ingestionJob.findUniqueOrThrow({where:{documentId:replacement}});
    assert.equal(job.status,"CANCELLED"); assert.equal(job.claimToken,null); assert.equal(job.leaseUntil,null);
    assert.deepEqual(await readdir(storage.temporary),[]);
    await writeFile(join(storage.temporary,randomUUID()),"interrupted upload");
    const orphan=randomUUID()+".pdf";
    await writeFile(join(storage.root,a.id,orphan),"orphan");
    await service.recover();
    assert.deepEqual(await readdir(storage.temporary),[]);
    const files=await readdir(join(storage.root,a.id));
    assert.ok(!files.includes(orphan) && !files.includes(replacement+".pdf"));
    assert.equal((await request("GET","/"+replacement)).status,404);
    const remaining=await prisma.document.findFirstOrThrow({where:{userId:a.id}});
    assert.equal((await request("DELETE","/"+remaining.id)).status,204);
    assert.equal(await prisma.document.count({where:{userId:a.id}}),0);
  });
});
