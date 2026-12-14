import type Anthropic from "@anthropic-ai/sdk";
import { guatemalaDate } from "../lib/date.js";
import { log } from "../lib/logger.js";
import { isBsuid, recipientKey, resolveRecipient } from "../lib/phone.js";
import { newRunContext, type Services } from "./context.js";
import { matchingSystemPrompt } from "./prompts.js";
import { runAgentTurn, type AgentResult } from "./run.js";

export type MatchingRequest = {
  /** What the team asks Cupido to do, in their own words. */
  instruction: string;
  /** Numbers or user ids the team explicitly allows Cupido to write to besides the sheet players. */
  explicitRecipients?: string[];
};

export type MatchingResult = AgentResult & { sent: number; errors: number };

export class InvalidRecipientsError extends Error {
  constructor(readonly invalid: string[]) {
    super("hay destinatarios que no son un telefono ni un user id validos");
  }
}

/** The run broke half way: `sent` says how many messages had already gone out. */
export class MatchingFailedError extends Error {
  constructor(
    readonly sent: number,
    cause: unknown,
  ) {
    super("la corrida de matching fallo", { cause });
  }
}

/** Nothing runs when one of the team's recipients is unreadable: dropping it silently would hide the mistake. */
function recipientKeys(raw: string[]): string[] {
  const invalid: string[] = [];
  const keys = raw.flatMap((entry) => {
    const value = entry.trim();
    const resolved = resolveRecipient(isBsuid(value) ? { user_id: value } : { phone: value });
    if (resolved.ok) return [recipientKey(resolved.recipient)];
    invalid.push(entry);
    return [];
  });
  if (invalid.length) throw new InvalidRecipientsError(invalid);
  return keys;
}

/** A matching run or a team conversation: Cupido reads the sheet, builds matches and may send proposals. */
export async function runMatching(anthropic: Anthropic, services: Services, request: MatchingRequest): Promise<MatchingResult> {
  const ctx = newRunContext("matching", services, { explicitRecipients: recipientKeys(request.explicitRecipients ?? []) });
  const result = await runAgentTurn(anthropic, {
    model: services.config.MODEL_MATCHING,
    system: matchingSystemPrompt(),
    userMessage: `Today in Guatemala is ${guatemalaDate()}.\n\n${request.instruction}`,
    ctx,
  }).catch((error: unknown) => {
    log.error("matching_failed", { sent: ctx.sent, errors: ctx.errors, message: error instanceof Error ? error.message : "unknown" });
    throw new MatchingFailedError(ctx.sent, error);
  });
  const { outcome, steps, toolCalls, usage } = result;
  log.info("matching_run", { outcome, steps, tools: toolCalls, sent: ctx.sent, errors: ctx.errors, ...usage });
  return { ...result, sent: ctx.sent, errors: ctx.errors };
}
