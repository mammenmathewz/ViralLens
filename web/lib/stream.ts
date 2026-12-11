import { ApiError, type Citation } from "./api";
export const stages = {
  retrieving: "Searching your documents…",
  generating: "Generating a grounded answer…",
  validating: "Validating citations…",
  persisting: "Saving conversation…",
};
type Answer = {
  messageId: string;
  content: string;
  answerStatus: "ANSWERED" | "INSUFFICIENT_EVIDENCE";
};
type Packet =
  | { event: "answer"; data: Answer }
  | { event: "citations"; data: { citations: Citation[] } }
  | { event: "status"; data: { stage: keyof typeof stages } }
  | { event: "done"; data: { conversationId: string; messageId: string } };
const invalid = () =>
  new ApiError(0, "INTERRUPTED", "The stream was interrupted.");
export async function readChat(
  response: Response,
  conversationId: string,
  signal: AbortSignal,
  onEvent: (p: Packet) => void,
) {
  if (
    !response.headers.get("content-type")?.startsWith("text/event-stream") ||
    !response.body
  )
    throw invalid();
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = "",
    event = "",
    data: string[] = [],
    answerId = "",
    cited = false,
    done = false;
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (!done) {
      signal.throwIfAborted();
      const next = await reader.read();
      signal.throwIfAborted();
      if (next.done) throw invalid();
      buffer += decoder.decode(next.value, { stream: true });
      let n: number;
      while (!done && (n = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, n).replace(/\r$/, "");
        buffer = buffer.slice(n + 1);
        if (line.startsWith(":")) continue;
        if (line) {
          const split = line.indexOf(":"),
            key = split < 0 ? line : line.slice(0, split),
            value = split < 0 ? "" : line.slice(split + 1).replace(/^ /, "");
          if (key === "event") event = value;
          if (key === "data") data.push(value);
          continue;
        }
        if (
          data.length &&
          ["status", "answer", "citations", "done", "error"].includes(event)
        ) {
          let v;
          try {
            v = JSON.parse(data.join("\n"));
          } catch {
            throw invalid();
          }
          if (!v || typeof v !== "object") throw invalid();
          if (event === "error")
            throw new ApiError(
              0,
              String(v.code),
              typeof v.message === "string" ? v.message : "Chat failed.",
            );
          if (event === "status") {
            if (!Object.hasOwn(stages, v.stage)) throw invalid();
            onEvent({ event, data: v });
          }
          if (event === "answer") {
            if (
              answerId ||
              typeof v.messageId !== "string" ||
              !v.messageId ||
              typeof v.content !== "string" ||
              !["ANSWERED", "INSUFFICIENT_EVIDENCE"].includes(v.answerStatus)
            )
              throw invalid();
            answerId = v.messageId;
            onEvent({ event, data: v });
          }
          if (event === "citations") {
            if (
              !answerId ||
              cited ||
              !Array.isArray(v.citations) ||
              !v.citations.every(
                (c: Citation) =>
                  c &&
                  Number.isInteger(c.position) &&
                  typeof c.documentId === "string" &&
                  typeof c.chunkId === "string" &&
                  typeof c.documentName === "string" &&
                  typeof c.excerpt === "string" &&
                  Number.isInteger(c.pageStart) &&
                  Number.isInteger(c.pageEnd),
              )
            )
              throw invalid();
            cited = true;
            onEvent({ event, data: v });
          }
          if (event === "done") {
            if (
              !answerId ||
              !cited ||
              v.messageId !== answerId ||
              v.conversationId !== conversationId
            )
              throw invalid();
            done = true;
            onEvent({ event, data: v });
          }
        }
        event = "";
        data = [];
      }
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
