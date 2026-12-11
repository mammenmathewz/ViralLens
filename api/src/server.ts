
import { createServer } from "node:http";

import { env } from "./config/env.js";
import { prisma } from "@virallens/database";
import { createApp } from "./app.js";
import { AuthRepository } from "./modules/auth/auth.repository.js";
import { logger } from "./common/utils/logger.js";

import { LocalStorage } from "./infrastructure/storage/local-storage.provider.js";
import { DocumentService } from "./modules/documents/document.service.js";
import { DocumentRepository } from "./modules/documents/document.repository.js";

import { IngestionWorker } from "./workers/ingestion.worker.js";
import { IngestionService } from "./modules/ingestion/ingestion.service.js";
import { IngestionRepository } from "./modules/ingestion/ingestion.repository.js";

const storage = new LocalStorage();

const documents = new DocumentService(
  new DocumentRepository(),
  storage,
);

const worker = new IngestionWorker(
  new IngestionService(
    new IngestionRepository(),
    storage,
  ),
);

const app = createApp(
  new AuthRepository(),
  documents,
);

const server = createServer(app);

let closing = false;

function errorDetails(error: unknown) {
  return {
    errorType:
      error instanceof Error
        ? error.name
        : "UnknownError",

    code:
      error instanceof Error
        ? (error as NodeJS.ErrnoException).code
        : undefined,
  };
}

async function shutdown(
  reason: string,
  exitCode = 0,
) {
  if (closing) return;

  closing = true;

  logger.info(
    { reason, exitCode },
    "API shutdown started",
  );

  const deadline = setTimeout(() => {
    logger.error("Graceful shutdown timed out");

    server.closeAllConnections();

    process.exit(1);
  }, 15_000);

  deadline.unref();

  try {
    const stopped = worker.stop();

    const closed = new Promise<void>(
      (resolve, reject) => {
        if (!server.listening) {
          resolve();
          return;
        }

        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });

        server.closeIdleConnections();
      },
    );

    const results = await Promise.allSettled([
      stopped,
      closed,
    ]);

    for (const result of results) {
      if (result.status === "rejected") {
        exitCode = 1;

        logger.error(
          errorDetails(result.reason),
          "Resource shutdown failed",
        );
      }
    }

    await prisma.$disconnect();

    logger.info("API shutdown completed");
  } catch (error) {
    exitCode = 1;

    logger.error(
      errorDetails(error),
      "API shutdown failed",
    );
  } finally {
    clearTimeout(deadline);
    process.exit(exitCode);
  }
}

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

async function start() {
  try {
    await storage.initialize();

    logger.info("Document storage initialized");

    if (closing) return;

    await documents.recover();

    logger.info(
      "Document storage reconciliation completed",
    );

    if (closing) return;

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off("listening", onListening);
        reject(error);
      };

      const onListening = () => {
        server.off("error", onError);
        resolve();
      };

      server.once("error", onError);
      server.once("listening", onListening);

      server.listen(env.API_PORT);
    });

    server.on("error", (error) => {
      logger.error(
        errorDetails(error),
        "HTTP server error",
      );

      void shutdown("HTTP_SERVER_ERROR", 1);
    });

    if (closing) return;

    logger.info(
      {
        port: env.API_PORT,
        pid: process.pid,
      },
      "API listening",
    );

    if (env.INGESTION_WORKER_ENABLED) {
      worker.start();

      logger.info(
        {
          concurrency:
            env.INGESTION_WORKER_CONCURRENCY,
        },
        "Ingestion worker started",
      );
    }
  } catch (error) {
    logger.fatal(
      {
        ...errorDetails(error),
        port: env.API_PORT,
      },
      "API startup failed",
    );

    await shutdown("STARTUP_FAILED", 1);
  }
}

await start();
