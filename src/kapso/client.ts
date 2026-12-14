import { z } from "zod";
import { normalizePhone, type Recipient } from "../lib/phone.js";
import { timeoutSignal } from "../lib/http.js";
import { bodyShape, messageBody, type ConversationMessage, type SendResult } from "./schemas.js";

const META_BASE = "https://api.kapso.ai/meta/whatsapp/v24.0";
const PLATFORM_BASE = "https://api.kapso.ai/platform/v1";

export type KapsoConfig = {
  apiKey: string;
  phoneNumberId: string;
  fetchFn?: typeof fetch;
};

export type TemplateParams = { name: string; language: string; params: Record<string, string> };

const sendResponseSchema = z.object({ messages: z.array(z.object({ id: z.string() })).min(1) }).passthrough();

const errorSchema = z
  .object({ error: z.object({ code: z.union([z.number(), z.string()]).optional(), message: z.string().optional() }).passthrough() })
  .passthrough();

const rawMessageSchema = z
  .object({
    id: z.string(),
    from: z.string().nullish(),
    from_user_id: z.string().nullish(),
    to: z.string().nullish(),
    to_user_id: z.string().nullish(),
    ...bodyShape,
    kapso: z
      .object({
        direction: z.string().optional(),
        status: z.string().optional(),
        content: z.string().optional(),
        created_at: z.string().optional(),
        phone_number: z.string().nullish(),
        contact_name: z.string().nullish(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const listSchema = z.object({ data: z.array(z.unknown()) }).passthrough();

function toConversationMessage(raw: z.infer<typeof rawMessageSchema>): ConversationMessage {
  const direction = raw.kapso?.direction === "inbound" ? "inbound" : "outbound";
  const [party, userId] = direction === "inbound" ? [raw.from, raw.from_user_id] : [raw.to, raw.to_user_id];
  const rawPhone = party || raw.kapso?.phone_number;
  const phone = rawPhone ? normalizePhone(rawPhone) : undefined;
  return {
    id: raw.id,
    direction,
    status: raw.kapso?.status,
    text: messageBody(raw) ?? "",
    at: raw.kapso?.created_at,
    phone: phone?.ok ? phone.digits : undefined,
    userId: userId ?? undefined,
    contactName: raw.kapso?.contact_name ?? undefined,
  };
}

/** Thin client over the Kapso WhatsApp (Meta-compatible) API. */
export class KapsoClient {
  private readonly fetchFn: typeof fetch;
  private wabaId: string | undefined;

  constructor(private readonly cfg: KapsoConfig) {
    this.fetchFn = cfg.fetchFn ?? fetch;
  }

  private headers(): Record<string, string> {
    return { "X-API-Key": this.cfg.apiKey, "Content-Type": "application/json", Accept: "application/json" };
  }

  private async getJson(url: string): Promise<unknown> {
    const res = await this.fetchFn(url, { headers: this.headers(), signal: timeoutSignal() });
    if (!res.ok) throw new Error(`Kapso GET respondio ${res.status}`);
    return res.json();
  }

  private addressing(recipient: Recipient): Record<string, string> {
    return recipient.kind === "phone" ? { to: recipient.digits } : { recipient: recipient.id };
  }

  private async post(body: Record<string, unknown>): Promise<SendResult> {
    const res = await this.fetchFn(`${META_BASE}/${this.cfg.phoneNumberId}/messages`, {
      method: "POST",
      headers: this.headers(),
      signal: timeoutSignal(),
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...body }),
    });
    const json: unknown = await res.json().catch(() => ({}));
    if (res.ok) {
      const parsed = sendResponseSchema.safeParse(json);
      if (parsed.success) return { ok: true, messageId: parsed.data.messages[0]!.id };
    }
    const err = errorSchema.safeParse(json);
    return {
      ok: false,
      code: String(err.success ? (err.data.error.code ?? res.status) : res.status),
      message: err.success ? (err.data.error.message ?? "error de Kapso") : "respuesta inesperada de Kapso",
    };
  }

  sendText(recipient: Recipient, text: string): Promise<SendResult> {
    return this.post({ ...this.addressing(recipient), type: "text", text: { body: text } });
  }

  sendTemplate(recipient: Recipient, template: TemplateParams): Promise<SendResult> {
    const parameters = Object.entries(template.params).map(([parameter_name, text]) => ({
      type: "text",
      parameter_name,
      text,
    }));
    return this.post({
      ...this.addressing(recipient),
      type: "template",
      template: {
        name: template.name,
        language: { code: template.language },
        components: [{ type: "body", parameters }],
      },
    });
  }

  /** Recent messages of a conversation, newest first as returned by Kapso. */
  async listMessages(opts: {
    conversationId?: string;
    direction?: ConversationMessage["direction"];
    limit: number;
  }): Promise<ConversationMessage[]> {
    const query = new URLSearchParams({ limit: String(opts.limit) });
    if (opts.conversationId) query.set("conversation_id", opts.conversationId);
    if (opts.direction) query.set("direction", opts.direction);
    const json = listSchema.parse(await this.getJson(`${META_BASE}/${this.cfg.phoneNumberId}/messages?${query}`));
    return json.data.flatMap((item) => {
      const raw = rawMessageSchema.safeParse(item);
      return raw.success ? [toConversationMessage(raw.data)] : [];
    });
  }

  async getMessageStatus(messageId: string): Promise<string> {
    const recent = await this.listMessages({ limit: 30 });
    return recent.find((m) => m.id === messageId)?.status ?? "unknown";
  }

  private async resolveWabaId(): Promise<string> {
    if (this.wabaId) return this.wabaId;
    const json = z
      .object({ data: z.object({ business_account_id: z.string() }).passthrough() })
      .parse(await this.getJson(`${PLATFORM_BASE}/whatsapp/phone_numbers/${this.cfg.phoneNumberId}`));
    this.wabaId = json.data.business_account_id;
    return this.wabaId;
  }

  /** Meta approval status of a template (APPROVED, PENDING, REJECTED) or undefined if it does not exist. */
  async getTemplateStatus(name: string): Promise<string | undefined> {
    const waba = await this.resolveWabaId();
    const json = listSchema.parse(
      await this.getJson(`${META_BASE}/${waba}/message_templates?name=${encodeURIComponent(name)}&fields=name,status`),
    );
    const match = json.data
      .map((item) => z.object({ name: z.string(), status: z.string() }).safeParse(item))
      .find((r) => r.success && r.data.name === name);
    return match?.success ? match.data.status : undefined;
  }
}
