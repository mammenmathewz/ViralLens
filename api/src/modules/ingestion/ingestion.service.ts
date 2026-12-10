import { env } from "../../config/env.js";
import { logger } from "../../common/utils/logger.js";
import type { StorageProvider } from "../../infrastructure/storage/local-storage.provider.js";
import { PdfExtractor } from "../../infrastructure/pdf/pdfjs-extractor.js";
import { OllamaClient } from "../../infrastructure/ollama/ollama.client.js";
import { chunkDocument } from "./chunking.service.js";
import { IngestionRepository, type Claim } from "./ingestion.repository.js";
import { IngestionError, type Embedded } from "./ingestion.types.js";

export class IngestionService {
  constructor(
    readonly repo: IngestionRepository,
    private readonly storage: StorageProvider,
    private readonly extractor = new PdfExtractor(env.MAX_PDF_PAGES),
    private readonly client: Pick<OllamaClient, "embed"> = new OllamaClient(),
  ) {}
  async process(c: Claim, signal: AbortSignal) {
    const started = Date.now();
    const log = logger.child({
      jobId: c.id,
      documentId: c.documentId,
      attempt: c.attempts,
    });
    signal.throwIfAborted();
    await this.repo.renew(c);
    log.info({ stage: "extract" }, "Ingestion started");
    const stream = await this.storage
      .download(c.userId + "/" + c.documentId + ".pdf")
      .catch(() => {
        throw new IngestionError("STORAGE_UNAVAILABLE", true);
      });
    const doc = await this.extractor.extract(stream, signal);
    signal.throwIfAborted();
    const chunks = chunkDocument(
      doc,
      env.CHUNK_TARGET_TOKENS,
      env.CHUNK_OVERLAP_TOKENS,
    );
    const rows: Embedded[] = [];
    const size = env.OLLAMA_EMBEDDING_BATCH_SIZE;
    log.info(
      {
        stage: "embed",
        pages: doc.pages.length,
        chunks: chunks.length,
        batches: Math.ceil(chunks.length / size),
      },
      "Embedding chunks",
    );
    for (let i = 0; i < chunks.length; i += size) {
      signal.throwIfAborted();
      const batch = chunks.slice(i, i + size);
      const vectors = await this.client.embed(
        batch.map((k) => k.content),
        signal,
      );
      batch.forEach((k, j) => rows.push({ ...k, vector: vectors[j] }));
    }
    signal.throwIfAborted();
    await this.repo.complete(c, rows, doc.pages.length, doc.emptyPages);
    log.info(
      { stage: "completed", durationMs: Date.now() - started },
      "Ingestion completed",
    );
  }
}
