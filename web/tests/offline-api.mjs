// Isolate an actual provider failure from the user's running Ollama and worker.
import { createApp } from "../../api/dist/app.js";
import { AuthRepository } from "../../api/dist/modules/auth/auth.repository.js";
const server = createApp(new AuthRepository()).listen(0, "127.0.0.1", () =>
  process.send?.(server.address().port),
);
process.on("disconnect", () => server.closeAllConnections() || server.close());
