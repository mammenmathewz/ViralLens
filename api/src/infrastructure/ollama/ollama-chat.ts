import { env } from "../../config/env.js";
import {
  GenerationError,
  responseSchema,
  type AnswerProvider,
  type Messages,
} from "../../modules/answers/answer.types.js";

export class OllamaChat implements AnswerProvider {
  readonly model = env.OLLAMA_CHAT_MODEL;
  constructor(private readonly send: typeof fetch = fetch) {}
  async generate(messages: Messages, signal: AbortSignal): Promise<unknown> {
    const timer = AbortSignal.timeout(env.OLLAMA_REQUEST_TIMEOUT_MS);
    const deadline = AbortSignal.any([signal, timer]);
    try {
      const response = await this.send(
        new URL("/api/chat", env.OLLAMA_BASE_URL),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          redirect: "error",
          signal: deadline,
          body: JSON.stringify({
            model: this.model,
            messages,
            format: responseSchema,
            stream: false,
            options: {
              num_ctx: env.ANSWER_CONTEXT_WINDOW,
              num_predict: env.ANSWER_MAX_OUTPUT_TOKENS,
              temperature: env.ANSWER_TEMPERATURE,
            },
          }),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw new GenerationError(
          response.status === 404 ? "MODEL_MISSING" : "MODEL_UNAVAILABLE",
        );
      }
      const reader = response.body?.getReader();
      if (!reader) throw new GenerationError("INVALID_GENERATION");
      const parts: Uint8Array[] = [];
      let bytes = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if ((bytes += value.length) > 65536) {
          await reader.cancel();
          throw new GenerationError("OUTPUT_LIMIT");
        }
        parts.push(value);
      }
      const packet = JSON.parse(Buffer.concat(parts).toString());
      if (
        packet?.done_reason === "length" ||
        packet?.eval_count > env.ANSWER_MAX_OUTPUT_TOKENS
      )
        throw new GenerationError("OUTPUT_LIMIT");
      if (
        packet?.done !== true ||
        packet.done_reason !== "stop" ||
        packet.message?.role !== "assistant" ||
        typeof packet.message.content !== "string" ||
        packet.message.tool_calls?.length
      )
        throw new GenerationError("INVALID_GENERATION");
      return JSON.parse(packet.message.content);
    } catch (error) {
      if (signal.aborted) throw new GenerationError("CANCELLED");
      if (timer.aborted) throw new GenerationError("TIMEOUT");
      if (error instanceof GenerationError) throw error;
      throw new GenerationError(
        error instanceof SyntaxError
          ? "INVALID_GENERATION"
          : "MODEL_UNAVAILABLE",
      );
    }
  }
}
