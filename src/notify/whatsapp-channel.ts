import { TEMPLATE_LANGUAGE } from "../agent/templates.js";
import { wroteWithinWindow } from "../agent/window.js";
import type { Config } from "../config.js";
import type { ConversationMessage, SendResult } from "../kapso/schemas.js";
import { log } from "../lib/logger.js";
import { isBsuid, type Recipient } from "../lib/phone.js";
import type { Delivery, TeamAlert, TeamChannel } from "./team.js";

export const ALERT_TEMPLATE = "cupido_aviso_equipo_v2";

/** The same alert reaches the same person once per window, so a failing loop cannot flood their phone. */
const DEDUPE_MS = 15 * 60_000;
/** Ceiling of alerts per person per hour, whatever the reasons. */
const MAX_PER_HOUR = 20;
const HOUR_MS = 3_600_000;

/** What the channel needs from Kapso. */
export type AlertKapso = {
  sendText(recipient: Recipient, text: string): Promise<SendResult>;
  sendTemplate(recipient: Recipient, template: { name: string; language: string; params: Record<string, string> }): Promise<SendResult>;
  getTemplateStatus(name: string): Promise<string | undefined>;
  listMessages(opts: { direction?: ConversationMessage["direction"]; limit: number }): Promise<ConversationMessage[]>;
};

export type WhatsappChannelConfig = {
  kapso: AlertKapso;
  recipients: string[];
  sendMode: Config["SEND_MODE"];
  allowedRecipients: string[];
  now?: () => number;
};

const toRecipient = (key: string): Recipient => (isBsuid(key) ? { kind: "bsuid", id: key } : { kind: "phone", digits: key });

/** Template variables cannot hold line breaks, tabs or long runs of spaces. */
const forTemplate = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * Alerts the team on WhatsApp. Free text goes first when the person wrote to the number in the last 24 hours;
 * otherwise, or when WhatsApp refuses it, the approved alert template is used. SEND_MODE is respected like for any send.
 */
export class WhatsappTeamChannel implements TeamChannel {
  readonly name = "whatsapp";
  private readonly alertedAt = new Map<string, number[]>();
  private readonly now: () => number;

  constructor(private readonly cfg: WhatsappChannelConfig) {
    this.now = cfg.now ?? Date.now;
  }

  async send(alert: TeamAlert): Promise<Delivery> {
    if (this.cfg.recipients.length === 0 || this.cfg.sendMode === "dry-run") return "not_configured";
    const results = await Promise.all(this.cfg.recipients.map((key) => this.sendTo(key, alert)));
    if (results.includes("delivered")) return "delivered";
    return results.includes("failed") ? "failed" : "not_configured";
  }

  private async sendTo(key: string, alert: TeamAlert): Promise<Delivery> {
    if (this.cfg.sendMode === "allowlist" && !this.cfg.allowedRecipients.includes(key)) {
      log.warn("team_alert_blocked", { reason: "not_in_allowlist" });
      return "not_configured";
    }
    // Told a moment ago, or the hourly ceiling is reached: the team already knows.
    if (!this.admit(key, alert.reason)) return "delivered";
    const recipient = toRecipient(key);
    const detail = forTemplate(alert.detail);
    const text = `Aviso de Sofia Padel Arena: ${detail}`;
    // WhatsApp accepts free text to someone outside the 24-hour window and only rejects it afterwards
    // (131047), so the alert would be lost: when they have not written to the number, go straight to the template.
    const free = (await wroteWithinWindow(this.cfg.kapso, key, this.now()))
      ? await this.attempt(() => this.cfg.kapso.sendText(recipient, text))
      : ({ ok: false, code: "window_closed", message: "fuera de la ventana de 24 horas" } as const);
    if (free.ok) return "delivered";
    if ((await this.cfg.kapso.getTemplateStatus(ALERT_TEMPLATE).catch(() => undefined)) !== "APPROVED") {
      log.warn("team_alert_failed", { via: "text", code: free.code, template: "not_approved" });
      return "failed";
    }
    const viaTemplate = await this.attempt(() =>
      this.cfg.kapso.sendTemplate(recipient, { name: ALERT_TEMPLATE, language: TEMPLATE_LANGUAGE, params: { motivo: detail } }),
    );
    if (!viaTemplate.ok) log.warn("team_alert_failed", { via: "template", code: viaTemplate.code });
    return viaTemplate.ok ? "delivered" : "failed";
  }

  /** Records the alert and says whether it may go out now. */
  private admit(key: string, reason: string): boolean {
    const now = this.now();
    const hour = (this.alertedAt.get(key) ?? []).filter((t) => now - t < HOUR_MS);
    const sameKey = `${key}|${reason}`;
    const repeated = (this.alertedAt.get(sameKey) ?? []).some((t) => now - t < DEDUPE_MS);
    if (repeated || hour.length >= MAX_PER_HOUR) return false;
    this.alertedAt.set(key, [...hour, now]);
    this.alertedAt.set(sameKey, [now]);
    return true;
  }

  private async attempt(action: () => Promise<SendResult>): Promise<SendResult> {
    try {
      return await action();
    } catch {
      return { ok: false, code: "network", message: "no se pudo contactar a Kapso" };
    }
  }
}
