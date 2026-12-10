import { env } from "../../config/env.js";
import { IngestionError } from "../../modules/ingestion/ingestion.types.js";
export function vector(value: unknown): number[] {
  if (
    !Array.isArray(value) ||
    value.length !== 1024 ||
    !value.every(
      (n) => typeof n === "number" && Number.isFinite(Math.fround(n)),
    ) ||
    !value.some((n) => Math.fround(n) !== 0)
  )
    throw new IngestionError("EMBEDDING_INVALID_VECTOR");
  return value;
}
export class OllamaClient {
  constructor(private readonly send: typeof fetch = fetch) {}
  async embed(input: string[], signal: AbortSignal): Promise<number[][]> {
    const deadline = AbortSignal.any([
      signal,
      AbortSignal.timeout(env.OLLAMA_REQUEST_TIMEOUT_MS),
    ]);
    try {
      const response = await this.send(
        new URL("/api/embed", env.OLLAMA_BASE_URL),
        {
          method: "POST",
          redirect: "error",
          signal: deadline,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: env.OLLAMA_EMBEDDING_MODEL,
            input,
            truncate: false,
          }),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw new IngestionError(
          "EMBEDDING_HTTP_" + response.status,
          response.status >= 500 || [408, 429].includes(response.status),
        );
      }
      const reader = response.body?.getReader();
      if (!reader) throw new IngestionError("EMBEDDING_INVALID_RESPONSE");
      const parts: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if ((size += value.length) > input.length * 65536 + 65536) {
          await reader.cancel();
          throw new IngestionError("EMBEDDING_INVALID_RESPONSE");
        }
        parts.push(value);
      }
      const data = JSON.parse(Buffer.concat(parts).toString());
      if (
        !Array.isArray(data?.embeddings) ||
        data.embeddings.length !== input.length
      )
        throw new IngestionError("EMBEDDING_INVALID_RESPONSE");
      return data.embeddings.map(vector);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof IngestionError) throw error;
      if (error instanceof SyntaxError)
        throw new IngestionError("EMBEDDING_INVALID_RESPONSE");
      throw new IngestionError("EMBEDDING_UNAVAILABLE", true);
    }
  }
}
