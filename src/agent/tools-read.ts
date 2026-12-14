import { z } from "zod";
import { withPbpContacts } from "../pbp/contacts.js";
import { lowOccupancySlots } from "../pbp/valleys.js";
import { parseSignups } from "../sheets/signups.js";
import { TEMPLATES, type TemplateName } from "./templates.js";
import { templateStatus } from "./sender.js";
import type { RunContext } from "./context.js";
import { defineTool } from "./tool-types.js";

const MAX_PLAYER_HISTORY = 20;
const MAX_HISTORY = 100;

export const readSignups = defineTool({
  name: "read_signups",
  description:
    "Reads the whole signup sheet right now and returns every player with name, days, time blocks, venues, category, the contact to use (phone already normalized; when the sheet has none it is looked up by name in Play by Point, and `contact.source` says where it came from) and whether they opted out of messages. Call it at the start of every matching run.",
  schema: z.object({}),
  run: async (ctx) => {
    const { config, sheets } = ctx.services;
    const signups = await withPbpContacts(ctx.services.pbp, parseSignups(await sheets.readTab(config.SIGNUP_SHEET_ID, config.SIGNUP_SHEET_TAB)));
    const checked = signups.map((signup) => {
      const { phone } = signup.contact;
      const optedOut = Boolean(phone && ctx.services.store.isOptedOut([phone]));
      if (phone && !optedOut) ctx.signupRecipients.add(phone);
      return { ...signup, optedOut };
    });
    return { count: checked.length, signups: checked };
  },
});

export const getValleySlots = defineTool({
  name: "get_valley_slots",
  description:
    "Internal use only, for choosing match times: the lowest-occupancy hour blocks per venue and weekday of the last 28 days. Never mention these numbers to anyone. Not available when answering a player.",
  schema: z.object({ venue: z.string().optional(), limit: z.number().int().min(1).max(60).default(30) }),
  run: async (ctx, input: { venue?: string | undefined; limit: number }) => {
    if (ctx.kind === "inbound") return { error: "No disponible en conversaciones con jugadores" };
    const slots = await lowOccupancySlots(ctx.services.pbp);
    const wanted = input.venue?.toLowerCase();
    const filtered = wanted ? slots.filter((s) => s.venue.toLowerCase().includes(wanted)) : slots;
    return { slots: filtered.slice(0, input.limit) };
  },
});

type HistoryInput = { conversation_id?: string | undefined; direction?: "inbound" | "outbound" | undefined; limit: number };

/**
 * A player conversation only ever reads the sender's own messages. The ownership filter holds
 * even if the conversation id is missing or the API ignores it.
 */
async function senderHistory(ctx: RunContext, limit: number) {
  const wanted = Math.min(limit, MAX_PLAYER_HISTORY);
  const messages = await ctx.services.kapso.listMessages(
    ctx.conversationId ? { conversationId: ctx.conversationId, limit: wanted } : { limit: MAX_HISTORY },
  );
  return messages
    .filter((m) => [m.phone, m.userId].some((key) => key && ctx.explicitRecipients.has(key)))
    .slice(0, wanted)
    .map((m) => ({ direction: m.direction, text: m.text.slice(0, 600), at: m.at, status: m.status }));
}

async function teamHistory(ctx: RunContext, input: HistoryInput) {
  const messages = await ctx.services.kapso.listMessages({
    limit: input.limit,
    ...(input.conversation_id ? { conversationId: input.conversation_id } : {}),
    ...(input.direction ? { direction: input.direction } : {}),
  });
  return messages.map((m) => ({
    direction: m.direction,
    phone: m.phone,
    user_id: m.userId,
    contact_name: m.contactName,
    text: m.text.slice(0, 600),
    at: m.at,
    status: m.status,
  }));
}

export const readConversation = defineTool({
  name: "read_conversation",
  description:
    "Reads the latest WhatsApp messages (newest first). In a player conversation it returns only that player's chat and ignores conversation_id and direction. Otherwise each message says who it is from or to (phone, user_id, contact_name); use direction inbound to read player replies.",
  schema: z.object({
    conversation_id: z.string().optional(),
    direction: z.enum(["inbound", "outbound"]).optional(),
    limit: z.number().int().min(1).max(MAX_HISTORY).default(10),
  }),
  run: async (ctx, input: HistoryInput) => ({
    messages: ctx.kind === "inbound" ? await senderHistory(ctx, input.limit) : await teamHistory(ctx, input),
  }),
});

const templateNames = Object.keys(TEMPLATES) as [TemplateName, ...TemplateName[]];

export const templateStatusTool = defineTool({
  name: "template_status",
  description: "Meta approval status of a WhatsApp template: APPROVED, PENDING, REJECTED, or unknown when it does not exist.",
  schema: z.object({ template: z.enum(templateNames) }),
  run: async (ctx, input: { template: TemplateName }) => ({
    template: input.template,
    status: (await templateStatus(ctx, input.template)) ?? "unknown",
  }),
});
