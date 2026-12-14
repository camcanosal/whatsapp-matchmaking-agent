import { z } from "zod";
import { parseSignups } from "../sheets/signups.js";
import { newSignupSchema, signupRow, type NewSignup } from "../sheets/new-signup.js";
import type { RunContext } from "./context.js";
import { defineTool } from "./tool-types.js";

/** The sender's own phone, the only one a player conversation may register. */
const senderPhone = (ctx: RunContext): string | undefined => ctx.sender?.phone;

async function isRegistered(ctx: RunContext, phone: string): Promise<boolean> {
  const { config, sheets } = ctx.services;
  const signups = parseSignups(await sheets.readTab(config.SIGNUP_SHEET_ID, config.SIGNUP_SHEET_TAB));
  return signups.some((s) => s.contact.phone === phone);
}

export const signupStatus = defineTool({
  name: "signup_status",
  description:
    "Tells whether the person you are talking to is already in the signup sheet. Returns only registered true or false, never anyone's data. Use it after answering a match invitation from someone who may be new.",
  schema: z.object({}),
  run: async (ctx) => {
    const phone = senderPhone(ctx);
    if (!phone) return { registered: false, canRegister: false, reason: "WhatsApp no muestra el telefono de esta persona" };
    return { registered: await isRegistered(ctx, phone), canRegister: true };
  },
});

export const registerSignup = defineTool({
  name: "register_signup",
  description:
    "Adds the person you are talking to as a new row of the signup sheet. Call it only after they gave ALL the data: full name, days, time blocks, venues and category (email is optional). It always registers the sender's own WhatsApp number; it refuses if anything is missing or invalid, and if the person is already in the sheet.",
  schema: z.object({
    name: z.string(),
    days: z.array(z.string()),
    blocks: z.array(z.string()),
    venues: z.array(z.string()),
    category: z.string(),
    email: z.string().optional(),
  }),
  run: async (ctx, input: Record<string, unknown>) => {
    const phone = senderPhone(ctx);
    if (!phone) return { status: "refused", reason: "WhatsApp no muestra el telefono de esta persona; avisa al equipo" };
    if (ctx.services.store.isOptedOut(ctx.explicitRecipients)) return { status: "refused", reason: "esta persona pidio no recibir mas mensajes" };
    const parsed = newSignupSchema.safeParse({ ...input, email: input.email || undefined });
    if (!parsed.success) {
      return { status: "refused", reason: `faltan datos o son invalidos: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` };
    }
    if (await isRegistered(ctx, phone)) return { status: "already_registered" };
    const { config, sheets } = ctx.services;
    await sheets.appendRow(config.SIGNUP_SHEET_ID, config.SIGNUP_SHEET_TAB, signupRow(parsed.data as NewSignup, phone));
    return { status: "registered" };
  },
});
