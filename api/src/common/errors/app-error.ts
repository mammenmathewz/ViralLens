type Code = "VALIDATION_ERROR" | "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "INVALID_CREDENTIALS" | "RATE_LIMIT_EXCEEDED" | "INTERNAL_SERVER_ERROR";
export class AppError extends Error {
  constructor(readonly status: number, readonly code: Code, message: string, readonly details?: string[]) {
    super(message);
  }
}
export const unauthorized = () => new AppError(401, "UNAUTHORIZED", "Authentication required");
