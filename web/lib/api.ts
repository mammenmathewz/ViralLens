export interface User {
  id: string;
  name: string;
  email: string;
}
export interface Doc {
  id: string;
  name: string;
  originalFilename: string;
  status: "PENDING" | "PROCESSING" | "READY" | "FAILED" | "DELETING";
  sizeBytes: number;
  pageCount: number | null;
  ingestionNotice?: string | null;
}
export interface Conversation {
  id: string;
  title: string;
  updatedAt: string;
}
export interface Citation {
  position: number;
  documentId: string;
  documentName: string;
  chunkId: string;
  pageStart: number;
  pageEnd: number;
  excerpt: string;
}
export interface Message {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  answerStatus: "ANSWERED" | "INSUFFICIENT_EVIDENCE" | "FAILED" | null;
  citations: Citation[];
}
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: { documents?: Pick<Doc, "id" | "name">[] },
  ) {
    super(message);
  }
}
export const apiBase = (
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:4000"
).replace(/\/$/, "");
export const maxMB = Number(process.env.NEXT_PUBLIC_UPLOAD_LIMIT) || 25;
export const maxQuestion =
  Number(process.env.NEXT_PUBLIC_QUESTION_LIMIT) || 2000;
let generation = 0;
export function sessionChanged() {
  generation++;
}
export async function request(path: string, init: RequestInit = {}) {
  const owner = generation;
  let res: Response;
  try {
    res = await fetch(apiBase + "/api" + path, {
      ...init,
      credentials: "include",
      cache: "no-store",
    });
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new ApiError(
      0,
      "NETWORK",
      "Cannot reach the API. Check your connection and try again.",
    );
  }
  if (owner !== generation)
    throw new DOMException("Session changed", "AbortError");
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    if (
      res.status === 401 &&
      !path.startsWith("/auth/") &&
      owner === generation
    )
      window.dispatchEvent(new Event("session-expired"));
    throw new ApiError(
      res.status,
      body?.error?.code || "REQUEST_FAILED",
      typeof body?.error?.message === "string"
        ? body.error.message
        : "The request could not be completed.",
      body?.error?.details,
    );
  }
  return res;
}
export function api<T = void>(path: string, init?: RequestInit): Promise<T>;
export async function api<T>(
  path: string,
  init: RequestInit = {},
): Promise<T | undefined> {
  const res = await request(path, init);
  return res.status === 204 ? undefined : (await res.json()).data;
}
export const json = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});
export const feedback = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : "Something went wrong. Please try again.";
export function scope(ids: string[] | null, docs: Doc[]) {
  if (ids === null) return {};
  const documentIds = ids.filter((id) =>
    docs.some((d) => d.id === id && d.status === "READY"),
  );
  if (!documentIds.length || documentIds.length > 64)
    throw new Error("Select between 1 and 64 ready documents.");
  return { documentIds };
}
export async function library(signal: AbortSignal) {
  const documents: Doc[] = [];
  for (let page = 1; ; page++) {
    const data = await api<{ documents: Doc[]; total: number }>(
      "/documents?page=" + page + "&limit=100",
      { signal },
    );
    documents.push(...data.documents);
    if (data.documents.length < 100 || documents.length >= data.total)
      return documents;
  }
}
export async function history(id: string, signal: AbortSignal) {
  const messages: Message[] = [];
  let conversation: Conversation;
  for (let page = 1; ; page++) {
    const data = await api<{ conversation: Conversation; messages: Message[] }>(
      "/conversations/" +
        encodeURIComponent(id) +
        (page === 1 ? "" : "/messages") +
        "?limit=100&page=" +
        page,
      { signal },
    );
    conversation = data.conversation;
    messages.push(...data.messages);
    if (data.messages.length < 100)
      return {
        conversation,
        messages: [...new Map(messages.map((m) => [m.id, m])).values()],
      };
  }
}
