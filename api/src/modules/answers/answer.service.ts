import { AppError } from "../../common/errors/app-error.js";
import { logger } from "../../common/utils/logger.js";
import { env } from "../../config/env.js";
import { OllamaChat } from "../../infrastructure/ollama/ollama-chat.js";
import { RetrievalRepository } from "../retrieval/retrieval.repository.js";
import { RetrievalService } from "../retrieval/retrieval.service.js";
import { retrievalInput } from "../retrieval/retrieval.schema.js";
import type { RetrievalInput } from "../retrieval/retrieval.types.js";
import {
  abstain,
  GenerationError,
  type AnswerProvider,
  type AnswerStage,
  type Dependencies,
  type AnswerResult,
  type Failure,
} from "./answer.types.js";
import { buildPrompt } from "./prompt-builder.js";
import { validateAnswer } from "./validate-answer.js";

export class AnswerService {
  constructor(
    private readonly retrieval: Pick<
      RetrievalService,
      "retrieve"
    > = new RetrievalService(),
    private readonly provider: AnswerProvider = new OllamaChat(),
    private readonly repository: Pick<
      RetrievalRepository,
      "current" | "available"
    > = new RetrievalRepository(),
  ) {}
  async generate(
    input: RetrievalInput,
    signal = new AbortController().signal,
    progress?: (stage: AnswerStage) => Promise<void>,
  ): Promise<AnswerResult> {
    const validated = retrievalInput.safeParse(input);
    if (!validated.success)
      throw new AppError(400, "VALIDATION_ERROR", "Invalid answer request");
    const scope = validated.data,
      start = Date.now();
    let fallback: Failure = "RETRIEVAL_UNAVAILABLE",
      count = 0,
      generationMs = 0;
    let result: AnswerResult = abstain();
    let supplied: Dependencies = [];
    let requestError: string | undefined;
    try {
      signal.throwIfAborted();
      await progress?.("retrieving");
      const found = await this.retrieval.retrieve(scope, signal);
      if (found.status === "NO_EVIDENCE" || !found.evidence.length)
        return result;
      const prompt = buildPrompt(
        scope.question,
        found.evidence,
        env.ANSWER_CONTEXT_WINDOW,
        env.ANSWER_MAX_OUTPUT_TOKENS,
      );
      count = prompt.evidence.length;
      fallback = "MODEL_UNAVAILABLE";
      const before = Date.now();
      let raw: unknown;
      try {
        await progress?.("generating");
        signal.throwIfAborted();
        supplied = prompt.evidence.map(({ chunkId, documentId }) => ({
          chunkId,
          documentId,
        }));
        raw = await this.provider.generate(prompt.messages, signal);
      } finally {
        generationMs = Date.now() - before;
      }
      signal.throwIfAborted();
      await progress?.("validating");
      const draft = validateAnswer(
        raw,
        prompt.evidence,
        env.ANSWER_MAX_OUTPUT_TOKENS,
        scope.question,
      );
      if (draft.status === "ANSWERED") {
        fallback = "REVALIDATION_FAILED";
        if (scope.documentIds) {
          try {
            await this.repository.available(scope);
          } catch (e) {
            if (e instanceof AppError && [404, 409].includes(e.status))
              throw new GenerationError("STALE_EVIDENCE");
            throw e;
          }
        }
        const fresh = new Map(
          (
            await this.repository.current(
              scope,
              prompt.evidence.map((c) => c.chunkId),
            )
          ).map((c) => [c.chunkId, c]),
        );
        for (const prior of prompt.evidence) {
          const now = fresh.get(prior.chunkId);
          if (
            !now ||
            now.documentId !== prior.documentId ||
            now.content !== prior.content ||
            now.documentName !== prior.documentName ||
            now.pageStart !== prior.pageStart ||
            now.pageEnd !== prior.pageEnd ||
            now.type !== prior.type ||
            now.chunkIndex !== prior.chunkIndex
          )
            throw new GenerationError("STALE_EVIDENCE");
        }
      }
      signal.throwIfAborted();
      return (result = { ...draft, sources: supplied });
    } catch (error) {
      if (
        error instanceof AppError &&
        error.status < 500 &&
        fallback === "RETRIEVAL_UNAVAILABLE"
      ) {
        requestError = error.code;
        throw error;
      }
      const category = signal.aborted
        ? "CANCELLED"
        : error instanceof GenerationError
          ? error.category
          : fallback;
      return (result = {
        status: "FAILED",
        answer: "The answer could not be generated.",
        citations: [],
        category,
        sources: supplied,
      });
    } finally {
      logger.info(
        {
          model: this.provider.model,
          outcome: requestError ? "REJECTED" : result.status,
          category:
            requestError ??
            (result.status === "FAILED" ? result.category : undefined),
          evidenceCount: count,
          generationMs,
          durationMs: Date.now() - start,
        },
        "Answer request finished",
      );
    }
  }
}
