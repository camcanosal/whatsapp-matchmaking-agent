import { z } from "zod";
import { normalizePhone, recipientKey, resolveRecipient } from "../lib/phone.js";
import { slotKey, type Slot } from "../state/slot.js";
import { RETENTION_DAYS } from "../state/store.js";
import type { RunContext } from "./context.js";
import { registerOptOut } from "./opt-out.js";
import { sendGuarded } from "./sender.js";
import { TEMPLATE_LANGUAGE } from "./templates.js";
import { notApprovedReason } from "./tools-send.js";
import { addressing, defineTool, refuseAddress, type Addressed } from "./tool-types.js";

/** One notice per match for as long as the match is remembered. */
const MGMT_DEDUPE_HOURS = RETENTION_DAYS * 24;

type Keys = { ok: true; keys: string[] } | { ok: false; reason: "ambiguous" | "invalid" | "missing" };

/** In a player conversation it is always the sender, whatever the model passes. */
function playerKeys(ctx: RunContext, input: Addressed): Keys {
  if (ctx.kind === "inbound") return { ok: true, keys: [...ctx.explicitRecipients] };
  const resolved = resolveRecipient(input);
  return resolved.ok ? { ok: true, keys: [recipientKey(resolved.recipient)] } : resolved;
}

export const notifyManagement = defineTool({
  name: "notify_management",
  description:
    "Tells the court management that a player confirmed a match so they block the court in Play by Point. Only works for an upcoming match proposed to that player; pass its dia, hora and sede (and, outside a player conversation, the player's phone or user_id). One notice per match; a second one is refused.",
  schema: z.object({ ...addressing, dia: z.string(), hora: z.string(), sede: z.string() }),
  run: async (ctx, input: Addressed & Slot) => {
    const player = playerKeys(ctx, input);
    if (!player.ok) return refuseAddress(player.reason);
    const proposed = ctx.services.store.upcomingMatches(player.keys);
    const found = proposed.find((p) => slotKey(p.match) === slotKey(input));
    if (!found) {
      return {
        status: "refused",
        reason: "no hay una propuesta enviada a este jugador para ese partido; si confirmo otro partido, avisa al equipo",
        proposals: proposed.map(({ match }) => ({ dia: match.dia, hora: match.hora, sede: match.sede })),
      };
    }
    const phone = normalizePhone(ctx.services.config.MGMT_PHONE);
    if (!phone.ok) return { status: "refused", reason: "el numero de gerencia configurado no es valido" };
    const reason = await notApprovedReason(ctx, "cupido_aviso_gerencia");
    if (reason) return { status: "refused", reason };
    const recipient = { kind: "phone" as const, digits: phone.digits };
    const { dia, hora, sede, categoria, id } = found.match;
    const params = { jugador: found.nombre, dia, hora, sede, categoria };
    return sendGuarded(ctx, recipient, {
      trustedRecipient: true,
      dedupe: { key: `gerencia|${id}`, hours: MGMT_DEDUPE_HOURS },
      action: () => ctx.services.kapso.sendTemplate(recipient, { name: "cupido_aviso_gerencia", language: TEMPLATE_LANGUAGE, params }),
    });
  },
});

export const registerOptOutTool = defineTool({
  name: "register_opt_out",
  description:
    "Records that a person asked to stop receiving messages (STOP, BAJA or any other wording). Nobody can message them afterwards and the team is alerted. In a player conversation it applies to the sender, who may still get one short confirmation; otherwise pass the phone or user_id.",
  schema: z.object({ ...addressing }),
  run: async (ctx, input: Addressed) => {
    const player = playerKeys(ctx, input);
    if (!player.ok) return refuseAddress(player.reason);
    await registerOptOut(ctx, player.keys);
    return { status: "registered" };
  },
});

export const alertTeam = defineTool({
  name: "alert_team",
  description:
    "Tells the team they must act (a confirmed match, an unanswered question, a failed reply, a player whose contact you could not find). The reason is short and specific: what the team has to do. In a player conversation the alert already carries that player's name and phone, so do not repeat them. When the alert is about someone else (for example a player in the sheet you could not reach), pass contact_name and, if you have it, contact_phone so the team can contact them. Never include user ids or message text. The status is not_delivered when the team could not be reached.",
  schema: z.object({
    reason: z.string().min(1).max(200),
    contact_name: z.string().max(100).optional(),
    contact_phone: z.string().max(40).optional(),
  }),
  run: async (ctx, input: { reason: string; contact_name?: string | undefined; contact_phone?: string | undefined }) => {
    const about = input.contact_name || input.contact_phone;
    const phone = input.contact_phone ? normalizePhone(input.contact_phone) : undefined;
    const contact = about ? { name: input.contact_name, phone: phone?.ok ? phone.digits : undefined } : ctx.sender;
    const delivery = await ctx.services.team.send(input.reason, contact);
    return { status: delivery === "delivered" ? "sent" : "not_delivered" };
  },
});
