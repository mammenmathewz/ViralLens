import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import type { Users } from "../src/modules/auth/auth.repository.js";
import { AppError } from "../src/common/errors/app-error.js";

const origin = "http://localhost:3000";
const secret = randomBytes(48).toString("hex");
Object.assign(process.env, { NODE_ENV: "test", JWT_SECRET: secret, JWT_EXPIRES_IN: "1h", FRONTEND_URL: origin,
  DATABASE_URL: "postgresql://isolated@localhost:1/unused" });
const { createApp } = await import("../src/app.js");

test("authentication over HTTP with isolated user storage", async t => {
  const records = new Map<string, NonNullable<Awaited<ReturnType<Users["findByEmail"]>>>>();
  const users: Users = {
    async create({ passwordHash, ...input }) {
      if (records.has(input.email)) throw new AppError(409, "CONFLICT", "Email already registered");
      const user = { ...input, id: randomUUID(), createdAt: new Date() };
      records.set(user.email, { ...user, passwordHash });
      return user;
    },
    async findByEmail(email) { return records.get(email) ?? null; },
    async findById(id) {
      const record = [...records.values()].find(user => user.id === id);
      if (!record) return null;
      const { passwordHash, ...user } = record;
      return user;
    },
  };
  const server = createApp(users).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const input = { name: "  Example  ", email: "USER@example.com", password: "test-password" };
  const post = (path: string, body: unknown, from = origin) => fetch(base + "/api/auth/" + path, {
    method: "POST", headers: { "Content-Type": "application/json", origin: from }, body: JSON.stringify(body),
  });
  const me = (cookie = "") => fetch(base + "/api/auth/me", { headers: { cookie } });
  async function failure(response: Response, status: number, code: string) {
    assert.equal(response.status, status);
    const result = await response.json();
    assert.equal(result.success, false);
    assert.equal(result.error.code, code);
    assert.equal(typeof result.error.message, "string");
  }
  let cookie = "";
  await t.test("health", async () => assert.deepEqual(await (await fetch(base + "/health")).json(), { status: "ok" }));
  await t.test("signup normalizes fields, hashes password and sets cookie", async () => {
    const res = await post("signup", input);
    assert.equal(res.status, 201);
    const user = (await res.json()).data.user;
    assert.deepEqual(Object.keys(user).sort(), ["createdAt","email","id","name"]);
    assert.equal(user.email, "user@example.com");
    assert.equal(user.name, "Example");
    const hash = records.get(user.email)!.passwordHash;
    assert.equal(bcrypt.getRounds(hash), 12);
    assert.ok(await bcrypt.compare(input.password, hash));
    const header = res.headers.get("set-cookie")!;
    assert.match(header, /HttpOnly/i);
    assert.match(header, /SameSite=Lax/i);
    cookie = header.split(";")[0];
  });
  await t.test("duplicate signup", async () => failure(await post("signup", input), 409, "CONFLICT"));
  await t.test("invalid signup and multibyte password limit", async () => {
    for (const body of [{}, { ...input, password: "😀".repeat(19) }])
      await failure(await post("signup", body), 400, "VALIDATION_ERROR");
  });
  await t.test("login returns public fields and a working cookie", async () => {
    const res = await post("login", { email: input.email, password: input.password });
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys((await res.json()).data.user).sort(), ["createdAt","email","id","name"]);
    cookie = res.headers.get("set-cookie")!.split(";")[0];
    const current = await me(cookie);
    assert.equal(current.status, 200);
    assert.deepEqual(Object.keys((await current.json()).data.user).sort(), ["createdAt","email","id","name"]);
  });
  await t.test("unknown account and wrong password", async () => {
    for (const email of [input.email, "absent@example.com"])
      await failure(await post("login", { email, password: "incorrect" }), 401, "INVALID_CREDENTIALS");
  });
  await t.test("missing, tampered and expired tokens", async () => {
    const expired = jwt.sign({}, secret, { subject: randomUUID(), expiresIn: -60, issuer: "virallens-api", audience: "virallens-web" });
    for (const value of ["", cookie + "x", "virallens_session=" + expired])
      await failure(await me(value), 401, "UNAUTHORIZED");
  });
  await t.test("reject foreign and missing origins", async () => {
    await failure(await post("logout", {}, "https://other.example"), 403, "FORBIDDEN");
    await failure(await fetch(base + "/api/auth/logout", { method: "POST" }), 403, "FORBIDDEN");
  });
  await t.test("logout clears cookie idempotently", async () => {
    for (const value of [cookie, ""]) {
      const res = await fetch(base + "/api/auth/logout", { method: "POST", headers: { origin, cookie: value } });
      assert.equal(res.status, 200);
      assert.match(res.headers.get("set-cookie")!, /virallens_session=;.*Expires=Thu, 01 Jan 1970/);
    }
  });
  await t.test("deleted user loses access", async () => {
    records.clear();
    await failure(await me(cookie), 401, "UNAUTHORIZED");
  });
});
