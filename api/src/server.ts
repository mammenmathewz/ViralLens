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
const worker = new IngestionWorker(new IngestionService(new IngestionRepository(),storage));
const documents = new DocumentService(new DocumentRepository(), storage);
try {
  await storage.initialize();
  await documents.recover();
} catch {
  logger.fatal("Document storage initialization or reconciliation failed");
  await prisma.$disconnect();
  process.exit(1);
}
const server = createApp(new AuthRepository(), documents).listen(env.API_PORT, () => {
  logger.info({port:env.API_PORT},"API listening");
  if(env.INGESTION_WORKER_ENABLED) worker.start();
});
server.on("error", () => { logger.error("HTTP server error"); process.exitCode = 1; });
let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  const stopped=worker.stop();
  const deadline = setTimeout(() => server.closeAllConnections(), 10_000);
  deadline.unref();
  server.close(async () => {
    clearTimeout(deadline);
    try { await stopped; await prisma.$disconnect(); }
    catch { logger.error("Database disconnect failed"); process.exitCode = 1; }
  });
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
