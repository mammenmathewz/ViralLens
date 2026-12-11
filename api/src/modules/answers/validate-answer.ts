import {
  abstain,
  GenerationError,
  wire,
  type AnswerResult,
  type Evidence,
  type Citation,
} from "./answer.types.js";

const invalid = (): never => {
  throw new GenerationError("INVALID_GENERATION");
};
export function validateAnswer(
  raw: unknown,
  evidence: Evidence,
  _maxOutput: number,
  question: string,
): AnswerResult {
  const parsed = wire.safeParse(raw);
  if (!parsed.success) return invalid();
  const { status, answer } = parsed.data;
  if (Buffer.byteLength(JSON.stringify(parsed.data), "utf8") > 65536)
    throw new GenerationError("OUTPUT_LIMIT");
  if (status === "INSUFFICIENT_EVIDENCE")
    return answer === "" ? abstain() : invalid();
  // Match first-column keys as complete word sequences (e.g. regional vs interregional).
  const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");
  const asked = " " + words(question) + " ";
  const available = new Map(evidence.map((row) => [row.label, row]));
  const citations = new Map<string, Citation>();
  const text = answer.trim();
  if (!text) return invalid();
  for (const line of text.split(/\n+/).filter((s) => s.trim())) {
    const refs = [...line.matchAll(/\[(S[1-9]\d*)\]/g)];
    const prose = line.replace(/\[S[1-9]\d*\]/g, "");
    if (
      !refs.length ||
      /[\[\]]|\bS\d+\b/iu.test(prose) ||
      !/[\p{L}\p{N}]/u.test(prose)
    )
      return invalid();
    const support: string[] = [];
    for (const [, label] of refs) {
      const row = available.get(label);
      if (!row) return invalid();
      if (row.type === "TABLE") {
        for (const dataRow of row.content.split("\n").slice(1)) {
          const [key, ...cells] = dataRow.split("|");
          if (cells.length && words(key) && asked.includes(" " + words(key) + " ")) support.push(dataRow);
        }
        if (!row.content.split("\n").slice(1).some(dataRow => {
          const [key, ...cells] = dataRow.split("|");
          return cells.length && words(key) && asked.includes(" " + words(key) + " ");
        })) return invalid();
      } else support.push(row.content);
      const {
        chunkId,
        documentId,
        documentName,
        pageStart,
        pageEnd,
        type,
        chunkIndex,
      } = row;
      citations.set(label, {
        label,
        chunkId,
        documentId,
        documentName,
        pageStart,
        pageEnd,
        type,
        chunkIndex,
      });
    }
    // Verify literal numeric tokens on this line against its cited text (including decimal precision).
    const numbers = (s: string) => s.match(/[-+]?\d+(?:[.,]\d+)*/g) ?? [];
    const allowed = new Set(support.flatMap(numbers));
    if (numbers(prose).some((n) => !allowed.has(n))) return invalid();
  }
  if (!citations.size) return invalid();
  return {
    status: "ANSWERED",
    answer: text,
    citations: [...citations.values()],
    sources: evidence.map(({ chunkId, documentId }) => ({
      chunkId,
      documentId,
    })),
  };
}
