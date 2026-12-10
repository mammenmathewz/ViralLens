import { Router, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { env } from "../../config/env.js";
import { authenticate, cookieName, cookieOptions, issueToken } from "../../common/middleware/authenticate.js";
import { validate } from "../../common/middleware/validate.js";
import { AppError, unauthorized } from "../../common/errors/app-error.js";
import { login, signup } from "./auth.schema.js";
import type { AuthService } from "./auth.service.js";

function session(res: Response, status: number, user: Awaited<ReturnType<AuthService["me"]>>) {
  res.cookie(cookieName, issueToken(user.id), { ...cookieOptions, maxAge: env.JWT_EXPIRES_IN * 1000 });
  res.status(status).json({ success: true, data: { user } });
}
function limiter(limit: number) {
  return rateLimit({ windowMs: 15 * 60_000, limit, standardHeaders: "draft-8", legacyHeaders: false,
    handler: () => { throw new AppError(429, "RATE_LIMIT_EXCEEDED", "Too many attempts"); } });
}
export function authRoutes(auth: AuthService) {
  const router = Router();
  router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  router.post("/signup", limiter(10), validate(signup, async ({ body }, _req, res) => {
    session(res, 201, await auth.signup(body));
  }));
  router.post("/login", limiter(20), validate(login, async ({ body }, _req, res) => {
    session(res, 200, await auth.login(body));
  }));
  router.post("/logout", (_req, res) => {
    res.clearCookie(cookieName, cookieOptions).json({ success: true, data: {} });
  });
  router.get("/me", authenticate, async (req, res) => {
    if (!req.user) throw unauthorized();
    res.json({ success: true, data: { user: await auth.me(req.user.id) } });
  });
  return router;
}
