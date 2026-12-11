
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

    private readonly provider: AnswerProvider =
      new OllamaChat(),

    private readonly repository: Pick<
      RetrievalRepository,
      "current" | "available"
    > = new RetrievalRepository(),
  ) {}

  async generate(
    input: RetrievalInput,
    signal = new AbortController().signal,
    progress?: (
      stage: AnswerStage,
    ) => Promise<void>,
  ): Promise<AnswerResult> {
    const validated =
      retrievalInput.safeParse(input);

    if (!validated.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid answer request",
      );
    }

    const scope = validated.data;
    const start = Date.now();

    let fallback: Failure =
      "RETRIEVAL_UNAVAILABLE";

    let count = 0;
    let generationMs = 0;
    let attempts = 0;

    let result: AnswerResult = abstain();
    let supplied: Dependencies = [];

    let requestError: string | undefined;
    let validationReason: string | undefined;

    try {
      signal.throwIfAborted();

      await progress?.("retrieving");

      const found =
        await this.retrieval.retrieve(
          scope,
          signal,
        );

      if (
        found.status === "NO_EVIDENCE" ||
        !found.evidence.length
      ) {
        return result;
      }

      const prompt = buildPrompt(
        scope.question,
        found.evidence,
        env.ANSWER_CONTEXT_WINDOW,
        env.ANSWER_MAX_OUTPUT_TOKENS,
      );

      count = prompt.evidence.length;

      supplied = prompt.evidence.map(
        ({ chunkId, documentId }) => ({
          chunkId,
          documentId,
        }),
      );

      fallback = "MODEL_UNAVAILABLE";

      let draft: AnswerResult | undefined;

      // Initial generation + one corrective attempt.
      for (
        let attempt = 1;
        attempt <= 2;
        attempt++
      ) {
        signal.throwIfAborted();

        let activePrompt = prompt;

        if (attempt === 2) {
          activePrompt = buildPrompt(
            scope.question,
            prompt.evidence,
            env.ANSWER_CONTEXT_WINDOW,
            env.ANSWER_MAX_OUTPUT_TOKENS,
            true,
          );

          // Do not silently change the evidence
          // supplied during corrective generation.
          if (
            activePrompt.evidence.length !==
            prompt.evidence.length
          ) {
            throw new GenerationError(
              "CONTEXT_LIMIT",
            );
          }
        }

        attempts = attempt;

        try {
          await progress?.("generating");

          signal.throwIfAborted();

          const before = Date.now();

          let raw: unknown;

          try {
            raw =
              await this.provider.generate(
                activePrompt.messages,
                signal,
              );
          } finally {
            generationMs +=
              Date.now() - before;
          }

          signal.throwIfAborted();

          await progress?.("validating");

          draft = validateAnswer(
            raw,
            activePrompt.evidence,
            env.ANSWER_MAX_OUTPUT_TOKENS,
            scope.question,
          );

          validationReason = undefined;

          break;
        } catch (error) {
          if (
            error instanceof GenerationError
          ) {
            validationReason = error.reason;
          }

          const retryable =
            !signal.aborted &&
            attempt === 1 &&
            error instanceof GenerationError &&
            error.category ===
              "INVALID_GENERATION";

          if (!retryable) {
            throw error;
          }

          logger.warn(
            {
              model: this.provider.model,
              attempt,
              category: error.category,
              validationReason:
                error.reason,
              evidenceCount: count,
            },
            "Retrying invalid model generation",
          );
        }
      }

      if (!draft) {
        throw new GenerationError(
          "INVALID_GENERATION",
        );
      }

      if (draft.status === "ANSWERED") {
        fallback = "REVALIDATION_FAILED";

        if (scope.documentIds) {
          try {
            await this.repository.available(
              scope,
            );
          } catch (error) {
            if (
              error instanceof AppError &&
              [404, 409].includes(
                error.status,
              )
            ) {
              throw new GenerationError(
                "STALE_EVIDENCE",
              );
            }

            throw error;
          }
        }

        const fresh = new Map(
          (
            await this.repository.current(
              scope,
              prompt.evidence.map(
                (chunk) => chunk.chunkId,
              ),
            )
          ).map((chunk) => [
            chunk.chunkId,
            chunk,
          ]),
        );

        // Revalidate every supplied source,
        // including sources the model did not cite.
        for (const prior of prompt.evidence) {
          const now = fresh.get(
            prior.chunkId,
          );

          if (
            !now ||
            now.documentId !==
              prior.documentId ||
            now.content !== prior.content ||
            now.documentName !==
              prior.documentName ||
            now.pageStart !==
              prior.pageStart ||
            now.pageEnd !== prior.pageEnd ||
            now.type !== prior.type ||
            now.chunkIndex !==
              prior.chunkIndex
          ) {
            throw new GenerationError(
              "STALE_EVIDENCE",
            );
          }
        }
      }

      signal.throwIfAborted();

      return (result = {
        ...draft,
        sources: supplied,
      });
    } catch (error) {
      if (
        error instanceof AppError &&
        error.status < 500 &&
        fallback === "RETRIEVAL_UNAVAILABLE"
      ) {
        requestError = error.code;
        throw error;
      }

      if (
        error instanceof GenerationError
      ) {
        validationReason = error.reason;
      }

      const category = signal.aborted
        ? "CANCELLED"
        : error instanceof GenerationError
          ? error.category
          : fallback;

      return (result = {
        status: "FAILED",
        answer:
          "The answer could not be generated.",
        citations: [],
        category,
        sources: supplied,
      });
    } finally {
      logger.info(
        {
          model: this.provider.model,
          outcome: requestError
            ? "REJECTED"
            : result.status,
          category:
            requestError ??
            (result.status === "FAILED"
              ? result.category
              : undefined),
          validationReason,
          evidenceCount: count,
          attempts,
          generationMs,
          durationMs: Date.now() - start,
        },
        "Answer request finished",
      );
    }
  }
}
