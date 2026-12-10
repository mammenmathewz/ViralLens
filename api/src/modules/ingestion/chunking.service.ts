import {
  IngestionError,
  type Chunk,
  type Extracted,
} from "./ingestion.types.js";

// UTF-8 byte count is a deliberately conservative budget for multilingual input.
const cost = (s: string) => Buffer.byteLength(s);
function split(text: string, budget: number): string[] {
  const pieces: string[] = [];
  let current = "";
  for (const word of text.match(/\S+\s*/gu) ?? []) {
    if (cost(current) + cost(word) > budget && current.trim()) {
      pieces.push(current.trim());
      current = "";
    }
    if (cost(word) <= budget) {
      current += word;
      continue;
    }
    let bytes = 0;
    for (const ch of word) {
      if (bytes + cost(ch) > budget) {
        if (current.trim()) pieces.push(current.trim());
        current = "";
        bytes = 0;
      }
      current += ch;
      bytes += cost(ch);
    }
  }
  if (current.trim()) pieces.push(current.trim());
  return pieces;
}
export function chunkDocument(
  doc: Extracted,
  target: number,
  overlap: number,
): Chunk[] {
  const chunks: Chunk[] = [];
  doc.pages.forEach((blocks, index) =>
    blocks.forEach((block, blockIndex) => {
      const lines = block.lines.map((s) => s.trim()).filter(Boolean);
      let prefix = "";
      if (
        block.type === "TABLE" &&
        lines.length > 1 &&
        cost(lines[0]) + 5 < target
      )
        prefix = lines.shift() + "\n";
      const budget = target - cost(prefix);
      let body = "";
      const emit = () => {
        if (!body.trim()) return;
        if (chunks.length >= 2048) throw new IngestionError("PDF_CHUNK_LIMIT");
        const content = prefix + body;
        chunks.push({
          content,
          type: block.type,
          pageStart: index + 1,
          pageEnd: index + 1,
          chunkIndex: chunks.length,
          tokenCount: cost(content),
          metadata: { blockIndex, uncertain: !!block.uncertain },
        });
      };
      for (const line of lines) {
        // Keep the original line exactly when it fits, including decimals and identifiers.
        const units =
          cost(line) <= budget || block.type === "TABLE"
            ? [line]
            : line.split(/(?<=[.!?])\s+/u);
        for (const unit of units)
          for (const part of cost(unit) <= budget
            ? [unit]
            : split(unit, budget)) {
            if (body && cost(body) + 1 + cost(part) > budget) {
              emit();
              const words = body.split(/\s+/);
              let tail = "";
              if (block.type === "TEXT")
                for (let i = words.length - 1; i >= 0; i--) {
                  const candidate = tail ? words[i] + " " + tail : words[i];
                  if (
                    cost(candidate) > overlap ||
                    cost(candidate) + 1 + cost(part) > budget
                  )
                    break;
                  tail = candidate;
                }
              body = tail;
            }
            body = body ? body + "\n" + part : part;
          }
      }
      emit();
    }),
  );
  if (!chunks.length) throw new IngestionError("PDF_NO_TEXT_OCR_REQUIRED");
  return chunks;
}
