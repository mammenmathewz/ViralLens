import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { prisma } from "@virallens/database";
import { frames, apiCall, origin } from "./chat-db.js";
export async function liveChat(
  t: TestContext,
  base: string,
  cookie: string,
  foreign: string,
  documentId: string,
) {
  const request = (method: string, path: string, body?: unknown) =>
    apiCall(base, cookie, method, path, body);
  const create = await request("POST", "", { title: "Live travel chat" });
  assert.equal(create.status, 201);
  const { id } = (await create.json()).data.conversation;
  const post = (question: string) =>
    request("POST", "/" + id + "/messages", {
      question,
      documentIds: [documentId],
    });
  const supported = await frames(
    await post("What is the regional daily travel cap?"),
  );
  assert.deepEqual(
    supported.filter((e) => e.event === "status").map((e) => e.data.stage),
    ["retrieving", "generating", "validating", "persisting"],
  );
  const answer = supported.find((e) => e.event === "answer")!.data;
  assert.equal(answer.answerStatus, "ANSWERED");
  assert.match(answer.content, /74\.25\s*EUR/i);
  assert.match(answer.content, /\[1\]/);
  const cite = supported.find((e) => e.event === "citations")!.data
    .citations[0];
  assert.equal(cite.documentId, documentId);
  assert.equal(cite.pageStart, 2);
  const no = await frames(
    await post("Which particle mediates the strong nuclear force?"),
  );
  assert.equal(
    no.find((e) => e.event === "answer")!.data.answerStatus,
    "INSUFFICIENT_EVIDENCE",
  );
  const history = (await (await request("GET", "/" + id + "/messages")).json())
    .data.messages;
  assert.equal(history.length, 4);
  assert.equal(history[1].id, answer.messageId);
  assert.equal(history[3].answerStatus, "INSUFFICIENT_EVIDENCE");
  assert.equal((await apiCall(base, foreign, "GET", "/" + id)).status, 404);
  assert.equal(
    (
      await fetch(base + "/api/documents/" + documentId, {
        method: "DELETE",
        headers: { origin, cookie },
      })
    ).status,
    204,
  );
  assert.equal((await request("GET", "/" + id)).status, 404);
  assert.equal(await prisma.messageSource.count({ where: { documentId } }), 0);
  assert.equal(
    await prisma.citation.count({ where: { messageId: answer.messageId } }),
    0,
  );
  t.diagnostic(
    "Verified four committed messages, the regional 74.25 EUR cap on page 2, abstention, and document-driven conversation cleanup.",
  );
}
