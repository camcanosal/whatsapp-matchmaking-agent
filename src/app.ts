import type Anthropic from "@anthropic-ai/sdk";
import Fastify, { type FastifyInstance } from "fastify";
import type { Services } from "./agent/context.js";
import { createInboundQueue } from "./agent/inbound-queue.js";
import { log } from "./lib/logger.js";
import { registerMatchingRoute } from "./routes/matching.js";
import { explainRejected, extractEvents, isAuthentic, SeenMessages } from "./webhook.js";

export type AppDeps = { services: Services; anthropic: Anthropic };

export function buildApp({ services, anthropic }: AppDeps): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 1_000_000 });
  const seen = new SeenMessages();
  const inbound = createInboundQueue(anthropic, services);
  app.addHook("onClose", () => inbound.drain());

  // Keep the raw body: the webhook signature is computed over it.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => done(null, body));

  app.get("/health", async () => ({ ok: true, sendMode: services.config.SEND_MODE }));

  app.post("/webhooks/kapso", async (request, reply) => {
    const raw = typeof request.body === "string" ? request.body : "";
    if (!isAuthentic(raw, request.headers, services.config.KAPSO_WEBHOOK_SECRET)) {
      return reply.code(401).send({ error: "unauthorized" });
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply.code(400).send({ error: "invalid_json" });
    }
    const valid = extractEvents(body);
    const events = valid.filter((event) => seen.firstTime(event.message.id));
    log.info("webhook_received", { valid: valid.length, accepted: events.length });
    if (valid.length === 0) log.warn("webhook_unparsed", explainRejected(body));
    // Kapso waits only a few seconds for a 200, so the answer is produced after replying.
    events.forEach((event) => inbound.add(event));
    return reply.code(200).send({ accepted: events.length });
  });

  registerMatchingRoute(app, anthropic, services);

  return app;
}
