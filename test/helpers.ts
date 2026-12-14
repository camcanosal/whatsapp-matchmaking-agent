import { vi } from "vitest";
import { newRunContext, type RunContext, type Services } from "../src/agent/context.js";
import type { Config } from "../src/config.js";
import type { SendResult } from "../src/kapso/schemas.js";
import { TeamNotifier } from "../src/notify/team.js";
import { memoryPersistence } from "../src/state/persistence.js";
import { StateStore } from "../src/state/store.js";

export const baseConfig = (overrides: Partial<Config> = {}): Config => ({
  NODE_ENV: "test",
  PORT: 3000,
  LOG_LEVEL: "error",
  ANTHROPIC_API_KEY: "test-anthropic-key",
  MODEL_INBOUND: "claude-haiku-5-5",
  MODEL_MATCHING: "claude-sonnet-5-5",
  PBP_API_KEY: "test-pbp-key-123",
  KAPSO_API_KEY: "test-kapso-key-123",
  KAPSO_PHONE_NUMBER_ID: "123456",
  KAPSO_WEBHOOK_SECRET: "a-long-shared-secret-value",
  GOOGLE_SERVICE_ACCOUNT_JSON: { client_email: "bot@example.iam.gserviceaccount.com", private_key: "x".repeat(60) },
  SIGNUP_SHEET_ID: "sheet-id-123456",
  SIGNUP_SHEET_TAB: "Form Responses 1",
  MGMT_PHONE: "4000 0000",
  SEND_MODE: "live",
  ALLOWED_RECIPIENTS: [],
  ADMIN_RECIPIENTS: [],
  TEAM_ALERT_RECIPIENTS: [],
  STATE_FILE: "unused-in-tests.json",
  ...overrides,
});

/** Titles of the signup sheet, as the form writes them. */
export const SHEET_HEADER = [
  "Timestamp",
  "Nombre completo (como aparece en tu registro de Play by Point)",
  "Días de preferencia para jugar (puedes elegir varios)",
  "Horario de preferencia (puedes elegir varios)",
  "Sedes preferidas (puedes elegir varias)",
  "Categoría",
  "Teléfono / WhatsApp (con código de país, por ejemplo +502 5555 5555)",
  "Correo electrónico",
];

export type FakeKapso = {
  sendText: ReturnType<typeof vi.fn>;
  sendTemplate: ReturnType<typeof vi.fn>;
  listMessages: ReturnType<typeof vi.fn>;
  getMessageStatus: ReturnType<typeof vi.fn>;
  getTemplateStatus: ReturnType<typeof vi.fn>;
};

export function fakeKapso(overrides: Partial<Record<keyof FakeKapso, unknown>> = {}): FakeKapso {
  const ok = (id: string): SendResult => ({ ok: true, messageId: id });
  return {
    sendText: vi.fn().mockResolvedValue(ok("wamid.text")),
    sendTemplate: vi.fn().mockResolvedValue(ok("wamid.template")),
    listMessages: vi.fn().mockResolvedValue([]),
    getMessageStatus: vi.fn().mockResolvedValue("sent"),
    getTemplateStatus: vi.fn().mockResolvedValue("APPROVED"),
    ...(overrides as Partial<FakeKapso>),
  };
}

export function makeContext(
  kind: RunContext["kind"],
  opts: {
    config?: Partial<Config>;
    kapso?: FakeKapso;
    rows?: string[][];
    explicit?: string[];
    conversationId?: string;
    sender?: { name?: string; phone?: string };
    store?: StateStore;
  } = {},
): { ctx: RunContext; kapso: FakeKapso; webhook: ReturnType<typeof vi.fn> } {
  const kapso = opts.kapso ?? fakeKapso();
  const webhook = vi.fn().mockResolvedValue({ ok: true });
  const services = {
    config: baseConfig(opts.config),
    kapso,
    sheets: { readTab: vi.fn().mockResolvedValue(opts.rows ?? []), appendRow: vi.fn().mockResolvedValue(undefined) },
    pbp: {},
    store: opts.store ?? new StateStore(memoryPersistence()),
    team: new TeamNotifier({ url: "https://hooks.example.test/team", fetchFn: webhook }),
    statusDelayMs: 0,
  } as unknown as Services;
  const ctx = newRunContext(kind, services, {
    explicitRecipients: opts.explicit ?? [],
    ...(opts.conversationId ? { conversationId: opts.conversationId } : {}),
    ...(opts.sender ? { sender: opts.sender } : {}),
  });
  return { ctx, kapso, webhook };
}
