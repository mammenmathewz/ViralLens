import { AppError } from "../../common/errors/app-error.js";
import { logger } from "../../common/utils/logger.js";
import { env } from "../../config/env.js";
import {
  OllamaClient,
  vector,
} from "../../infrastructure/ollama/ollama.client.js";
import { RetrievalRepository } from "./retrieval.repository.js";
import { lexicalTerms, retrievalInput } from "./retrieval.schema.js";
import { fuse } from "./rank-fusion.js";
import { buildPrompt } from "../answers/prompt-builder.js";
import { GenerationError } from "../answers/answer.types.js";
import { buildContext } from "./context-builder.js";
import type { RetrievalInput } from "./retrieval.types.js";

export class RetrievalService {
  constructor(
    private readonly repo = new RetrievalRepository(),
    private readonly client: Pick<OllamaClient, "embed"> = new OllamaClient(),
    private readonly mode: "adaptive" | "hybrid" = "adaptive",
  ) {}
  async retrieve(
    input: RetrievalInput,
    signal = new AbortController().signal,
    requestId?: string,
  ) {
    const start = Date.now(),
      stats = {
        embeddingMs: 0,
        semantic: 0,
        lexical: 0,
        fused: 0,
        selected: 0,
        estimatedContextTokens: 0,
      };
    try {
      const parsed = retrievalInput.safeParse(input);
      if (!parsed.success)
        throw new AppError(400, "VALIDATION_ERROR", "Invalid retrieval input");
      const scope = parsed.data;
      const empty = buildContext(
        [],
        env.RETRIEVAL_FINAL_TOP_K,
        env.RETRIEVAL_MAX_CONTEXT_TOKENS,
      );
      signal.throwIfAborted();
      if (
        !(await this.repo.available(scope)) ||
        !/[\p{L}\p{N}]/u.test(scope.question)
      )
        return empty;
      if (this.mode === "adaptive") {
        const rows = await this.repo.complete(scope);
        signal.throwIfAborted();
        if (rows.length && (scope.documentIds === undefined ||
            scope.documentIds.every(id => rows.some(row => row.documentId === id)))) {
          const full = buildContext(rows.map(row => ({ ...row, fusionScore: 0 })),
            rows.length, env.ANSWER_CONTEXT_WINDOW - env.ANSWER_MAX_OUTPUT_TOKENS, true);
          if (full.evidence.length === rows.length) {
            try {
              const prompt = buildPrompt(scope.question, full.evidence,
                env.ANSWER_CONTEXT_WINDOW, env.ANSWER_MAX_OUTPUT_TOKENS);
              if (prompt.evidence.length === rows.length) {
                stats.selected = rows.length;
                stats.estimatedContextTokens = full.estimatedContextTokens;
                return full;
              }
            } catch (error) {
              if (!(error instanceof GenerationError) || error.category !== "CONTEXT_LIMIT") throw error;
            }
          }
        }
      }
      const before = Date.now();
      let embedding: number[];
      try {
        const result = await this.client.embed([scope.question], signal);
        if (result.length !== 1) throw new Error();
        embedding = vector(result[0]);
      } catch {
        signal.throwIfAborted();
        throw new AppError(
          503,
          "RETRIEVAL_UNAVAILABLE",
          "Query embedding unavailable",
        );
      } finally {
        stats.embeddingMs = Date.now() - before;
      }
      const [semantic, lexical] = await Promise.all([
        this.repo.semantic(scope, embedding),
        this.repo.lexical(scope, lexicalTerms(scope.question)),
      ]);
      const ranked = fuse(semantic, lexical, env.RETRIEVAL_RRF_K);
      Object.assign(stats, {
        semantic: semantic.length,
        lexical: lexical.length,
        fused: ranked.length,
      });
      const usable = ranked.filter(
        (c) =>
          c.allTermsMatch ||
          (c.semanticSimilarity ?? -1) >= env.RETRIEVAL_MIN_SIMILARITY ||
          ((c.matchedTerms ?? 0) >= 1 && c.semanticRank !== undefined &&
            (c.semanticSimilarity ?? -1) >= Math.max(0.35, env.RETRIEVAL_MIN_SIMILARITY - 0.1)),
      );
      const fresh = new Map(
        (
          await this.repo.current(
            scope,
            usable.map((c) => c.chunkId),
          )
        ).map((c) => [c.chunkId, c]),
      );
      signal.throwIfAborted();
      const result = buildContext(
        usable.flatMap((c) => {
          const row = fresh.get(c.chunkId);
          return row && row.content === c.content ? [{ ...c, ...row }] : [];
        }),
        env.RETRIEVAL_FINAL_TOP_K,
        env.RETRIEVAL_MAX_CONTEXT_TOKENS,
      );
      stats.selected = result.evidence.length;
      stats.estimatedContextTokens = result.estimatedContextTokens;
      return result;
    } catch (error) {
      signal.throwIfAborted();
      const safe =
        error instanceof AppError
          ? error
          : new AppError(
              503,
              "RETRIEVAL_UNAVAILABLE",
              "Retrieval database unavailable",
            );
      logger.warn({ requestId, code: safe.code }, "Retrieval failed");
      throw safe;
    } finally {
      logger.info(
        { requestId, durationMs: Date.now() - start, ...stats },
        "Retrieval finished",
      );
    }
  }
}
