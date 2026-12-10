import type { RequestHandler, Request, Response } from "express";
import type { ZodType } from "zod";

export function validate<T>(schema: ZodType<T>, handle: (input: T, req: Request, res: Response) => Promise<void>): RequestHandler {
  return async (req, res) => handle(schema.parse({ body: req.body, params: req.params, query: req.query }), req, res);
}
