import { randomUUID } from "node:crypto";
import { pino } from "pino";
import { pinoHttp } from "pino-http";

export const logger = pino({ redact: { paths: ["password", "passwordHash", "*.password", "*.passwordHash", "req.headers.authorization", "req.headers.cookie", "res.headers['set-cookie']"], remove: true } });
export const httpLogger = pinoHttp({
  logger,
  genReqId(_req, res) {
    const id = randomUUID();
    res.setHeader("X-Request-Id", id);
    return id;
  },
  customLogLevel: (_req, res) => res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info",
  serializers: {
    req: req => ({ id: req.id, method: req.method }),
    res: res => ({ statusCode: res.statusCode, route: res.raw.req?.route?.path ?? "unmatched" }),
    err: () => ({ type: "RequestError" }),
  },
});
