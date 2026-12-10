import jwt from "jsonwebtoken";
import { z } from "zod";
import type { RequestHandler } from "express";
import { env } from "../../config/env.js";
import { unauthorized } from "../errors/app-error.js";

declare global {
  namespace Express { interface Request { user?: { id: string } } }
}
const claims = { issuer: "virallens-api", audience: "virallens-web" };
export const cookieName = "virallens_session";
export const cookieOptions = { httpOnly: true, secure: env.NODE_ENV === "production", sameSite: "lax", path: "/" } as const;
export function issueToken(id: string) {
  return jwt.sign({}, env.JWT_SECRET, { ...claims, algorithm: "HS256", subject: id, expiresIn: env.JWT_EXPIRES_IN });
}
export const authenticate: RequestHandler = (req, _res, next) => {
  const token: unknown = req.cookies?.[cookieName];
  if (typeof token !== "string") throw unauthorized();
  try {
    const payload = z.object({ sub: z.uuid(), exp: z.number().int() }).parse(jwt.verify(token, env.JWT_SECRET, { ...claims, algorithms: ["HS256"] }));
    req.user = { id: payload.sub };
  } catch { throw unauthorized(); }
  next();
};
