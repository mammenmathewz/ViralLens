import { estimateTokens } from "../../common/utils/token-estimate.js";
import type { Ranked, RetrievalResult } from "./retrieval.types.js";
export function buildContext(
  rows: Ranked[],
  limit: number,
  budget: number,
  complete = false,
): RetrievalResult {
  const evidence: RetrievalResult["evidence"] = [];
  const seen = new Set<string>();
  const parts: string[] = [];
  let estimatedContextTokens = 0;
  for (const chunk of rows) {
    const normalized = chunk.content.trim().replace(/\s+/gu, " ");
    const canonical = `${chunk.documentId}:${chunk.pageStart}:${chunk.pageEnd}:${normalized}`;
    if (!normalized || (!complete && seen.has(canonical))) continue;
    if (
      !complete && evidence.some(
        (e) =>
          e.documentId === chunk.documentId &&
          e.pageStart === chunk.pageStart &&
          e.content.includes(chunk.content),
      )
    )
      continue;
    const label = "S" + (evidence.length + 1);
    const part = JSON.stringify({
      label,
      documentName: chunk.documentName,
      pages: [chunk.pageStart, chunk.pageEnd],
      content: chunk.content,
    });
    const size = estimateTokens([...parts, part].join("\n"));
    if (size > budget) continue;
    evidence.push({ ...chunk, label });
    seen.add(canonical);
    parts.push(part);
    estimatedContextTokens = size;
    if (evidence.length === limit) break;
  }
  return {
    strategy: complete ? "FULL_CONTEXT" : "HYBRID",
    evidence,
    sourceDocumentIds: [...new Set(evidence.map((c) => c.documentId))],
    context: parts.join("\n"),
    estimatedContextTokens,
    status: evidence.length ? "EVIDENCE_FOUND" : "NO_EVIDENCE",
  };
}
