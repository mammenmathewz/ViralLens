import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { AppError } from "../errors/app-error.js";

function classify(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError) return new AppError(400, "VALIDATION_ERROR", "Invalid request data", error.issues.map(i => i.path.join(".")));
  if (error && typeof error === "object" && "type" in error) {
    if (error.type === "entity.parse.failed") return new AppError(400, "VALIDATION_ERROR", "Malformed JSON");
    if (error.type === "entity.too.large") return new AppError(413, "VALIDATION_ERROR", "Request too large");
  }
  return new AppError(500, "INTERNAL_SERVER_ERROR", "Internal server error");
}
export const handleError: ErrorRequestHandler = (cause: unknown, req, res, next) => {
  const error = classify(cause);
  if (error.status === 500) req.log.error({ requestId: req.id }, "Unhandled request exception");
  if (res.headersSent) return next(error);
  res.status(error.status).json({ success: false, error: { code: error.code, message: error.message, details: error.details } });
};
