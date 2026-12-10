import { setTimeout as sleep } from "node:timers/promises";
import { env } from "../config/env.js";
import { logger } from "../common/utils/logger.js";
import {
  IngestionError,
  LostClaim,
} from "../modules/ingestion/ingestion.types.js";
import type { IngestionService } from "../modules/ingestion/ingestion.service.js";
import type { Claim } from "../modules/ingestion/ingestion.repository.js";

export class IngestionWorker {
  private stopSignal = new AbortController();
  private loops: Promise<void>[] = [];
  constructor(private readonly service: IngestionService) {}
  start() {
    if (this.loops.length) return;
    this.loops = Array.from({ length: env.INGESTION_WORKER_CONCURRENCY }, () =>
      this.poll(),
    );
  }
  async stop() {
    this.stopSignal.abort();
    await Promise.all(this.loops);
  }
  private async poll() {
    const signal = this.stopSignal.signal;
    while (!signal.aborted) {
      try {
        const claim = await this.service.repo.claim();
        if (claim && !signal.aborted) {
          await this.run(claim);
          continue;
        }
      } catch {
        logger.warn(
          { stage: "queue" },
          "Ingestion queue temporarily unavailable",
        );
      }
      await sleep(env.INGESTION_POLL_INTERVAL_MS, undefined, { signal }).catch(
        () => {},
      );
    }
  }
  async run(c: Claim) {
    const active = new AbortController();
    const signal = AbortSignal.any([this.stopSignal.signal, active.signal]);
    const beat = async () => {
      try {
        while (!signal.aborted) {
          await sleep(env.INGESTION_HEARTBEAT_INTERVAL_MS, undefined, {
            signal,
          });
          await this.service.repo.renew(c);
        }
      } catch {
        active.abort();
      }
    };
    const heartbeat = beat();
    try {
      await this.service.process(c, signal);
    } catch (error) {
      if (!signal.aborted && !(error instanceof LostClaim)) {
        const failure =
          error instanceof IngestionError
            ? error
            : new IngestionError("INGESTION_UNAVAILABLE", true);
        try {
          const retryMs = await this.service.repo.fail(c, failure);
          logger.warn(
            { jobId: c.id, attempt: c.attempts, code: failure.code, retryMs },
            "Ingestion unsuccessful",
          );
        } catch (e) {
          if (!(e instanceof LostClaim)) throw e;
        }
      }
    } finally {
      active.abort();
      await heartbeat;
    }
  }
}
