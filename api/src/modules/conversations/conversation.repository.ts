import { prisma, Prisma } from "@virallens/database";
import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app-error.js";
import { locked } from "../documents/document.repository.js";

const meta = {
  id: true,
  title: true,
  createdAt: true,
  updatedAt: true,
} as const;
const missing = () => new AppError(404, "NOT_FOUND", "Conversation not found");
function visible(userId: string): Prisma.ConversationWhereInput {
  const invalid: Prisma.DocumentWhereInput = {
    OR: [
      { status: { not: "READY" } },
      { embeddingModel: null },
      { embeddingModel: { not: env.OLLAMA_EMBEDDING_MODEL } },
    ],
  };
  return {
    userId,
    messages: {
      none: {
        OR: [
          { sources: { some: { document: invalid } } },
          { citations: { some: { chunk: { document: invalid } } } },
        ],
      },
    },
  };
}
export async function conversation(
  tx: Prisma.TransactionClient,
  userId: string,
  id: string,
) {
  const row = await tx.conversation.findFirst({
    where: { ...visible(userId), id },
    select: meta,
  });
  if (!row) throw missing();
  return row;
}
export function citationMeta(
  position: number,
  chunk: {
    id: string;
    documentId: string;
    document: { name: string };
    pageStart: number;
    pageEnd: number;
    content: string;
  },
) {
  return {
    position,
    chunkId: chunk.id,
    documentId: chunk.documentId,
    documentName: chunk.document.name,
    pageStart: chunk.pageStart,
    pageEnd: chunk.pageEnd,
    excerpt: Array.from(chunk.content).slice(0, 240).join(""),
  };
}
export type Page = { page: number; limit: number };
export class ConversationRepository {
  create(userId: string, title?: string) {
    return prisma.conversation.create({
      data: { userId, title },
      select: meta,
    });
  }
  get(userId: string, id: string) {
    return conversation(prisma, userId, id);
  }
  list(userId: string, { page, limit }: Page) {
    return prisma.conversation.findMany({
      where: visible(userId),
      select: meta,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    });
  }
  history(userId: string, id: string, { page, limit }: Page) {
    return prisma.$transaction(
      async (tx) => {
        const info = await conversation(tx, userId, id);
        const rows = await tx.message.findMany({
          where: { userId, conversationId: id },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          skip: (page - 1) * limit,
          take: limit,
          select: {
            id: true,
            role: true,
            content: true,
            answerStatus: true,
            createdAt: true,
            citations: {
              orderBy: { position: "asc" },
              select: {
                position: true,
                chunk: {
                  select: {
                    id: true,
                    documentId: true,
                    document: { select: { name: true } },
                    pageStart: true,
                    pageEnd: true,
                    content: true,
                  },
                },
              },
            },
          },
        });
        return {
          conversation: info,
          page,
          limit,
          messages: rows.map(({ citations, ...message }) => ({
            ...message,
            citations: citations.map((c) => citationMeta(c.position, c.chunk)),
          })),
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }
  remove(userId: string, id: string) {
    return locked(userId, async (tx) => {
      if (!(await tx.conversation.deleteMany({ where: { userId, id } })).count)
        throw missing();
    });
  }
}
