import { z } from "zod";

/** The parts of a message that can hold what the person said, including tapped buttons. */
export const bodyShape = {
  text: z.object({ body: z.string().optional() }).passthrough().optional(),
  /** Quick reply of a template. */
  button: z.object({ text: z.string().optional() }).passthrough().optional(),
  interactive: z
    .object({ button_reply: z.object({ title: z.string().optional() }).passthrough().optional() })
    .passthrough()
    .optional(),
};

type MessageBody = z.infer<z.ZodObject<typeof bodyShape>> & { kapso?: { content?: string | undefined } | undefined };

/** What was said: the typed text, the tapped button or Kapso's text rendering. */
export const messageBody = (message: MessageBody): string | undefined =>
  message.text?.body ?? message.button?.text ?? message.interactive?.button_reply?.title ?? message.kapso?.content;

/** Shape of one inbound WhatsApp event as delivered by Kapso. Unknown fields are kept. */
export const inboundMessageSchema = z
  .object({
    id: z.string().optional(),
    // `from` is null when the sender is known only by a business-scoped user id (no phone number).
    from: z.string().nullish(),
    from_user_id: z.string().nullish(),
    type: z.string().optional(),
    ...bodyShape,
    kapso: z
      .object({
        direction: z.string().optional(),
        content: z.string().optional(),
        passive: z.boolean().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const inboundEventSchema = z
  .object({
    message: inboundMessageSchema,
    conversation: z
      .object({
        id: z.string().optional(),
        contact_name: z.string().nullish(),
        username: z.string().nullish(),
        phone_number: z.string().nullish(),
        business_scoped_user_id: z.string().nullish(),
      })
      .passthrough()
      .optional(),
    phone_number_id: z.string().optional(),
  })
  .passthrough();

export type InboundEvent = z.infer<typeof inboundEventSchema>;

/** One message of a conversation, normalized from the Kapso API. */
export type ConversationMessage = {
  id: string;
  direction: "inbound" | "outbound";
  status: string | undefined;
  text: string;
  at: string | undefined;
  /** The other party of the message: the sender when inbound, the recipient when outbound. */
  phone: string | undefined;
  userId: string | undefined;
  contactName: string | undefined;
};

export type SendResult =
  | { ok: true; messageId: string }
  | { ok: false; code: string; message: string };
