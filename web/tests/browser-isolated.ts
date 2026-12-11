// Run a disposable API on an unused port alongside the running web application.
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtemp, rm, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import pg from "pg";
import { config } from "dotenv";
async function main() {
  const root = resolve("..");
  config({ path: join(root, ".env"), quiet: true });
  const base = new URL(
    process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:4000",
  );
  if (!["localhost", "127.0.0.1"].includes(base.hostname))
    throw Error("Isolated runs require a local API URL.");
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  if (!address || typeof address === "string")
    throw Error("Could not reserve a test port.");
  const port = address.port;
  await new Promise<void>((r) => probe.close(() => r()));
  const database = "virallens_web_test_" + randomUUID().replaceAll("-", "");
  const url = new URL(
    process.env.TEST_POSTGRES_ADMIN_URL || process.env.DATABASE_URL!,
  );
  url.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  try {
    await admin.query("CREATE DATABASE " + database);
    try {
      url.pathname = "/" + database;
      const migration = new pg.Client({ connectionString: url.href });
      await migration.connect();
      try {
        const path = join(root, "packages/database/prisma/migrations");
        for (const d of (await readdir(path, { withFileTypes: true }))
          .filter((d) => d.isDirectory())
          .sort((a, b) => a.name.localeCompare(b.name)))
          await migration.query(
            await readFile(join(path, d.name, "migration.sql"), "utf8"),
          );
      } finally {
        await migration.end();
      }
      const storage = await mkdtemp(join(tmpdir(), "virallens-browser-"));
      try {
        const env = {
          ...process.env,
          API_PORT: String(port),
          WEB_TEST_API_ORIGIN: "http://" + base.hostname + ":" + port,
          JWT_SECRET: randomBytes(48).toString("hex"),
          DATABASE_URL: url.href,
          STORAGE_LOCAL_PATH: join(storage, "documents"),
          STORAGE_TEMP_PATH: join(storage, "tmp"),
          FRONTEND_URL: new URL(
            process.env.WEB_E2E_URL || "http://localhost:3000",
          ).origin,
          INGESTION_WORKER_ENABLED: "true",
          INGESTION_POLL_INTERVAL_MS: "300",
        };
        const api = spawn(
          process.execPath,
          [join(root, "api/dist/server.js")],
          { env, stdio: "ignore", windowsHide: true },
        );
        const exited = once(api, "exit");
        try {
          const until = Date.now() + 30000;
          while (
            !(await fetch(env.WEB_TEST_API_ORIGIN + "/health")
              .then((r) => r.ok)
              .catch(() => false))
          ) {
            if (api.exitCode !== null || Date.now() > until)
              throw Error("Isolated API could not start.");
            await new Promise((r) => setTimeout(r, 200));
          }
          const run = spawn(
            process.execPath,
            ["--import", "tsx", "tests/browser.ts"],
            { env, stdio: "inherit", windowsHide: true },
          );
          const [code] = await once(run, "exit");
          if (code !== 0) throw Error("Browser journey failed.");
        } finally {
          api.kill();
          await exited;
        }
      } finally {
        await rm(storage, { force: true, recursive: true });
      }
    } finally {
      await admin.query("DROP DATABASE " + database + " WITH (FORCE)");
    }
  } finally {
    await admin.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
