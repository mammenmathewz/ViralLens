import "dotenv/config";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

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
