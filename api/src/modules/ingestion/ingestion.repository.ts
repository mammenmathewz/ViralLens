import { randomUUID } from "node:crypto";
import { prisma, Prisma } from "@virallens/database";
import { env } from "../../config/env.js";
import { vector } from "../../infrastructure/ollama/ollama.client.js";
import { locked } from "../documents/document.repository.js";
import { LostClaim, IngestionError, type Embedded } from "./ingestion.types.js";

type Candidate = {
  id: string;
  documentId: string;
  userId: string;
  attempts: number;
  maxAttempts: number;
};
export type Claim = Candidate & { token: string };
const due = Prisma.sql`d.status IN ('PENDING','PROCESSING') AND
  ((j.status='PENDING' AND j."availableAt" <= clock_timestamp()) OR
   (j.status='PROCESSING' AND j."leaseUntil" <= clock_timestamp()))`;
const lease = Prisma.sql`clock_timestamp()+${env.INGESTION_LEASE_DURATION_MS} * interval '1 millisecond'`;
function fence(c: Claim) {
  return Prisma.sql`j.id=${c.id}::uuid AND j."documentId"=${c.documentId}::uuid AND j.status='PROCESSING'
    AND j."claimToken"=${c.token}::uuid AND j."leaseUntil">clock_timestamp()
    AND EXISTS (SELECT 1 FROM documents d WHERE d.id=j."documentId" AND d."userId"=${c.userId}::uuid AND d.status='PROCESSING')`;
}
export class IngestionRepository {
  async claim(): Promise<Claim | null> {
    return prisma.$transaction(
      async (tx) => {
        // Lock the owner first, exactly as replace/delete do. Re-read eligibility under that lock.
        const owners = await tx.$queryRaw<
          { id: string }[]
        >`SELECT u.id FROM users u JOIN documents d ON d."userId"=u.id
        JOIN ingestion_jobs j ON j."documentId"=d.id WHERE ${due}
        ORDER BY j."availableAt",j.id LIMIT 1 FOR UPDATE OF u SKIP LOCKED`;
        if (!owners.length) return null;
        const [job] = await tx.$queryRaw<
          Candidate[]
        >`SELECT j.id,j."documentId",d."userId",j.attempts,j."maxAttempts"
        FROM ingestion_jobs j JOIN documents d ON d.id=j."documentId"
        WHERE d."userId"=${owners[0].id}::uuid AND ${due}
        ORDER BY j."availableAt",j.id LIMIT 1 FOR UPDATE OF d,j`;
        if (!job) return null;
        if (job.attempts >= job.maxAttempts) {
          const errorMessage = "INGESTION_ATTEMPTS_EXHAUSTED";
          await tx.ingestionJob.update({
            where: { id: job.id },
            data: {
              status: "FAILED",
              claimToken: null,
              leaseUntil: null,
              errorMessage,
            },
          });
          await tx.document.update({
            where: { id: job.documentId },
            data: { status: "FAILED", errorMessage },
          });
          return null;
        }
        const token = randomUUID();
        await tx.$executeRaw`UPDATE ingestion_jobs SET status='PROCESSING',attempts=attempts+1,"claimToken"=${token}::uuid,
        "leaseUntil"=${lease},"errorMessage"=NULL,"updatedAt"=clock_timestamp() WHERE id=${job.id}::uuid`;
        await tx.document.update({
          where: { id: job.documentId },
          data: { status: "PROCESSING", errorMessage: null },
        });
        return { ...job, attempts: job.attempts + 1, token };
      },
      { isolationLevel: "ReadCommitted" },
    );
  }
  renew(c: Claim) {
    return locked(c.userId, async (tx) => {
      if (
        !(await tx.$executeRaw`UPDATE ingestion_jobs j SET "leaseUntil"=${lease},"updatedAt"=clock_timestamp() WHERE ${fence(c)}`)
      )
        throw new LostClaim();
    });
  }
  fail(c: Claim, error: IngestionError) {
    return locked(c.userId, async (tx) => {
      const retry = error.retryable && c.attempts < c.maxAttempts;
      const state = retry ? "PENDING" : "FAILED";
      const delay = retry
        ? Math.min(60000, 1000 * 2 ** Math.min(c.attempts - 1, 6))
        : 0;
      if (
        !(await tx.$executeRaw`UPDATE ingestion_jobs j SET status=${state}::"JobStatus","claimToken"=NULL,"leaseUntil"=NULL,
        "availableAt"=clock_timestamp()+${delay}*interval '1 millisecond',"errorMessage"=${error.code},"updatedAt"=clock_timestamp()
        WHERE ${fence(c)}`)
      )
        throw new LostClaim();
      await tx.document.update({
        where: { id: c.documentId },
        data: { status: state, errorMessage: error.code },
      });
      return delay;
    });
  }
  complete(
    c: Claim,
    chunks: Embedded[],
    pageCount: number,
    emptyPages: number[],
  ) {
    if (!chunks.length || chunks.length > 2048)
      throw new IngestionError("INVALID_CHUNK_COUNT");
    return locked(c.userId, async (tx) => {
      if (
        !(
          await tx.$queryRaw<
            unknown[]
          >`SELECT j.id FROM ingestion_jobs j WHERE ${fence(c)} FOR UPDATE`
        ).length
      )
        throw new LostClaim();
      await tx.documentChunk.deleteMany({
        where: { userId: c.userId, documentId: c.documentId },
      });
      for (let i = 0; i < chunks.length; i += 32) {
        const rows = chunks.slice(i, i + 32).map(
          (
            k,
          ) => Prisma.sql`(${randomUUID()}::uuid,${c.documentId}::uuid,${c.userId}::uuid,
          ${k.content},${k.chunkIndex},${k.pageStart},${k.pageEnd},${k.tokenCount},${k.type}::"ChunkType",
          ${JSON.stringify(k.metadata)}::jsonb,${JSON.stringify(vector(k.vector))}::vector)`,
        );
        await tx.$executeRaw`INSERT INTO document_chunks
          (id,"documentId","userId",content,"chunkIndex","pageStart","pageEnd","tokenCount",type,metadata,embedding)
          VALUES ${Prisma.join(rows)}`;
      }
      if (
        !(await tx.$executeRaw`UPDATE ingestion_jobs j SET status='COMPLETED',"claimToken"=NULL,"leaseUntil"=NULL,
        "errorMessage"=NULL,"updatedAt"=clock_timestamp() WHERE ${fence(c)}`)
      )
        throw new LostClaim();
      await tx.document.update({
        where: { id: c.documentId },
        data: {
          status: "READY",
          pageCount,
          embeddingModel: env.OLLAMA_EMBEDDING_MODEL,
          errorMessage: emptyPages.length
            ? "Pages without extractable text: " + emptyPages.join(", ")
            : null,
        },
      });
    });
  }
}
