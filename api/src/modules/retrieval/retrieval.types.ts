import type { ChunkType } from "@virallens/database";
export interface Source {
  chunkId: string;
  documentId: string;
  documentName: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  content: string;
  type: ChunkType;
  tokenCount: number;
}
export interface Candidate extends Source {
  semanticSimilarity?: number;
  lexicalScore?: number;
  allTermsMatch?: boolean;
  matchedTerms?: number;
}
export interface Ranked extends Candidate {
  semanticRank?: number;
  lexicalRank?: number;
  fusionScore: number;
}
export interface RetrievalInput {
  userId: string;
  question: string;
  documentIds?: string[];
}
export interface RetrievalResult {
  strategy?: "FULL_CONTEXT" | "HYBRID";
  evidence: (Ranked & { label: string })[];
  sourceDocumentIds: string[];
  estimatedContextTokens: number;
  context: string;
  status: "EVIDENCE_FOUND" | "NO_EVIDENCE";
}
