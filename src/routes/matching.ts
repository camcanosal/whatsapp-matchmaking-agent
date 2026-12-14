import type Anthropic from "@anthropic-ai/sdk";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { Services } from "../agent/context.js";
import { InvalidRecipientsError, MatchingFailedError, runMatching } from "../agent/matching.js";
import { safeEqual } from "../webhook.js";

const matchingBodySchema = z.object({
  instruction: z.string().min(1).max(4000),
  explicit_recipients: z.array(z.string()).max(40).optional(),
});

function parseBody(body: unknown): unknown {
  if (typeof body !== "string") return body;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function replyWithError(reply: FastifyReply, error: unknown) {
  if (error instanceof InvalidRecipientsError) {
    return reply.code(400).send({ error: "invalid_recipients", invalid: error.invalid });
  }
  if (error instanceof MatchingFailedError) return reply.code(502).send({ error: "matching_failed", sent: error.sent });
  throw error;
}

/** `POST /internal/matching`: the team asks Cupido to build matches. */
export function registerMatchingRoute(app: FastifyInstance, anthropic: Anthropic, services: Services): void {
  app.post("/internal/matching", async (request, reply) => {
    const token = services.config.INTERNAL_API_TOKEN;
    if (!token || !safeEqual(request.headers.authorization ?? "", `Bearer ${token}`)) {
      return reply.code(401).send({ error: "unauthorized" });
    }
    const parsed = matchingBodySchema.safeParse(parseBody(request.body));
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body" });
    try {
      const result = await runMatching(anthropic, services, {
        instruction: parsed.data.instruction,
        ...(parsed.data.explicit_recipients ? { explicitRecipients: parsed.data.explicit_recipients } : {}),
      });
      const { text, outcome, sent, errors, toolCalls, usage } = result;
      return reply.send({ text, complete: outcome === "completed", outcome, sent, errors, tools: toolCalls, usage });
    } catch (error) {
      return replyWithError(reply, error);
    }
  });
}
