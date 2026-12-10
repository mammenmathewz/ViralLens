import type { Candidate, Ranked } from "./retrieval.types.js";
export function fuse(
  semantic: Candidate[],
  lexical: Candidate[],
  k: number,
): Ranked[] {
  const merged = new Map<string, Ranked>();
  for (const [list, key] of [
    [semantic, "semanticRank"],
    [lexical, "lexicalRank"],
  ] as const) {
    list.forEach((row, i) => {
      const entry = merged.get(row.chunkId) ?? { ...row, fusionScore: 0 };
      if (entry[key] !== undefined) return;
      Object.assign(entry, row);
      entry[key] = i + 1;
      entry.fusionScore += 1 / (k + i + 1);
      merged.set(row.chunkId, entry);
    });
  }
  return [...merged.values()].sort(
    (a, b) =>
      b.fusionScore - a.fusionScore ||
      (a.chunkId < b.chunkId ? -1 : a.chunkId > b.chunkId ? 1 : 0),
  );
}
