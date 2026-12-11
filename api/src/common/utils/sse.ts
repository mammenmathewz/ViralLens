import type { Response } from "express";
import { once } from "node:events";

export class EventStream {
  private controller = new AbortController();
  readonly signal = this.controller.signal;
  private heartbeat?: NodeJS.Timeout;
  private abort = () => this.controller.abort();
  constructor(private readonly res: Response) {
    res.once("close", this.abort);
    res.on("error", this.abort);
    if (res.destroyed || res.writableEnded) this.abort();
  }
  open() {
    this.signal.throwIfAborted();
    this.res.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    });
    this.res.flushHeaders();
    this.heartbeat = setInterval(() => {
      if (
        !this.signal.aborted &&
        !this.res.destroyed &&
        !this.res.writableEnded &&
        !this.res.writableNeedDrain
      ) {
        try {
          this.res.write(": keep-alive\n\n");
        } catch {
          this.abort();
        }
      }
    }, 15000).unref();
  }
  async send(
    event: "status" | "answer" | "citations" | "error" | "done",
    data: unknown,
  ) {
    this.signal.throwIfAborted();
    if (this.res.destroyed || this.res.writableEnded) {
      this.abort();
      this.signal.throwIfAborted();
    }
    try {
      if (
        !this.res.write(
          "event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n",
        )
      )
        await once(this.res, "drain", {
          signal: AbortSignal.any([this.signal, AbortSignal.timeout(30000)]),
        });
    } catch (error) {
      this.abort();
      if (!this.res.destroyed) this.res.destroy();
      throw error;
    }
  }
  end() {
    clearInterval(this.heartbeat);
    if (this.res.headersSent && !this.res.destroyed && !this.res.writableEnded)
      this.res.end();
    this.res.off("close", this.abort);
    this.res.off("error", this.abort);
  }
}
