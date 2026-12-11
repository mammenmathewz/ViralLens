import { z } from "zod";
import type { RetrievalResult, Source } from "../retrieval/retrieval.types.js";

export type Evidence = RetrievalResult["evidence"];
export type AnswerStage = "retrieving" | "generating" | "validating";
export type Dependencies = Pick<Source, "chunkId" | "documentId">[];
export type Citation = Pick<
  Source,
  | "chunkId"
  | "documentId"
  | "documentName"
  | "chunkIndex"
  | "pageStart"
  | "pageEnd"
  | "type"
> & { label: string };
export type Failure =
  | "RETRIEVAL_UNAVAILABLE"
  | "MODEL_UNAVAILABLE"
  | "MODEL_MISSING"
  | "TIMEOUT"
  | "CANCELLED"
  | "INVALID_GENERATION"
  | "OUTPUT_LIMIT"
  | "CONTEXT_LIMIT"
  | "STALE_EVIDENCE"
  | "REVALIDATION_FAILED";
export class GenerationError extends Error {
  constructor(readonly category: Failure) {
    super(category);
  }
}
export type AnswerResult =
  | {
      status: "ANSWERED";
      answer: string;
      citations: Citation[];
      sources: Pick<Source, "chunkId" | "documentId">[];
    }
  | {
      status: "INSUFFICIENT_EVIDENCE";
      answer: string;
      citations: [];
      sources: Dependencies;
    }
  | {
      status: "FAILED";
      answer: string;
      citations: [];
      category: Failure;
      sources: Dependencies;
    };
export const abstain = (): AnswerResult => ({
  sources: [],
  status: "INSUFFICIENT_EVIDENCE",
  answer:
    "The selected documents do not provide enough evidence to answer this question.",
  citations: [],
});
export const wire = z.strictObject({
  status: z.enum(["ANSWERED", "INSUFFICIENT_EVIDENCE"]),
  answer: z.string(),
});
export const responseSchema = z.toJSONSchema(wire);
export type Messages = { role: "system" | "user"; content: string }[];
export interface AnswerProvider {
  readonly model: string;
  generate(messages: Messages, signal: AbortSignal): Promise<unknown>;
}
