import { Worker } from "node:worker_threads";
import { addAbortSignal, type Readable } from "node:stream";
import {
  IngestionError,
  type Extracted,
} from "../../modules/ingestion/ingestion.types.js";
export class PdfExtractor {
  constructor(private readonly pages: number) {}
  async extract(stream: Readable, signal: AbortSignal): Promise<Extracted> {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of addAbortSignal(deadline, stream)) {
      size += part.length;
      if (size > 64 * 1024 * 1024)
        throw new IngestionError("PDF_RESOURCE_LIMIT");
      parts.push(part);
    }
    deadline.throwIfAborted();
    const bytes = Uint8Array.from(Buffer.concat(parts));
    parts.length = 0;
    const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
    const worker = new Worker(
      new URL("./pdf-thread." + extension, import.meta.url),
      {
        workerData: { bytes, limit: this.pages },
        transferList: [bytes.buffer],
        execArgv: [],
        stdout: true,
        stderr: true,
        resourceLimits: { maxOldGenerationSizeMb: 256 },
      },
    );
    worker.stdout.resume();
    worker.stderr.resume();
    let abort: () => void = () => {};
    try {
      return await new Promise<Extracted>((resolve, reject) => {
        abort = () => reject(new IngestionError("PDF_EXTRACTION_TIMEOUT"));
        deadline.addEventListener("abort", abort, { once: true });
        if (deadline.aborted) abort();
        worker.once("message", (msg) =>
          msg.result
            ? resolve(msg.result)
            : reject(new IngestionError(msg.code)),
        );
        worker.once("error", () =>
          reject(new IngestionError("PDF_EXTRACTOR_FAILURE")),
        );
        worker.once("exit", () =>
          reject(new IngestionError("PDF_EXTRACTOR_FAILURE")),
        );
      });
    } finally {
      deadline.removeEventListener("abort", abort);
      await worker.terminate();
    }
  }
}
