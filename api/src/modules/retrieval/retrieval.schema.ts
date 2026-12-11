import { z } from "zod";
import { env } from "../../config/env.js";
export const retrievalInput = z.strictObject({
  userId: z.uuid().toLowerCase(),
  question: z
    .string()
    .max(env.RETRIEVAL_MAX_QUERY_LENGTH)
    .trim()
    .min(1)
    .refine((q) => !q.includes("\0"))
    .transform((q) => q.replace(/\s+/gu, " ")),
  documentIds: z
    .array(z.uuid().toLowerCase())
    .min(1)
    .max(64)
    .transform((ids) => [...new Set(ids)])
    .optional(),
});
const stop = new Set(
  "a an and are as at be by can do does did for from how i in into is it many may much of on or our should the their there these to what when where which who why will with would top main list tell please describe explain summarize".split(
    " ",
  ),
);
export function lexicalTerms(question: string) {
  // Preserve hyphenated identifiers and decimal values for PostgreSQL's simple parser.
  const words =
    question.toLowerCase().match(/[\p{L}\p{N}]+(?:[._-][\p{L}\p{N}]+)*/gu) ??
    [];
  return [...new Set(words.filter((w) => !stop.has(w)))];
}
