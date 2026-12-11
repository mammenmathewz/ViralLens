import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { prisma } from "@virallens/database";
import { createApp } from "../src/app.js";
import { ChatService } from "../src/modules/chat/chat.service.js";
import { AuthRepository } from "../src/modules/auth/auth.repository.js";
import {
  issueToken,
  cookieName,
} from "../src/common/middleware/authenticate.js";
import { env } from "../src/config/env.js";
import { DocumentRepository } from "../src/modules/documents/document.repository.js";
import type { AnswerService } from "../src/modules/answers/answer.service.js";
import type { AnswerResult } from "../src/modules/answers/answer.types.js";

export async function frames(response: Response) {
  assert.match(
    response.headers.get("content-type") ?? "",
    /^text\/event-stream/,
  );
  const text = await response.text();
  assert.ok(text.endsWith("\n\n"));
  return text
    .trimEnd()
    .split("\n\n")
    .filter((s) => !s.startsWith(":"))
    .map((frame) => {
      const match = /^event: (\w+)\ndata: ([^\n]+)$/.exec(frame);
      assert.ok(match);
      return { event: match[1], data: JSON.parse(match[2]) };
    });
}
export const origin = "http://localhost:3000";
export function apiCall(
  base: string,
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
) {
  return fetch(base + "/api/conversations" + path, {
    method,
    headers: { cookie, origin, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
}
export async function chatChecks(t: TestContext) {
  const docs = new DocumentRepository();
  const user = async () =>
    prisma.user.create({
      data: {
        id: randomUUID(),
        name: "Chat fixture",
        email: randomUUID() + "@example.test",
        passwordHash: "unused",
      },
    });
  const owner = await user(),
    other = await user(),
    cookie = cookieName + "=" + issueToken(owner.id),
    foreign = cookieName + "=" + issueToken(other.id);
  async function seed(userId = owner.id) {
    const documentId = randomUUID(),
      chunkId = randomUUID();
    await prisma.document.create({
      data: {
        id: documentId,
        userId,
        name: "Report",
        originalFilename: "report.pdf",
        storageKey: userId + "/" + documentId + ".pdf",
        sizeBytes: 1,
        mimeType: "application/pdf",
        checksum: documentId,
        status: "READY",
        embeddingModel: env.OLLAMA_EMBEDDING_MODEL,
      },
    });
    await prisma.$executeRaw`INSERT INTO document_chunks(id,"documentId","userId",content,"chunkIndex","pageStart","pageEnd","tokenCount",embedding)
      VALUES(${chunkId}::uuid,${documentId}::uuid,${userId}::uuid,'Report excerpt',0,2,2,14,${JSON.stringify(Array(1024).fill(1))}::vector)`;
    return { documentId, chunkId };
  }
  const a = await seed(),
    b = await seed(),
    f = await seed(other.id);
  let calls = 0;
  const questions: string[] = [];
  const draft = (sources = [a, b]): AnswerResult => ({
    status: "ANSWERED",
    answer: "Approved [S4].",
    sources,
    citations: [
      {
        ...a,
        label: "S4",
        documentName: "UNTRUSTED NAME",
        chunkIndex: 0,
        pageStart: 99,
        pageEnd: 99,
        type: "TEXT",
      },
    ],
  });
  let respond: AnswerService["generate"] = async (input, signal, progress) => {
    assert.deepEqual(
      Object.keys(input).sort(),
      input.documentIds
        ? ["documentIds", "question", "userId"]
        : ["question", "userId"],
    );
    questions.push(input.question);
    signal?.throwIfAborted();
    await progress?.("retrieving");
    return draft();
  };
  const chat = new ChatService({
    generate: (...args) => {
      calls++;
      return respond(...args);
    },
  });
  const server = createApp(new AuthRepository(), undefined, chat).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const request = (
    method: string,
    path: string,
    body?: unknown,
    identity = cookie,
  ) => apiCall(base, identity, method, path, body);
  async function create(title?: string) {
    const r = await request("POST", "", { title });
    assert.equal(r.status, 201);
    return (await r.json()).data.conversation;
  }
  const ask = (id: string, body: unknown = { question: "Approved?" }) =>
    request("POST", "/" + id + "/messages", body);
  const count = (id: string) =>
    prisma.message.count({ where: { conversationId: id } });
  try {
    const first = await create("Custom title"),
      id = first.id,
      path = "/" + id;
    await t.test(
      "conversation ownership, preflight and bounded history",
      async () => {
        assert.equal(
          (await request("POST", "", { userId: other.id })).status,
          400,
        );
        assert.equal((await request("GET", "?limit=101")).status, 400);
        assert.equal(
          (await request("GET", path, undefined, foreign)).status,
          404,
        );
        assert.equal(
          (await request("GET", path + "/messages", undefined, foreign)).status,
          404,
        );
        assert.equal(
          (await request("DELETE", path, undefined, foreign)).status,
          404,
        );
        assert.deepEqual(
          (await (await request("GET", "", undefined, foreign)).json()).data
            .conversations,
          [],
        );
        for (const [body, identity, status] of [
          [{ question: "q" }, "", 401],
          [{ question: "q" }, foreign, 404],
          [{ question: "q", documentIds: [f.documentId] }, cookie, 404],
          [{ question: "q", documentIds: [] }, cookie, 400],
          [{ question: "q", userId: other.id }, cookie, 400],
        ] as const) {
          const r = await request("POST", path + "/messages", body, identity);
          assert.equal(r.status, status);
          assert.match(r.headers.get("content-type")!, /json/);
        }
        const bad = await fetch(
          base + "/api/conversations" + path + "/messages",
          {
            method: "POST",
            headers: { cookie, origin: "https://other.example" },
          },
        );
        assert.equal(bad.status, 403);
        assert.equal(calls, 0);
      },
    );
    await t.test(
      "committed answer, uncited dependencies, chronological history and reconstructed citations",
      async () => {
        const events = await frames(await ask(id));
        assert.deepEqual(
          events.map((e) => e.event),
          ["status", "status", "answer", "citations", "done"],
        );
        assert.equal(events[2].data.content, "Approved [1].");
        const cite = events[3].data.citations[0];
        assert.equal(cite.documentName, "Report");
        assert.equal(cite.pageStart, 2);
        assert.equal(cite.excerpt, "Report excerpt");
        assert.equal(
          await prisma.messageSource.count({
            where: { messageId: events[2].data.messageId },
          }),
          2,
        );
        respond = async (input) => {
          questions.push(input.question);
          return {
            status: "INSUFFICIENT_EVIDENCE",
            answer: "Insufficient evidence.",
            citations: [],
            sources: [b],
          };
        };
        const next = await frames(await ask(id, { question: "New question" }));
        assert.deepEqual(next.at(-2)!.data.citations, []);
        assert.equal(
          await prisma.messageSource.count({
            where: { messageId: next.at(-1)!.data.messageId },
          }),
          1,
        );
        assert.deepEqual(questions, ["Approved?", "New question"]);
        const history = (await (await request("GET", path)).json()).data;
        assert.equal(history.conversation.title, "Custom title");
        assert.ok(history.conversation.updatedAt > first.updatedAt);
        assert.deepEqual(
          history.messages.map((m: { role: string }) => m.role),
          ["USER", "ASSISTANT", "USER", "ASSISTANT"],
        );
        assert.deepEqual(history.messages[1].citations, [cite]);
        assert.equal(history.messages[3].answerStatus, "INSUFFICIENT_EVIDENCE");
        assert.equal(
          (
            await (
              await request("GET", path + "/messages?page=2&limit=1")
            ).json()
          ).data.messages[0].id,
          history.messages[1].id,
        );
        await docs.markDeleting(owner.id, b.documentId);
        assert.equal((await request("GET", path + "/messages")).status, 404);
        assert.deepEqual(
          (await (await request("GET", "")).json()).data.conversations,
          [],
        );
        await docs.finish(owner.id, b.documentId);
        assert.equal(await count(id), 0);
        assert.equal(await prisma.conversation.count({ where: { id } }), 0);
      },
    );
    await t.test(
      "uncited deletion, replacement and conversation deletion discard in-flight drafts",
      async () => {
        for (const mode of ["delete", "replace", "conversation"]) {
          const target = await seed(),
            c = await create();
          assert.equal(c.title, "New conversation");
          respond = async () => {
            if (mode === "conversation")
              await chat.conversations.remove(owner.id, c.id);
            else if (mode === "delete")
              await prisma.document.delete({
                where: { id: target.documentId },
              });
            else {
              const newId = randomUUID();
              await docs.register(
                {
                  id: newId,
                  userId: owner.id,
                  name: "replacement",
                  originalFilename: "new.pdf",
                  mimeType: "application/pdf",
                  sizeBytes: 1,
                  storageKey: owner.id + "/" + newId + ".pdf",
                  checksum: newId,
                },
                false,
                target.documentId,
              );
            }
            return draft([a, target]);
          };
          const events = await frames(await ask(c.id));
          assert.equal(events.at(-1)!.event, "error");
          assert.ok(!events.some((e) => e.event === "answer"));
          assert.equal(await count(c.id), 0);
          assert.equal(
            events.at(-1)!.data.code,
            mode === "conversation" ? "NOT_FOUND" : "SCOPE_CHANGED",
          );
        }
      },
    );
    await t.test(
      "database write failure rolls back both messages and citations; FAILED drafts never persist",
      async () => {
        const c = await create();
        // Disposable DB only: force failure on the last dependent insert after both messages exist.
        await prisma.$executeRaw`CREATE FUNCTION chat_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END $$`;
        await prisma.$executeRaw`CREATE TRIGGER chat_test_fail BEFORE INSERT ON citations FOR EACH ROW EXECUTE FUNCTION chat_test_fail()`;
        try {
          respond = async () => draft([a]);
          const events = await frames(await ask(c.id));
          assert.equal(events.at(-1)!.data.code, "CHAT_FAILED");
          assert.equal(await count(c.id), 0);
        } finally {
          await prisma.$executeRaw`DROP TRIGGER chat_test_fail ON citations`;
          await prisma.$executeRaw`DROP FUNCTION chat_test_fail()`;
        }
        respond = async () => ({
          status: "FAILED",
          category: "TIMEOUT",
          answer: "never send this",
          sources: [a],
          citations: [],
        });
        const failed = await frames(await ask(c.id));
        assert.ok(!JSON.stringify(failed).includes("never send this"));
        assert.equal(await count(c.id), 0);
        respond = async () => draft([a]);
        const success = await frames(await ask(c.id));
        const mid = success.at(-1)!.data.messageId;
        assert.equal((await request("DELETE", "/" + c.id)).status, 204);
        assert.equal(await count(c.id), 0);
        assert.equal(
          await prisma.citation.count({ where: { messageId: mid } }),
          0,
        );
        assert.equal(
          await prisma.messageSource.count({ where: { messageId: mid } }),
          0,
        );
      },
    );
    await t.test(
      "final transaction rejects changes to uncited selection and out-of-scope citations",
      async () => {
        const c = await create(),
          selected = await seed();
        respond = async () => {
          await docs.markDeleting(owner.id, selected.documentId);
          return draft([a]);
        };
        const rejected = await frames(
          await ask(c.id, {
            question: "Approved?",
            documentIds: [a.documentId, selected.documentId],
          }),
        );
        assert.equal(rejected.at(-1)!.data.code, "SCOPE_CHANGED");
        respond = async () => draft([f]);
        const foreignDraft = await frames(await ask(c.id));
        assert.equal(foreignDraft.at(-1)!.data.code, "SCOPE_CHANGED");
        respond = async () => draft([]);
        const invented = await frames(await ask(c.id));
        assert.equal(invented.at(-1)!.data.code, "SCOPE_CHANGED");
        assert.equal(await count(c.id), 0);
      },
    );
    await t.test(
      "overlapping submissions keep committed question and answer pairs together",
      async () => {
        const c = await create();
        respond = async (input) => ({
          ...draft([a]),
          answer: input.question + " [S4]",
        });
        const post = async (question: string) =>
          frames(await ask(c.id, { question }));
        const first = post("First"),
          second = post("Second");
        for (const stream of await Promise.all([first, second]))
          assert.equal(stream.at(-1)!.event, "done");
        const messages = (await (await request("GET", "/" + c.id)).json()).data
          .messages;
        assert.equal(messages.length, 4);
        for (const index of [0, 2]) {
          assert.equal(messages[index].role, "USER");
          assert.equal(
            messages[index + 1].content,
            messages[index].content + " [1]",
          );
        }
      },
    );
    await t.test(
      "client disconnect cancels generation and releases per-instance capacity",
      async () => {
        const c = await create(),
          controllers: AbortController[] = [],
          waits: Promise<void>[] = [];
        respond = async (_input, signal) => {
          signal?.throwIfAborted();
          await once(signal!, "abort");
          throw Error("cancelled");
        };
        try {
          for (let i = 0; i < env.CHAT_MAX_CONCURRENT; i++) {
            const ac = new AbortController();
            controllers.push(ac);
            const r = await apiCall(
              base,
              cookie,
              "POST",
              "/" + c.id + "/messages",
              { question: "wait" },
              ac.signal,
            );
            waits.push(
              r.text().then(
                () => {},
                () => {},
              ),
            );
          }
          assert.equal((await ask(c.id)).status, 429);
        } finally {
          controllers.forEach((ac) => ac.abort());
          await Promise.all(waits);
        }
        respond = async () => draft([a]);
        const deadline = Date.now() + 3000;
        let r;
        do {
          r = await ask(c.id);
          if (r.status !== 429) break;
          await new Promise((resolve) => setTimeout(resolve, 10));
        } while (Date.now() < deadline);
        assert.equal(r.status, 200);
        assert.equal((await frames(r)).at(-1)!.event, "done");
        assert.equal(await count(c.id), 2);
      },
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.user.deleteMany({
      where: { id: { in: [owner.id, other.id] } },
    });
  }
}
