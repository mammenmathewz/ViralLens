import { AppError } from "../../common/errors/app-error.js";
import { AnswerService } from "../answers/answer.service.js";
import type { AnswerResult, AnswerStage } from "../answers/answer.types.js";
import { locked } from "../documents/document.repository.js";
import {
  conversation,
  citationMeta,
  ConversationRepository,
} from "../conversations/conversation.repository.js";
import { RetrievalRepository } from "../retrieval/retrieval.repository.js";
import type { RetrievalInput } from "../retrieval/retrieval.types.js";
import { logger } from "../../common/utils/logger.js";

const changed = () =>
  new AppError(
    409,
    "SCOPE_CHANGED",
    "Document scope changed. Refresh and retry.",
  );
export class ChatService {
  constructor(
    private readonly answers: Pick<
      AnswerService,
      "generate"
    > = new AnswerService(),
    readonly conversations = new ConversationRepository(),
  ) {}
  async prepare(id: string, input: RetrievalInput) {
    await this.conversations.get(input.userId, id);
    if (input.documentIds) await new RetrievalRepository().available(input);
  }
  
async run(
  id: string,
  input: RetrievalInput,
  signal: AbortSignal,
  progress: (stage: AnswerStage | "persisting") => Promise<void>,
) {
  let draft: AnswerResult;
  const startedAt = Date.now();

  let currentStage: AnswerStage | "persisting" | "initializing" =
    "initializing";

  const reportProgress = async (
    stage: AnswerStage | "persisting",
  ) => {
    currentStage = stage;

    logger.info(
      {
        stage,
        elapsedMs: Date.now() - startedAt,
      },
      "Chat generation progress",
    );

    await progress(stage);
  };

  try {
    draft = await this.answers.generate(
      input,
      signal,
      reportProgress,
    );
  } catch (error) {
    logger.error(
      {
        stage: currentStage,
        elapsedMs: Date.now() - startedAt,
        errorType:
          error instanceof Error ? error.name : "UnknownError",
        code: error instanceof AppError ? error.code : undefined,
      },
      "Chat generation exception",
    );

    if (
      error instanceof AppError &&
      ["DOCUMENT_NOT_FOUND", "CONFLICT"].includes(error.code)
    ) {
      throw changed();
    }

    throw error;
  }

  signal.throwIfAborted();

  if (draft.status === "FAILED") {
    logger.error(
      {
        category: draft.category,
        stage: currentStage,
        elapsedMs: Date.now() - startedAt,
        sourceCount: draft.sources.length,
      },
      "CHAT_GENERATION_FAILED",
    );

    if (draft.category === "STALE_EVIDENCE") {
      throw changed();
    }

    throw new AppError(
      503,
      "CHAT_FAILED",
      "Answer generation failed. Please retry.",
    );
  }

  await reportProgress("persisting");

  const result = await this.persist(
    id,
    input,
    draft,
    signal,
  );

  logger.info(
    {
      status: draft.status,
      citationCount: draft.citations.length,
      elapsedMs: Date.now() - startedAt,
    },
    "Chat generation completed",
  );

  return result;
}

  private persist(
    id: string,
    input: RetrievalInput,
    draft: Exclude<AnswerResult, { status: "FAILED" }>,
    signal: AbortSignal,
  ) {
    const { userId } = input;
    return locked(userId, async (tx) => {
      signal.throwIfAborted();
      const info = await conversation(tx, userId, id);
      const eligible = new RetrievalRepository(tx);
      if (input.documentIds) {
        try {
          await eligible.available(input);
        } catch (e) {
          if (e instanceof AppError) throw changed();
          throw e;
        }
      }
      const current = await eligible.current(
        input,
        draft.sources.map((s) => s.chunkId),
      );
      const sources = new Map(current.map((s) => [s.chunkId, s]));
      for (const dep of draft.sources)
        if (sources.get(dep.chunkId)?.documentId !== dep.documentId)
          throw changed();
      const citations = draft.citations.map((c, i) => {
        const chunk = sources.get(c.chunkId);
        if (!chunk || chunk.documentId !== c.documentId) throw changed();
        return citationMeta(i + 1, {
          ...chunk,
          id: chunk.chunkId,
          document: { name: chunk.documentName },
        });
      });
      const labels = new Map(draft.citations.map((c, i) => [c.label, i + 1]));
      const content = draft.answer.replace(
        /\[(S\d+)\]/g,
        (_match, label: string) => {
          const pos = labels.get(label);
          if (!pos) throw changed();
          return "[" + pos + "]";
        },
      );
      const userTime = Math.max(Date.now(), info.updatedAt.getTime() + 1);
      const assistantTime = new Date(userTime + 1);
      await tx.message.create({
        data: {
          conversationId: id,
          userId,
          role: "USER",
          content: input.question,
          createdAt: new Date(userTime),
        },
      });
      const assistant = await tx.message.create({
        data: {
          conversationId: id,
          userId,
          role: "ASSISTANT",
          content,
          createdAt: assistantTime,
          answerStatus: draft.status,
        },
        select: { id: true },
      });
      const messageId = assistant.id;
      const documents = [...new Set(draft.sources.map((s) => s.documentId))];
      if (documents.length)
        await tx.messageSource.createMany({
          data: documents.map((documentId) => ({
            messageId,
            documentId,
            userId,
          })),
        });
      if (citations.length)
        await tx.citation.createMany({
          data: citations.map(({ chunkId, position }) => ({
            messageId,
            userId,
            chunkId,
            position,
          })),
        });
      await tx.conversation.update({
        where: { id_userId: { id, userId } },
        data: { updatedAt: assistantTime },
      });
      signal.throwIfAborted();
      return { messageId, content, answerStatus: draft.status, citations };
    });
  }
}
