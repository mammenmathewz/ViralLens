// Conservative heuristic, not a model tokenizer. Keep byte caps independent.
export function estimateTokens(text: string): number {
  let count = 0;
  for (const part of text.match(/[A-Za-z]+|[0-9]+|\s+|[^A-Za-z0-9\s]/gu) ?? []) {
    if (/^[A-Za-z]+$/.test(part)) count += Math.ceil(part.length / 3);
    else if (/^[0-9]+$/.test(part)) count += Math.ceil(part.length / 2);
    else if (/^\s+$/.test(part)) count += Math.ceil(Buffer.byteLength(part) / 4);
    else count += Buffer.byteLength(part);
  }
  return count;
}
