import type Anthropic from "@anthropic-ai/sdk";
import type { InboundEvent } from "../kapso/schemas.js";
import { log } from "../lib/logger.js";
import type { Services } from "./context.js";
import { handleInbound, senderContact } from "./inbound.js";

/**
 * Answers messages after the webhook has been acknowledged. Kapso will not deliver them again,
 * so a failure is handed to the team, and a shutdown waits for the answers in progress.
 */
export function createInboundQueue(anthropic: Anthropic, services: Services) {
  const pending = new Set<Promise<void>>();

  const answer = async (event: InboundEvent): Promise<void> => {
    await new Promise((resolve) => setImmediate(resolve));
    try {
      await handleInbound(anthropic, services, event);
    } catch (error) {
      log.error("inbound_failed", { message: error instanceof Error ? error.message : "unknown" });
      await services.team.send("no se pudo responder un mensaje de WhatsApp", senderContact(event));
    }
  };

  return {
    add(event: InboundEvent): void {
      const task: Promise<void> = answer(event).finally(() => pending.delete(task));
      pending.add(task);
    },
    drain: async (): Promise<void> => {
      await Promise.allSettled([...pending]);
    },
  };
}
