export type Block = {
  type: "TEXT" | "TABLE";
  lines: string[];
  uncertain?: boolean;
};
export type Extracted = { pages: Block[][]; emptyPages: number[] };
export type Chunk = {
  chunkIndex: number;
  content: string;
  type: Block["type"];
  pageStart: number;
  pageEnd: number;
  tokenCount: number;
  metadata: { blockIndex: number; uncertain: boolean };
};
export type Embedded = Chunk & { vector: number[] };
export class IngestionError extends Error {
  constructor(
    readonly code: string,
    readonly retryable = false,
  ) {
    super(code);
  }
}
export class LostClaim extends Error {}
