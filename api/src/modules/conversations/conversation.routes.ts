import { Router, type Request } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { AppError, unauthorized } from "../../common/errors/app-error.js";
import { authenticate } from "../../common/middleware/authenticate.js";
import { validate } from "../../common/middleware/validate.js";
import { EventStream } from "../../common/utils/sse.js";
import { retrievalInput } from "../retrieval/retrieval.schema.js";
import { ChatService } from "../chat/chat.service.js";

const params = z.object({ conversationId: z.uuid().toLowerCase() });
const query = z.strictObject({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
const create = z.object({
  body: z
    .strictObject({ title: z.string().trim().min(1).max(160).optional() })
    .default({}),
});
function owner(req: Request) {
  if (!req.user) throw unauthorized();
  return req.user.id;
}
export function conversationRoutes(chat: ChatService) {
  const routes = Router(),
    repo = chat.conversations;
  let active = 0;
  routes.use(authenticate, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  routes.post(
    "/",
    validate(create, async ({ body }, req, res) => {
      res
        .status(201)
        .json({
          success: true,
          data: { conversation: await repo.create(owner(req), body.title) },
        });
    }),
  );
  routes.get(
    "/",
    validate(z.object({ query }), async ({ query }, req, res) => {
      res.json({
        success: true,
        data: { ...query, conversations: await repo.list(owner(req), query) },
      });
    }),
  );
  const history = validate(
    z.object({ params, query }),
    async ({ params, query }, req, res) => {
      res.json({
        success: true,
        data: await repo.history(owner(req), params.conversationId, query),
      });
    },
  );
  routes.get("/:conversationId", history);
  routes.get("/:conversationId/messages", history);
  routes.delete(
    "/:conversationId",
    validate(z.object({ params }), async ({ params }, req, res) => {
      await repo.remove(owner(req), params.conversationId);
      res.sendStatus(204);
    }),
  );
  routes.post(
    "/:conversationId/messages",
    validate(
      z.object({ params, body: retrievalInput.omit({ userId: true }) }),
      async ({ params: { conversationId }, body }, req, res) => {
        const input = { ...body, userId: owner(req) };
        await chat.prepare(conversationId, input);
        if (active >= env.CHAT_MAX_CONCURRENT)
          throw new AppError(
            429,
            "RATE_LIMIT_EXCEEDED",
            "Chat is busy. Try again shortly.",
          );
        const stream = new EventStream(res),
          start = Date.now();
        active++;
        try {
          stream.open();
          const { citations, ...answer } = await chat.run(
            conversationId,
            input,
            stream.signal,
            (stage) => stream.send("status", { stage }),
          );
          await stream.send("answer", answer);
          await stream.send("citations", { citations });
          await stream.send("done", {
            conversationId,
            messageId: answer.messageId,
          });
          req.log.info(
            {
              durationMs: Date.now() - start,
              answerStatus: answer.answerStatus,
              citationCount: citations.length,
            },
            "Chat delivered",
          );
        } catch (error) {
          if (!res.headersSent && !stream.signal.aborted) throw error;
          if (stream.signal.aborted)
            req.log.info({ durationMs: Date.now() - start }, "Chat cancelled");
          else {
            const safe =
              error instanceof AppError
                ? error
                : new AppError(
                    503,
                    "CHAT_FAILED",
                    "Chat could not be completed. Please retry.",
                  );
            req.log.warn({ code: safe.code }, "Chat stream failed");
            await stream
              .send("error", { code: safe.code, message: safe.message })
              .catch(() => {});
          }
        } finally {
          active--;
          stream.end();
        }
      },
    ),
  );
  return routes;
}
