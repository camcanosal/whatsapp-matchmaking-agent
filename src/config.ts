import { z } from "zod";
import { isBsuid, normalizePhone } from "./lib/phone.js";

const serviceAccountSchema = z.object({
  client_email: z.string().email(),
  private_key: z.string().min(50),
});

const list = z
  .string()
  .default("")
  .transform((value) => value.split(",").map((item) => item.trim()).filter(Boolean));

/** Comma-separated phones or user ids, normalized like every recipient so they can be compared. */
const recipients = list.transform((items, ctx) =>
  items.map((item) => {
    if (isBsuid(item)) return item;
    const phone = normalizePhone(item);
    if (phone.ok) return phone.digits;
    ctx.addIssue({ code: "custom", message: "hay un destinatario que no es un telefono ni un user id" });
    return item;
  }),
);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  ANTHROPIC_API_KEY: z.string().min(10),
  MODEL_INBOUND: z.string().default("claude-haiku-5-5"),
  MODEL_MATCHING: z.string().default("claude-sonnet-5-5"),

  PBP_API_KEY: z.string().min(10),

  KAPSO_API_KEY: z.string().min(10),
  KAPSO_PHONE_NUMBER_ID: z.string().min(5),
  KAPSO_WEBHOOK_SECRET: z.string().min(16),

  GOOGLE_SERVICE_ACCOUNT_JSON: z
    .string()
    .transform((raw, ctx) => {
      try {
        return serviceAccountSchema.parse(JSON.parse(raw));
      } catch {
        ctx.addIssue({ code: "custom", message: "GOOGLE_SERVICE_ACCOUNT_JSON no es un JSON de cuenta de servicio valido" });
        return z.NEVER;
      }
    }),
  SIGNUP_SHEET_ID: z.string().min(10),
  SIGNUP_SHEET_TAB: z.string().default("Form Responses 1"),

  MGMT_PHONE: z.string().min(8),

  /** dry-run: nothing is sent. allowlist: only ALLOWED_RECIPIENTS. live: real sends. */
  SEND_MODE: z.enum(["dry-run", "allowlist", "live"]).default("dry-run"),
  ALLOWED_RECIPIENTS: recipients,
  /** Court administrators: phones or user ids whose WhatsApp messages can ask Cupido to build matches. */
  ADMIN_RECIPIENTS: recipients,
  /** Who gets the team alerts by WhatsApp: phones or user ids. Each alert is also posted to TEAM_WEBHOOK_URL when it is set. */
  TEAM_ALERT_RECIPIENTS: recipients,

  INTERNAL_API_TOKEN: z.string().min(16).optional(),

  /** Sent messages, opt-outs and proposed matches. In production it must live on a persistent volume. */
  STATE_FILE: z.string().min(1).default("data/state.json"),
  /** Where alert_team posts. Without it the alerts only reach the logs. */
  TEAM_WEBHOOK_URL: z.preprocess((value) => (value === "" ? undefined : value), z.url({ protocol: /^https?$/ }).optional()),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Configuracion invalida: ${issues}`);
  }
  return parsed.data;
}
