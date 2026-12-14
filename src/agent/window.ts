import type { ConversationMessage } from "../kapso/schemas.js";
import type { Recipient } from "../lib/phone.js";
import { recipientKey } from "../lib/phone.js";
import type { RunContext } from "./context.js";

/** WhatsApp lets a business send free text only this long after the person's last message. */
const WINDOW_MS = 24 * 60 * 60 * 1000;
const INBOUND_LOOKBACK = 100;

/** A conversation started by an inbound message always replies to the person who just wrote. */
const isReplyTo = (ctx: RunContext, key: string): boolean =>
  ctx.explicitRecipients.has(key) && (ctx.kind === "inbound" || ctx.conversationId !== undefined);

/** Whether the person wrote to the number less than 24 hours ago, so WhatsApp allows free text to them. */
export async function wroteWithinWindow(
  kapso: { listMessages(opts: { direction?: ConversationMessage["direction"]; limit: number }): Promise<ConversationMessage[]> },
  key: string,
  now = Date.now(),
): Promise<boolean> {
  const inbound = await kapso.listMessages({ direction: "inbound", limit: INBOUND_LOOKBACK }).catch(() => []);
  return inbound.some((m) => {
    const at = m.at ? Date.parse(m.at) : Number.NaN;
    return [m.phone, m.userId].includes(key) && now - at < WINDOW_MS;
  });
}

/**
 * Why free text cannot go to this person, or undefined when it can: they are the one writing right now,
 * or they wrote to the number in the last 24 hours. Otherwise only an approved template reaches them.
 */
export async function freeTextRefusal(ctx: RunContext, recipient: Recipient, now = Date.now()): Promise<string | undefined> {
  const key = recipientKey(recipient);
  if (isReplyTo(ctx, key)) return undefined;
  return (await wroteWithinWindow(ctx.services.kapso, key, now))
    ? undefined
    : "esta persona no ha escrito en las ultimas 24 horas, asi que WhatsApp no permite texto libre. Usa una plantilla aprobada (send_whatsapp_template; para invitar a un partido, cupido_propuesta_partido) o, si ninguna aplica, avisa al equipo con alert_team";
}
