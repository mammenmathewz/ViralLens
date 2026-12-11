import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient } from "@tanstack/react-query";
import { replaceSession } from "../components/session";
import { Answer } from "../components/answer";
import { ApiError, api, scope, type Citation, type Doc } from "../lib/api";
import { readChat } from "../lib/stream";
const cid = "conversation";
const bytes = new TextEncoder();
const wire =
  ': heartbeat\r\n\r\nevent: extension\ndata: ignore\n\nevent: answer\r\ndata: {"messageId":"m","content":"café",\r\ndata: "answerStatus":"ANSWERED"}\r\n\r\nevent: citations\ndata: {"citations":[]}\n\nevent: done\ndata: {"conversationId":"conversation","messageId":"m"}\n\n';
function response(parts: Uint8Array[]) {
  return new Response(
    new ReadableStream({
      start(c) {
        parts.forEach((p) => c.enqueue(p));
        c.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}
for (const mode of ["single", "split"])
  test("SSE decoding " + mode, async () => {
    const b = bytes.encode(wire),
      seen: string[] = [];
    await readChat(
      response(
        mode === "single" ? [b] : Array.from(b, (n) => Uint8Array.of(n)),
      ),
      cid,
      new AbortController().signal,
      (e) => {
        seen.push(e.event);
        if (e.event === "answer") assert.equal(e.data.content, "café");
      },
    );
    assert.deepEqual(seen, ["answer", "citations", "done"]);
  });
test("invalid JSON and interrupted responses reject", async () => {
  for (const t of ["event: status\ndata: oops\n\n", wire.slice(0, -4)])
    await assert.rejects(
      readChat(
        response([bytes.encode(t)]),
        cid,
        new AbortController().signal,
        () => {},
      ),
      { code: "INTERRUPTED" },
    );
});
test("cancel releases a blocked reader", async () => {
  const ac = new AbortController();
  let cancelled = false;
  const r = new Response(
    new ReadableStream({
      cancel() {
        cancelled = true;
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
  const p = readChat(r, cid, ac.signal, () => {});
  ac.abort();
  await assert.rejects(p);
  assert.ok(cancelled);
});
test("document scope never widens an empty selection", () => {
  const docs = [
    { id: "a", status: "READY" },
    { id: "b", status: "FAILED" },
  ] as Doc[];
  assert.deepEqual(scope(null, docs), {});
  assert.deepEqual(scope(["a", "b"], docs), { documentIds: ["a"] });
  assert.throws(() => scope([], docs));
  assert.throws(() => scope(["b"], docs));
});
test("session changes clear private cached data", () => {
  const c = new QueryClient();
  c.setQueryData(["a", "history"], ["private"]);
  replaceSession(c, { id: "b", name: "test", email: "b@test.invalid" });
  assert.equal(c.getQueryData(["a", "history"]), undefined);
  replaceSession(c, null);
  assert.equal(c.getQueryData(["session"]), null);
});
test("application errors preserve safe conflict details and request credentials", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      assert.equal(init.credentials, "include");
      return Response.json(
        {
          error: {
            code: "DOCUMENT_NAME_CONFLICT",
            message: "Filename already exists",
            details: { documents: [{ id: "x", name: "Report" }] },
          },
        },
        { status: 409 },
      );
    },
  );
  await assert.rejects(
    api("/documents"),
    (e) => e instanceof ApiError && e.details?.documents?.[0].id === "x",
  );
});
test("Markdown renders validated inline references and disables embedded resources", () => {
  const c: Citation = {
    documentId: "a",
    chunkId: "b",
    documentName: "PDF",
    pageStart: 2,
    pageEnd: 2,
    position: 1,
    excerpt: "proof",
  };
  const html = renderToStaticMarkup(
    <Answer
      open={() => {}}
      message={{
        id: "m",
        role: "ASSISTANT",
        answerStatus: "ANSWERED",
        citations: [c],
        content:
          "## Policy\n\n[1] [9] ![image](https://example.invalid/private) <img src=x>\n\n|Head|\n|---|\n|item|",
      }}
    />,
  );
  assert.match(html, /class="reference"/);
  assert.match(html, /\[9\]/);
  assert.match(html, /<table>/);
  assert.doesNotMatch(html, /<img|example.invalid/);
});
