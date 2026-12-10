import { env } from "./config/env.js";
import { prisma } from "@virallens/database";
import { createApp } from "./app.js";
import { AuthRepository } from "./modules/auth/auth.repository.js";
import { logger } from "./common/utils/logger.js";

const server = createApp(new AuthRepository()).listen(env.API_PORT, () => logger.info({ port: env.API_PORT }, "API listening"));
server.on("error", () => { logger.error("HTTP server error"); process.exitCode = 1; });
let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  const deadline = setTimeout(() => server.closeAllConnections(), 10_000);
  deadline.unref();
  server.close(async () => {
    clearTimeout(deadline);
    try { await prisma.$disconnect(); }
    catch { logger.error("Database disconnect failed"); process.exitCode = 1; }
  });
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
