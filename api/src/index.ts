import "dotenv/config";
import express from "express";

const app = express();
const port = Number.parseInt(process.env.API_PORT ?? "4000", 10);

app.disable("x-powered-by");
app.get("/health", (_request, response) => {
  response.json({ status: "ok" });
});

const server = app.listen(port, () => {
  console.log(`ViralLens API listening on port ${port}`);
});

server.on("error", (error) => {
  console.error("API server failed to start:", error);
  process.exitCode = 1;
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close((error) => {
      if (error) {
        console.error("Error while shutting down API:", error);
        process.exitCode = 1;
      }
    });
  });
}
