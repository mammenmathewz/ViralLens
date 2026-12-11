type Code = "SCOPE_CHANGED" | "CHAT_FAILED" | "VALIDATION_ERROR" | "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "INVALID_CREDENTIALS" | "RATE_LIMIT_EXCEEDED" | "INTERNAL_SERVER_ERROR";
type DocumentCode = "DOCUMENT_NOT_FOUND" | "INVALID_FILE_TYPE" | "FILE_TOO_LARGE" | "FILE_REQUIRED" | "INVALID_PDF" | "DUPLICATE_DOCUMENT" | "DOCUMENT_NAME_CONFLICT" | "DOCUMENT_DELETING" | "DOCUMENT_STORAGE_ERROR" | "DOCUMENT_REPLACEMENT_CONFLICT";
export class AppError extends Error {
  constructor(readonly status: number, readonly code: Code | DocumentCode | "RETRIEVAL_UNAVAILABLE", message: string, readonly details?: string[] | { documents: readonly { id: string }[] }) {
    super(message);
  }
}
export const unauthorized = () => new AppError(401, "UNAUTHORIZED", "Authentication required");
