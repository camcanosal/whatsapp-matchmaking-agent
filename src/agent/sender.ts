import type { Recipient } from "../lib/phone.js";
import { recipientKey } from "../lib/phone.js";
import { log } from "../lib/logger.js";
import type { SendResult } from "../kapso/schemas.js";
import { MAX_ERRORS_PER_RUN, MAX_SENDS_PER_RUN, type RunContext } from "./context.js";

export type SendOutcome =
  | { status: "sent"; messageId: string; deliveryStatus: string }
  | { status: "failed"; code: string; message: string; deliveryStatus?: string }
  | { status: "dry_run" }
  | { status: "refused"; reason: string };

type SendOptions = {
  /** Skips the recipient and opt-out checks (used for the court management notice). */
  trustedRecipient?: boolean;
  /** A free-text reply may be the single confirmation to a sender who just opted out. */
  mayBeFarewell?: boolean;
  dedupe?: { key: string; hours: number };
  /** Records what this message creates and returns how to undo it if it does not go out. */
  track?: (() => () => void) | undefined;
  action: () => Promise<SendResult>;
};

const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

const blockedByOptOut = (ctx: RunContext, key: string, opts: SendOptions): boolean =>
  !opts.trustedRecipient && ctx.services.store.isOptedOut([key]);

function refusal(ctx: RunContext, recipient: Recipient, opts: SendOptions): string | undefined {
  const { config, store } = ctx.services;
  const key = recipientKey(recipient);
  if (ctx.sent >= MAX_SENDS_PER_RUN) return `limite de ${MAX_SENDS_PER_RUN} mensajes por ejecucion alcanzado`;
  if (ctx.errors > MAX_ERRORS_PER_RUN) return "demasiados errores en esta ejecucion; avisa al equipo";
  if (!opts.trustedRecipient && !ctx.explicitRecipients.has(key) && !ctx.signupRecipients.has(key)) {
    return "el destinatario no es un jugador de la hoja ni fue indicado por el equipo";
  }
  if (blockedByOptOut(ctx, key, opts) && !(opts.mayBeFarewell && ctx.farewellPending)) {
    return "esta persona pidio no recibir mas mensajes";
  }
  if (config.SEND_MODE === "allowlist" && !config.ALLOWED_RECIPIENTS.includes(key)) {
    return "modo de pruebas: el destinatario no esta en la lista permitida";
  }
  if (opts.dedupe && store.sentWithin(opts.dedupe.key, opts.dedupe.hours)) {
    return "ya se envio lo mismo recientemente";
  }
  return undefined;
}

/**
 * Reserves everything a message consumes and returns how to give it back. It must run right after
 * `refusal`, with no await in between, so two simultaneous runs cannot both send the same thing.
 */
function claim(ctx: RunContext, recipient: Recipient, opts: SendOptions): () => void {
  const { store } = ctx.services;
  const farewell = blockedByOptOut(ctx, recipientKey(recipient), opts);
  if (farewell) ctx.farewellPending = false;
  if (opts.dedupe) store.recordSend(opts.dedupe.key);
  const untrack = opts.track?.();
  return () => {
    if (farewell) ctx.farewellPending = true;
    if (opts.dedupe) store.forgetSend(opts.dedupe.key);
    untrack?.();
  };
}

async function unconfirmed(ctx: RunContext): Promise<SendOutcome> {
  ctx.errors += 1;
  log.warn("whatsapp_send_unconfirmed");
  await ctx.services.team.send("no se sabe si un mensaje de WhatsApp salió; revisar la conversación", ctx.sender);
  return { status: "failed", code: "unconfirmed", message: "No se sabe si el mensaje salio; no lo reintentes" };
}

/** Applies every guardrail of the sending rule, then sends and reads the delivery status back. */
export async function sendGuarded(ctx: RunContext, recipient: Recipient, opts: SendOptions): Promise<SendOutcome> {
  const reason = refusal(ctx, recipient, opts);
  if (reason) return { status: "refused", reason };
  if (ctx.services.config.SEND_MODE === "dry-run") return { status: "dry_run" };

  const giveBack = claim(ctx, recipient, opts);
  let result: SendResult;
  try {
    result = await opts.action();
  } catch {
    // The request may have reached WhatsApp, so what it claimed stays claimed: a duplicate is worse.
    return unconfirmed(ctx);
  }
  if (!result.ok) {
    giveBack();
    ctx.errors += 1;
    log.warn("whatsapp_send_failed", { code: result.code, reason: result.message.slice(0, 200) });
    return { status: "failed", code: result.code, message: result.message };
  }
  ctx.sent += 1;

  await sleep(ctx.services.statusDelayMs);
  const deliveryStatus = await ctx.services.kapso.getMessageStatus(result.messageId).catch(() => "unknown");
  if (deliveryStatus === "failed") {
    giveBack();
    ctx.errors += 1;
    return { status: "failed", code: "delivery_failed", message: "Kapso reporta el mensaje como fallido", deliveryStatus };
  }
  return { status: "sent", messageId: result.messageId, deliveryStatus };
}

/** Cached template approval check. */
export async function templateStatus(ctx: RunContext, name: string): Promise<string | undefined> {
  if (!ctx.templateStatus.has(name)) {
    ctx.templateStatus.set(name, await ctx.services.kapso.getTemplateStatus(name).catch(() => undefined));
  }
  return ctx.templateStatus.get(name);
}
