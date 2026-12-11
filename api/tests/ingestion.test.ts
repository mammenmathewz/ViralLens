import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { randomBytes } from "node:crypto";
import { sample, pdfFixture } from "./pdf-fixture.js";
import { PdfExtractor } from "../src/infrastructure/pdf/pdfjs-extractor.js";
import { chunkDocument } from "../src/modules/ingestion/chunking.service.js";
Object.assign(process.env, {
  JWT_SECRET: randomBytes(40).toString("hex"),
  DATABASE_URL: "postgresql://test@localhost/unused",
  OLLAMA_REQUEST_TIMEOUT_MS: "60",
});
const { OllamaClient, vector } =
  await import("../src/infrastructure/ollama/ollama.client.js");
const signal = new AbortController().signal;
function extract(pdf: string, limit = 5) {
  return new PdfExtractor(limit).extract(
    Readable.from([Buffer.from(pdf)]),
    signal,
  );
}
test("PDF coordinates, Unicode, pages and empty-page warning", async () => {
  const doc = await extract(sample);
  assert.deepEqual(doc.emptyPages, [3]);
  assert.equal(doc.pages.length, 3);
  assert.match(doc.pages[0][0].lines[0], /Café policy/);
  assert.deepEqual(doc.pages[0].find((b) => b.type === "TABLE")?.lines, [
    "Employee | Leave",
    "Permanent | 24.50 days",
  ]);
  assert.equal(doc.pages[1][0].lines[0], "Second page.");
});
test("invalid, scanned and oversized-page-count PDF", async () => {
  await assert.rejects(extract("%PDF-1.7 broken"), /PDF_INVALID/);
  await assert.rejects(
    extract(
      pdfFixture([
        "q 1 0 0 1 20 20 cm BI /W 1 /H 1 /BPC 8 /CS /DeviceGray /F /ASCIIHexDecode ID FF> EI Q",
      ]),
    ),
    /PDF_NO_TEXT/,
  );
  await assert.rejects(extract(sample, 1), /PDF_PAGE_LIMIT/);
});
test("chunk budgets, boundaries, provenance, deterministic indexes and repeated headers", () => {
  const doc = {
    pages: [
      [
        {
          type: "TEXT" as const,
          lines: ["First sentence.", "Second sentence."],
        },
      ],
      [
        {
          type: "TABLE" as const,
          lines: [
            "Name | Amount",
            ...Array.from({ length: 12 }, (_, i) => "Row" + i + " | 12.50 USD"),
          ],
        },
      ],
    ],
    emptyPages: [],
  };
  const chunks = chunkDocument(doc, 40, 8);
  assert.deepEqual(chunks, chunkDocument(doc, 40, 8));
  assert.ok(chunks.length > 2);
  assert.equal(chunks[0].content, "First sentence.\nSecond sentence.");
  chunks.forEach((c, i) => {
    assert.equal(c.chunkIndex, i);
    assert.ok(c.tokenCount <= 40 && c.tokenCount > 0);
    if (i) {
      assert.equal(c.pageStart, 2);
      assert.match(c.content, /^Name \| Amount\nRow\d+ \| 12\.50 USD/);
    }
  });
  assert.throws(
    () => chunkDocument({ pages: [[]], emptyPages: [1] }, 30, 5),
    /PDF_NO_TEXT/,
  );
});
test("embedding contract, malformed vectors, timeout and cancellation", async () => {
  const v = Array(1024).fill(0.5);
  const client = new OllamaClient(async (_url, init) => {
    assert.equal(JSON.parse(String(init?.body)).truncate, false);
    return Response.json({ embeddings: [v, v] });
  });
  assert.deepEqual(await client.embed(["a", "b"], signal), [v, v]);
  for (const data of [
    {},
    { embeddings: [] },
    { embeddings: [[1]] },
    { embeddings: [Array(1024).fill(0)] },
  ])
    await assert.rejects(
      new OllamaClient(async () => Response.json(data)).embed(["a"], signal),
      /EMBEDDING_INVALID/,
    );
  assert.throws(() => vector([...v.slice(1), Infinity]), /INVALID_VECTOR/);
  const waiting = new OllamaClient(
    async (_url, init) =>
      new Promise((_resolve, reject) => {
        const timer = setTimeout(() => reject(Error()), 1000);
        const stop = () => {
          clearTimeout(timer);
          reject(Error());
        };
        if (init?.signal?.aborted) stop();
        else init?.signal?.addEventListener("abort", stop, { once: true });
      }),
  );
  await assert.rejects(waiting.embed(["a"], signal), /EMBEDDING_UNAVAILABLE/);
  await assert.rejects(waiting.embed(["a"], AbortSignal.abort()));
});

 test("adjacent text blocks preserve heading and wrapped content", () => {
  const chunks = chunkDocument({ pages: [[
    { type: "TEXT", lines: ["TECHNICAL SKILLS"] },
    { type: "TEXT", lines: ["Security: Zero", "Trust"] },
    { type: "TEXT", lines: ["Backend: TypeScript"] },
  ]], emptyPages: [] }, 500, 75);
  assert.equal(chunks.length, 1);
  assert.match(chunks[0].content, /TECHNICAL SKILLS[\s\S]*Zero\s+Trust[\s\S]*TypeScript/);
});

test("overlap does not begin in the middle of a heading", () => {
  const heading = "TECHNICAL SKILLS";
  const chunks = chunkDocument({ pages: [[{ type: "TEXT", lines: [
    heading, "Backend development with TypeScript and PostgreSQL.",
    "Cloud infrastructure with Docker and AWS.",
    "Observability with metrics and traces.",
  ] }]], emptyPages: [] }, 30, 8);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(c => !c.content.startsWith("SKILLS")));
});
