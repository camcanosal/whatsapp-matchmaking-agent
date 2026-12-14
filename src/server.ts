import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { log } from "./lib/logger.js";
import { createServices } from "./services.js";

/** Longest a shutdown waits for the answers in progress. */
const DRAIN_LIMIT_MS = 25_000;

const config = loadConfig();
const app = buildApp(createServices(config));

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    log.info("server_stopping", { signal });
    setTimeout(() => process.exit(1), DRAIN_LIMIT_MS).unref();
    app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}

app
  .listen({ port: config.PORT, host: "0.0.0.0" })
  .then(() => log.info("server_started", { port: config.PORT, sendMode: config.SEND_MODE }))
  .catch((error: unknown) => {
    log.error("server_failed", { message: error instanceof Error ? error.message : "unknown" });
    process.exit(1);
  });
