import { z } from "zod";
import { addDays, guatemalaDate, isRealDay } from "../lib/date.js";
import { recipientKey, resolveRecipient } from "../lib/phone.js";
import { slotKey } from "../state/slot.js";
import type { RunContext } from "./context.js";
import { sendGuarded, templateStatus } from "./sender.js";
import { PLAYER_TEMPLATES, TEMPLATES, TEMPLATE_LANGUAGE, type TemplateName } from "./templates.js";
import { addressing, defineTool, refuseAddress, type Addressed } from "./tool-types.js";
import { freeTextRefusal } from "./window.js";

const PLAYER_DEDUPE_HOURS = 48;
const MAX_DAYS_AHEAD = 14;
const PROPOSAL = "cupido_propuesta_partido";

export const sendWhatsappText = defineTool({
  name: "send_whatsapp_text",
  description:
    "Sends a free-text WhatsApp message. Only possible to the person who is writing now or who wrote in the last 24 hours; anyone else must get an approved template (send_whatsapp_template). Returns the delivery status.",
  schema: z.object({ ...addressing, text: z.string().min(1).max(1500) }),
  run: async (ctx, input: Addressed & { text: string }) => {
    const resolved = resolveRecipient(input);
    if (!resolved.ok) return refuseAddress(resolved.reason);
    const closed = await freeTextRefusal(ctx, resolved.recipient);
    if (closed) return { status: "refused", reason: closed };
    return sendGuarded(ctx, resolved.recipient, {
      mayBeFarewell: true,
      action: () => ctx.services.kapso.sendText(resolved.recipient, input.text),
    });
  },
});

export async function notApprovedReason(ctx: RunContext, name: TemplateName): Promise<string | undefined> {
  const status = await templateStatus(ctx, name);
  return status === "APPROVED" ? undefined : `la plantilla ${name} no esta APPROVED (estado: ${status ?? "desconocido"})`;
}

type TemplateInput = Addressed & {
  template: (typeof PLAYER_TEMPLATES)[number];
  params: Record<string, string>;
  match_date?: string | undefined;
};

/** Proposals open a match that the court management can later be told about, so only the team starts them. */
function proposalRefusal(ctx: RunContext, matchDate: string | undefined): string | undefined {
  if (ctx.kind === "inbound") return "las propuestas de partido no se envian desde una conversacion con un jugador";
  const today = guatemalaDate();
  const inRange = matchDate && isRealDay(matchDate) && matchDate >= today && matchDate <= addDays(today, MAX_DAYS_AHEAD);
  return inRange ? undefined : `match_date debe ser una fecha YYYY-MM-DD entre hoy (${today}) y ${MAX_DAYS_AHEAD} dias despues`;
}

export const sendWhatsappTemplate = defineTool({
  name: "send_whatsapp_template",
  description:
    "Sends an approved template to a player. Variables: cupido_propuesta_partido (nombre, dia, hora, sede, categoria, jugadores) plus match_date; cupido_partido_confirmado and cupido_partido_no_completado (nombre, dia, hora, sede). The same template for the same match is never sent twice to a player within 48 hours.",
  schema: z.object({
    template: z.enum(PLAYER_TEMPLATES),
    ...addressing,
    params: z.record(z.string(), z.string()),
    match_date: z.string().optional().describe("Required for cupido_propuesta_partido: date of the match as YYYY-MM-DD"),
  }),
  run: async (ctx, input: TemplateInput) => {
    const resolved = resolveRecipient(input);
    if (!resolved.ok) return refuseAddress(resolved.reason);
    const parsed = TEMPLATES[input.template].safeParse(input.params);
    if (!parsed.success) {
      return { status: "refused", reason: `faltan variables: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}` };
    }
    const isProposal = input.template === PROPOSAL;
    const matchDate = isProposal ? input.match_date : undefined;
    const reason =
      (isProposal ? proposalRefusal(ctx, matchDate) : undefined) ?? (await notApprovedReason(ctx, input.template));
    if (reason) return { status: "refused", reason };
    const params = parsed.data as Record<string, string>;
    const key = recipientKey(resolved.recipient);
    const slot = { dia: params.dia!, hora: params.hora!, sede: params.sede! };
    return sendGuarded(ctx, resolved.recipient, {
      dedupe: { key: [key, input.template, matchDate ?? "", slotKey(slot)].join("|"), hours: PLAYER_DEDUPE_HOURS },
      track: matchDate
        ? () => ctx.services.store.addProposal(key, { ...slot, matchDate, categoria: params.categoria!, nombre: params.nombre! })
        : undefined,
      action: () => ctx.services.kapso.sendTemplate(resolved.recipient, { name: input.template, language: TEMPLATE_LANGUAGE, params }),
    });
  },
});
