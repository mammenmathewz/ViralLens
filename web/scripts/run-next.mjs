import { config } from "dotenv";
import { fileURLToPath } from "node:url";
config({
  path: fileURLToPath(new URL("../../.env", import.meta.url)),
  quiet: true,
});
process.env.NEXT_PUBLIC_API_BASE_URL ??=
  "http://localhost:" + (process.env.API_PORT || 4000);
process.env.NEXT_PUBLIC_UPLOAD_LIMIT ??= process.env.MAX_UPLOAD_SIZE_MB || "25";
process.env.NEXT_PUBLIC_QUESTION_LIMIT ??=
  process.env.RETRIEVAL_MAX_QUERY_LENGTH || "2000";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

process.env.NODE_ENV = process.argv[2] === "dev" ? "development" : "production";
process.env.PORT ??= process.env.WEB_PORT ?? "3000";
const nextCli = createRequire(import.meta.url).resolve("next/dist/bin/next");
const child = spawn(process.execPath, [nextCli, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: process.env,
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("error", (error) => {
  console.error("Failed to start Next.js:", error);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
