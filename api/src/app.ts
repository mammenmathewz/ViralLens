import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import { httpLogger } from "./common/utils/logger.js";
import { AppError } from "./common/errors/app-error.js";
import { handleError } from "./common/middleware/error-handler.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import type { Users } from "./modules/auth/auth.repository.js";

import { documentRoutes } from "./modules/documents/document.routes.js";
import type { DocumentService } from "./modules/documents/document.service.js";

import { ChatService } from "./modules/chat/chat.service.js";
import { conversationRoutes } from "./modules/conversations/conversation.routes.js";

export function createApp(users: Users, documents?: DocumentService, chat=new ChatService()) {
  const app = express();
  app.disable("x-powered-by");
  app.use(httpLogger, helmet(), cors({ origin: env.FRONTEND_URL, credentials: true }));
  app.use((req, _res, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.get("origin") !== env.FRONTEND_URL)
      throw new AppError(403, "FORBIDDEN", "Trusted origin required");
    next();
  });
  app.use(express.json({ limit: "32kb" }), cookieParser());
  app.get("/health", (_req, res) => { res.json({ status: "ok" }); });
  app.use("/api/auth", authRoutes(new AuthService(users)));
  app.use("/api/conversations",conversationRoutes(chat));
  if (documents) app.use("/api/documents", documentRoutes(documents));
  app.use(() => { throw new AppError(404, "NOT_FOUND", "Route not found"); });
  app.use(handleError);
  return app;
}
