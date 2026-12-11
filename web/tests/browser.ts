// Opt-in integration run. Only accounts created during this run receive mutations.
import { chromium } from "playwright-core";
import { fork } from "node:child_process";
import { resolve } from "node:path";
import { once } from "node:events";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { config } from "dotenv";
config({ path: resolve("../.env"), quiet: true });
import { pdfFixture } from "../../api/tests/pdf-fixture";
import { corpus } from "../../api/tests/retrieval-fixtures";
const base = process.env.WEB_E2E_URL || "http://localhost:3000",
  apiURL = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:4000";
async function main() {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  const ctx = await browser.newContext({
      viewport: { width: 1450, height: 900 },
    }),
    p = await ctx.newPage();
  p.setDefaultTimeout(30000);
  if (process.env.WEB_TEST_API_ORIGIN) {
    const testOrigin = process.env.WEB_TEST_API_ORIGIN;
    await ctx.route("**/api/**", (route) => {
      const u = new URL(route.request().url());
      return route.continue({ url: testOrigin + u.pathname + u.search });
    });
  }
  const accounts = [
      randomUUID() + "@example.test",
      randomUUID() + "@example.test",
    ],
    password = randomUUID() + "Aa",
    file = "phase7-" + randomUUID().slice(0, 8) + ".pdf";
  let signupIndex = 0;
  const states = new Set<string>();
  let chatRequests = 0;
  p.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/messages")) chatRequests++;
  });
  p.on("response", async (r) => {
    try {
      if (
        r.url().includes("/api/documents") &&
        r.headers()["content-type"]?.includes("json")
      ) {
        const data = (await r.json()).data;
        for (const doc of data?.documents || [data?.document])
          if (doc?.status) states.add(doc.status);
      }
    } catch {}
  });
  const signUp = async () => {
    await p.goto(base + "/signup");
    await p.getByLabel("Full name").fill("Browser fixture");
    await p.getByLabel("Email address").fill(accounts[signupIndex++]);
    await p.locator("input[name=password]").fill(password);
    await p
      .getByRole("button", { name: "Create account", exact: true })
      .click();
    await p.getByLabel("Your question").waitFor();
  };
  const logout = async () => {
    await p.getByLabel("Log out").click();
    await p.waitForURL("**/login");
  };
  const pdf = (pages: string[]) =>
    Buffer.from(
      pdfFixture(
        pages.map((page) =>
          page
            .split("\n")
            .map((row, i) =>
              row
                .split(" | ")
                .map(
                  (val, j) =>
                    "BT /F1 12 Tf 1 0 0 1 " +
                    (40 + j * 250) +
                    " " +
                    (740 - i * 18) +
                    " Tm (" +
                    val +
                    ") Tj ET",
                )
                .join("\n"),
            )
            .join("\n"),
        ),
      ),
    );
  const upload = (data: Buffer, name = file) =>
    p
      .getByLabel("Choose PDF")
      .setInputFiles({ name, mimeType: "application/pdf", buffer: data });
  const ask = async (q: string) => {
    await p.getByLabel("Your question").fill(q);
    await p.getByLabel("Send question").click();
  };
  const waitAnswer = async (n: number) => {
    await p.waitForFunction(
      (n) =>
        !document.querySelector('[aria-label="Stop generation"]') &&
        (document.querySelectorAll(".answer").length === n ||
          document.querySelector(".notice")?.textContent?.includes("failed")),
      n,
      { timeout: 180000 },
    );
    assert.equal(
      await p.locator(".answer").count(),
      n,
      "Expected a persisted assistant response.",
    );
  };
  async function deleteDoc(name: string) {
    await p.getByLabel("Actions for " + name).click();
    await p
      .getByRole("button", { name: "Delete document", exact: true })
      .click();
    await p.getByRole("button", { name: "Permanently delete" }).click();
    await p.getByLabel("Actions for " + name).waitFor({ state: "detached" });
  }
  const login = async (email: string) => {
    await p.getByLabel("Email address").fill(email);
    await p.locator("input[name=password]").fill(password);
    await p.getByRole("button", { name: "Sign in", exact: true }).click();
    await p.getByLabel("Your question").waitFor();
  };
  try {
    await signUp();
    await logout();
    await login(accounts[0]);
    await p.getByText("No conversations yet").waitFor();
    console.log("PASS signup, logout, login, empty workspace");
    const bytes = pdf(corpus.table);
    await upload(bytes);
    await p.locator(".state.READY").waitFor({ timeout: 180000 });
    await upload(bytes);
    await p.getByText(/Identical document already exists/).waitFor();
    console.log(
      "PASS live ingestion and duplicate detection",
      Array.from(states),
    );
    await p.getByRole("button", { name: "Selected", exact: true }).click();
    await p
      .getByLabel("Your question")
      .fill("What is the regional daily travel cap?");
    assert.equal(await p.getByLabel("Send question").isDisabled(), true);
    await p.getByLabel("Select " + file).check();
    await p.evaluate(() => {
      const original = window.fetch.bind(window);
      const observed: string[] = [];
      Object.assign(window, { observedStages: observed });
      window.fetch = async (...args) => {
        const r = await original(...args);
        if (r.headers.get("content-type")?.startsWith("text/event-stream")) {
          void r
            .clone()
            .text()
            .then((s) => {
              for (const m of s.matchAll(/"stage":"(\w+)"/g))
                observed.push(m[1]);
            })
            .catch(() => {});
        }
        return r;
      };
    });
    await p.locator("form.composer").evaluate((form) => {
      (form as HTMLFormElement).requestSubmit();
      (form as HTMLFormElement).requestSubmit();
    });
    await waitAnswer(1);
    assert.equal(chatRequests, 1);
    await p.waitForFunction(
      () => Reflect.get(window, "observedStages").length >= 4,
    );
    assert.deepEqual(
      await p.evaluate(() => Reflect.get(window, "observedStages")),
      ["retrieving", "generating", "validating", "persisting"],
    );
    console.log("PASS duplicate submit and four actual SSE stages");
    const old = p.url();
    assert.match(await p.locator(".prose").innerText(), /74\.25/);
    await p.locator(".reference").first().click();
    const frame = p.getByTitle("Private PDF preview");
    await frame.waitFor();
    const src = await frame.getAttribute("src");
    assert.match(src || "", /^blob:.*#page=2$/);
    assert.match(
      await p.evaluate(
        async (url) =>
          new TextDecoder().decode(
            (await (await fetch(url!)).arrayBuffer()).slice(0, 8),
          ),
        src,
      ),
      /^%PDF/,
    );
    await p.getByLabel("Close dialog").click();
    await ask("Which particle mediates the strong nuclear force?");
    await waitAnswer(2);
    await p.getByText("Insufficient evidence", { exact: true }).waitFor();
    await p.reload();
    await waitAnswer(2);
    console.log(
      "PASS supported and unsupported turns, authenticated PDF on page 2 and history reload",
    );
    await ask("What is the regional daily travel cap?");
    await p.getByLabel("Stop generation").click();
    await p
      .getByText(/interrupted|before disconnection/i)
      .first()
      .waitFor();
    await p.getByLabel("Stop generation").waitFor({ state: "detached" });
    console.log("PASS interrupted turn recovery");
    const offline = fork(resolve("tests/offline-api.mjs"), [], {
      silent: true,
      execArgv: [],
      env: {
        ...process.env,
        JWT_SECRET: randomUUID() + randomUUID(),
        OLLAMA_BASE_URL: "http://127.0.0.1:11435",
        FRONTEND_URL: new URL(base).origin,
      },
    });
    const route = apiURL + "/api/conversations/*/messages";
    try {
      const [port] = await Promise.race([
        once(offline, "message"),
        once(offline, "exit").then(() => {
          throw Error("Offline test API failed to start");
        }),
      ]);
      const host = "http://127.0.0.1:" + port;
      const login = await fetch(host + "/api/auth/login", {
        method: "POST",
        headers: {
          origin: new URL(base).origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: accounts[0], password }),
      });
      assert.equal(login.status, 200);
      const fixtureCookie = login.headers.get("set-cookie")!.split(";")[0];
      await p.route(route, async (route) => {
        if (route.request().method() !== "POST") {
          await route.fallback();
          return;
        }
        const result = await route.fetch({
          url: host + new URL(route.request().url()).pathname,
          headers: {
            ...route.request().headers(),
            origin: new URL(base).origin,
            cookie: fixtureCookie,
          },
        });
        await route.fulfill({ response: result });
      });
      await ask("What is the regional daily travel cap?");
      await p.getByText("Answer generation failed. Please retry.").waitFor();
      await p.getByLabel("Stop generation").waitFor({ state: "detached" });
      assert.ok(await p.getByLabel("Your question").inputValue());
      console.log("PASS actual Ollama connection failure through isolated API");
    } finally {
      await p.unroute(route);
      offline.kill();
    }
    await logout();
    await signUp();
    await p.goto(old);
    await p.waitForURL("**/workspace");
    await p.getByText("No conversations yet").waitFor();
    assert.equal(await p.getByLabel("Actions for " + file).count(), 0);
    await logout();
    await login(accounts[0]);
    await p.goto(old);
    await p.locator(".answer").first().waitFor();
    console.log("PASS cross-user isolation while source and chat still exist");
    await p.getByLabel("Actions for " + file).click();
    const chooser = p.waitForEvent("filechooser");
    await p.getByRole("button", { name: "Replace PDF" }).click();
    await (
      await chooser
    ).setFiles({
      name: file,
      mimeType: "application/pdf",
      buffer: pdf([
        corpus.table[0],
        corpus.table[1].replace("74.25 EUR", "82.50 EUR"),
      ]),
    });
    await p.getByRole("button", { name: "Confirm replacement" }).click();
    await p.waitForURL("**/workspace");
    await p.locator(".state.READY").waitFor({ timeout: 180000 });
    await p.goto(old);
    await p.waitForURL("**/workspace");
    console.log("PASS replacement removes original conversation");
    await p.getByRole("button", { name: "All documents", exact: true }).click();
    await ask("What is the regional daily travel cap?");
    await waitAnswer(1);
    assert.match(await p.locator(".prose").innerText(), /82\.50/);
    assert.doesNotMatch(await p.locator(".prose").innerText(), /74\.25/);
    await deleteDoc(file);
    await p.waitForURL("**/workspace");
    console.log("PASS consulted document deletion removes history");
    const bad = "invalid-" + file;
    await upload(Buffer.from("%PDF-invalid"), bad);
    await p.locator(".state.FAILED").waitFor({ timeout: 180000 });
    await p.getByLabel("Actions for " + bad).click();
    await p.getByRole("button", { name: "Retry ingestion" }).click();
    await p.getByText("Processing queued.").waitFor();
    await p.locator(".state.FAILED").waitFor({ timeout: 180000 });
    await deleteDoc(bad);
    console.log("PASS failed ingestion and retry");
    await logout();
    await login(accounts[1]);
    await p.goto(old);
    await p.waitForURL("**/workspace");
    await p.getByText("No conversations yet").waitFor();
    await p.setViewportSize({ width: 390, height: 800 });
    await p.getByLabel("Open document library").first().click();
    await p.getByRole("dialog").waitFor();
    await p.getByLabel("Close dialog").click();
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await ctx.clearCookies();
    await p.reload();
    await p.waitForURL("**/login");
    console.log("PASS second account, mobile drawer, expired session");
    await p.route(apiURL + "/api/**", (r) => r.abort());
    await p.goto(base + "/workspace");
    await p
      .getByText("Session verification unavailable.", { exact: false })
      .waitFor();
    console.log("PASS unreachable backend (browser network fault)");
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
