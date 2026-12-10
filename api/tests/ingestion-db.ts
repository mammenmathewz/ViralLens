import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { LocalStorage } from "../src/infrastructure/storage/local-storage.provider.js";
import { sample } from "./pdf-fixture.js";

export async function ingestionChecks(
  t: TestContext,
  base: string,
  storage: LocalStorage,
) {
  const { prisma } = await import("@virallens/database");
  const { IngestionRepository } =
    await import("../src/modules/ingestion/ingestion.repository.js");
  const { IngestionService } =
    await import("../src/modules/ingestion/ingestion.service.js");
  const { IngestionWorker } =
    await import("../src/workers/ingestion.worker.js");
  const { IngestionError, LostClaim } =
    await import("../src/modules/ingestion/ingestion.types.js");
  const { OllamaClient } =
    await import("../src/infrastructure/ollama/ollama.client.js");
  const origin = "http://localhost:3000";
  async function signup(email: string) {
    const r = await fetch(base + "/api/auth/signup", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Synthetic fixture",
        email,
        password: "integration-fixture",
      }),
    });
    assert.equal(r.status, 201);
    return r.headers.get("set-cookie")!.split(";")[0];
  }
  const cookie = await signup("ingestion@example.test"),
    other = await signup("other@example.test");
  function request(
    method: string,
    path = "",
    body?: FormData,
    session = cookie,
  ) {
    return fetch(base + "/api/documents" + path, {
      method,
      body,
      headers: { origin, cookie: session },
    });
  }
  async function upload(content = sample, path = "") {
    const form = new FormData();
    form.append(
      "file",
      new Blob([content], { type: "application/pdf" }),
      "sample.pdf",
    );
    const r = await request(path ? "PUT" : "POST", path, form);
    assert.ok(r.ok);
    return (await r.json()).data.document.id as string;
  }
  const repo = new IngestionRepository();
  const good = {
    embed: async (input: string[]) => input.map(() => Array(1024).fill(0.125)),
  };
  const worker = (
    client: Pick<InstanceType<typeof OllamaClient>, "embed"> = good,
  ) =>
    new IngestionWorker(new IngestionService(repo, storage, undefined, client));
  async function claim() {
    const c = await repo.claim();
    assert.ok(c);
    return c;
  }
  async function expire(id: string) {
    await prisma.ingestionJob.update({
      where: { id },
      data: { leaseUntil: new Date(0) },
    });
  }
  async function status(id: string) {
    return (await (await request("GET", "/" + id)).json()).data.document;
  }
  async function verify(id: string) {
    const row = await status(id);
    assert.equal(row.status, "READY");
    assert.equal(row.pageCount, 3);
    assert.match(row.ingestionNotice, /text: 3/);
    const rows = await prisma.$queryRaw<
      {
        dims: number;
        distance: number;
        type: string;
        pageStart: number;
        content: string;
      }[]
    >`SELECT vector_dims(embedding) dims,embedding <=> embedding AS distance,type::text,"pageStart",content
        FROM document_chunks WHERE "documentId"=${id}::uuid ORDER BY "chunkIndex"`;
    assert.ok(
      rows.every((r) => r.dims === 1024 && Math.abs(r.distance) < 0.00001),
    );
    assert.ok(
      rows.some(
        (r) =>
          r.type === "TABLE" &&
          r.pageStart === 1 &&
          r.content.includes("Employee | Leave\nPermanent | 24.50 days"),
      ),
    );
    assert.ok(rows.some((r) => r.pageStart === 2));
    assert.equal(
      (
        await prisma.ingestionJob.findUniqueOrThrow({
          where: { documentId: id },
        })
      ).status,
      "COMPLETED",
    );
    assert.equal((await request("POST", "/" + id + "/retry")).status, 409);
    assert.equal((await request("DELETE", "/" + id)).status, 204);
    assert.equal(
      await prisma.documentChunk.count({ where: { documentId: id } }),
      0,
    );
    return {
      chunks: rows.length,
      pages: row.pageCount,
      model: row.embeddingModel,
    };
  }
  await t.test(
    "atomic claim, heartbeat, stale fencing, completion and pgvector cosine distance",
    async () => {
      const id = await upload();
      const claims = (await Promise.all([repo.claim(), repo.claim()])).filter(
        (c) => c !== null,
      );
      assert.equal(claims.length, 1);
      const c = claims[0];
      await repo.renew(c);
      assert.equal((await status(id)).status, "PROCESSING");
      await expire(c.id);
      const newer = await claim();
      await assert.rejects(repo.renew(c), LostClaim);
      await assert.rejects(
        repo.fail(c, new IngestionError("PDF_INVALID")),
        LostClaim,
      );
      const record = {
        content: "Synthetic",
        pageStart: 1,
        pageEnd: 1,
        type: "TEXT" as const,
        chunkIndex: 0,
        tokenCount: 9,
        metadata: { blockIndex: 0, uncertain: false },
        vector: Array(1024).fill(1),
      };
      await assert.rejects(repo.complete(c, [record], 1, []), LostClaim);
      // A duplicate index in the second batch must roll back the first 32 inserts.
      await assert.rejects(
        repo.complete(
          newer,
          Array.from({ length: 33 }, (_, i) => ({
            ...record,
            chunkIndex: i % 32,
          })),
          1,
          [],
        ),
      );
      assert.equal(
        await prisma.documentChunk.count({ where: { documentId: id } }),
        0,
      );
      assert.equal((await status(id)).status, "PROCESSING");
      await worker().run(newer);
      await verify(id);
    },
  );
  await t.test(
    "retry, exhaustion, expired final lease and owner-scoped manual retry",
    async () => {
      const id = await upload();
      const transient = worker({
        embed: async () => {
          throw new IngestionError("EMBEDDING_UNAVAILABLE", true);
        },
      });
      await transient.run(await claim());
      assert.equal((await status(id)).status, "PENDING");
      assert.equal(await repo.claim(), null);
      await prisma.ingestionJob.update({
        where: { documentId: id },
        data: { availableAt: new Date(0), attempts: 2 },
      });
      const last = await claim();
      await expire(last.id);
      assert.equal(await repo.claim(), null);
      assert.equal((await status(id)).status, "FAILED");
      assert.equal(
        (await request("POST", "/" + id + "/retry", undefined, other)).status,
        404,
      );
      assert.equal((await request("POST", "/" + id + "/retry")).status, 200);
      assert.equal((await claim()).attempts, 1);
      assert.equal((await request("DELETE", "/" + id)).status, 204);
      const bad = await upload("%PDF-invalid");
      await worker().run(await claim());
      assert.equal((await status(bad)).status, "FAILED");
      await request("DELETE", "/" + bad);
    },
  );
  await t.test(
    "deletion and replacement during embedding fence final writes",
    async () => {
      for (const replace of [false, true]) {
        const id = await upload();
        let replacement = "";
        await worker({
          embed: async (input) => {
            if (replace)
              replacement = await upload(
                sample + "\n%replacement",
                "/" + id + "/replace",
              );
            else assert.equal((await request("DELETE", "/" + id)).status, 204);
            return good.embed(input);
          },
        }).run(await claim());
        assert.equal(
          await prisma.documentChunk.count({ where: { documentId: id } }),
          0,
        );
        assert.equal(await prisma.document.count({ where: { id } }), 0);
        if (replace) {
          assert.equal((await status(replacement)).status, "PENDING");
          await request("DELETE", "/" + replacement);
        }
      }
    },
  );
  await t.test(
    "shutdown cancels embedding and leaves reclaimable lease",
    async () => {
      const id = await upload();
      const entered = Promise.withResolvers<void>();
      const w = worker({
        embed: async (_input, signal) => {
          entered.resolve();
          return new Promise((_r, reject) =>
            signal.addEventListener("abort", () => reject(Error()), {
              once: true,
            }),
          );
        },
      });
      w.start();
      await entered.promise;
      await w.stop();
      assert.equal((await status(id)).status, "PROCESSING");
      await request("DELETE", "/" + id);
    },
  );
  await t.test(
    "live local Ollama upload to READY and permanent cleanup",
    { skip: process.env.RUN_LIVE_OLLAMA !== "1" },
    async () => {
      const id = await upload();
      const w = worker(new OllamaClient());
      w.start();
      try {
        const deadline = Date.now() + 240000;
        while (Date.now() < deadline) {
          const row = await status(id);
          if (row.status === "READY") break;
          assert.notEqual(row.status, "FAILED", row.ingestionNotice);
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        const metrics = await verify(id);
        assert.ok(metrics.model);
        t.diagnostic("Live verified " + JSON.stringify(metrics));
      } finally {
        await w.stop();
      }
    },
  );
}
