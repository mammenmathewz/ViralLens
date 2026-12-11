import { prisma, Prisma } from "@virallens/database";
import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app-error.js";
import type { Candidate, RetrievalInput, Source } from "./retrieval.types.js";

type Scope = Pick<RetrievalInput, "userId" | "documentIds">;
function uuidList(ids: string[]) {
  return Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`));
}
const columns = Prisma.sql`c.id AS "chunkId",c."documentId",d.name AS "documentName",c."chunkIndex",
  c."pageStart",c."pageEnd",c.content,c.type,c."tokenCount"`;
function fromEligible({ userId, documentIds }: Scope) {
  const selection =
    documentIds === undefined
      ? Prisma.empty
      : documentIds.length
        ? Prisma.sql`AND d.id IN (${uuidList(documentIds)})`
        : Prisma.sql`AND FALSE`;
  return Prisma.sql`FROM document_chunks c JOIN documents d ON d.id=c."documentId" AND d."userId"=c."userId"
    WHERE d."userId"=${userId}::uuid AND c."userId"=${userId}::uuid AND d.status='READY'
    AND d."embeddingModel"=${env.OLLAMA_EMBEDDING_MODEL} ${selection}`;
}
export class RetrievalRepository {
  constructor(private readonly db:Prisma.TransactionClient=prisma) {}
  async available({ userId, documentIds }: Scope) {
    if (documentIds !== undefined) {
      const rows = await this.db.document.findMany({
        where: { userId, id: { in: documentIds } },
        select: { status: true, embeddingModel: true },
      });
      if (!documentIds.length || rows.length !== documentIds.length)
        throw new AppError(
          404,
          "DOCUMENT_NOT_FOUND",
          "Invalid document selection",
        );
      if (
        rows.some(
          (d) =>
            d.status !== "READY" ||
            d.embeddingModel !== env.OLLAMA_EMBEDDING_MODEL,
        )
      )
        throw new AppError(
          409,
          "CONFLICT",
          "Selected documents must be ready and indexed with the active model",
        );
      return true;
    }
    return !!(await this.db.document.findFirst({
      where: {
        userId,
        status: "READY",
        embeddingModel: env.OLLAMA_EMBEDDING_MODEL,
      },
      select: { id: true },
    }));
  }
  semantic(scope: Scope, embedding: number[]) {
    const distance = Prisma.sql`(c.embedding <=> ${JSON.stringify(embedding)}::vector)`;
    return this.db.$queryRaw<
      Candidate[]
    >`SELECT ${columns},1-${distance} AS "semanticSimilarity"
      ${fromEligible(scope)} ORDER BY ${distance},c.id LIMIT ${env.RETRIEVAL_VECTOR_TOP_K}`;
  }
  async lexical(scope: Scope, terms: string[]) {
    if (!terms.length) return [];
    // Expand plain terms into an OR query without accepting user tsquery operators.
    const words = Prisma.join(terms);
    const text = Prisma.sql`to_tsvector('simple',c.content)`;
    return this.db.$queryRaw<Candidate[]>`WITH query AS (
        SELECT string_agg('(' || term::text || ')',' | ')::tsquery AS q
        FROM (SELECT plainto_tsquery('simple', word) AS term FROM unnest(ARRAY[${words}]::text[]) AS word) t
        WHERE numnode(term)>0
      )
      SELECT ${columns},ts_rank_cd(${text},(SELECT q FROM query)) AS "lexicalScore",
        ${text} @@ plainto_tsquery('simple',${terms.join(" ")}) AS "allTermsMatch",
        (SELECT count(*)::int FROM unnest(ARRAY[${words}]::text[]) AS w(word)
          WHERE ${text} @@ plainto_tsquery('simple', w.word)) AS "matchedTerms"
      ${fromEligible(scope)} AND ${text} @@ (SELECT q FROM query)
      ORDER BY "lexicalScore" DESC,c.id LIMIT ${env.RETRIEVAL_KEYWORD_TOP_K}`;
  }
  // Bound both row count and bytes before returning document content to Node.
  async complete(scope: Scope, maxRows = 32): Promise<Source[]> {
    return this.db.$queryRaw<Source[]>`WITH bounded AS (
      SELECT ${columns} ${fromEligible(scope)}
      ORDER BY c."documentId", c."chunkIndex" LIMIT ${maxRows + 1}
    ), fits AS (
      SELECT count(*) <= ${maxRows} AND
        coalesce(sum(octet_length(content) + octet_length("documentName")), 0) <= 49152 AS ok
      FROM bounded
    ) SELECT bounded.* FROM bounded CROSS JOIN fits WHERE fits.ok
      ORDER BY "documentId", "chunkIndex"`;
  }
  async current(scope: Scope, ids: string[]) {
    if (!ids.length) return [];
    return this.db.$queryRaw<
      Source[]
    >`SELECT ${columns} ${fromEligible(scope)} AND c.id IN (${uuidList(ids)})`;
  }
}
