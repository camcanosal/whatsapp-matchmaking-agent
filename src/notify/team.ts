import { log } from "../lib/logger.js";

const TIMEOUT_MS = 5000;
const USER_ID = /\b[A-Z]{2}\.[A-Za-z0-9.]{3,}/g;

export type Delivery = "delivered" | "not_configured" | "failed";

/** Who the team has to reach: the person the alert is about. The phone is digits with the country code. */
export type AlertContact = { name?: string | undefined; phone?: string | undefined };

/** One alert, ready to send: the reason, who to reach and the line that reads well in a chat. */
export type TeamAlert = { reason: string; contact: AlertContact | undefined; detail: string };

/** A way to reach the team: a webhook, WhatsApp... */
export type TeamChannel = { readonly name: string; send(alert: TeamAlert): Promise<Delivery> };

export type TeamNotifierConfig = {
  /** Webhook where alerts are posted (Slack, Make, n8n...). */
  url: string | undefined;
  fetchFn?: typeof fetch;
  /** Other channels, such as WhatsApp. */
  channels?: TeamChannel[];
};

/** Business-scoped user ids mean nothing to a person, so they never reach an alert. */
export const redact = (text: string): string => text.replace(USER_ID, "[oculto]");

/** "Reason. Contacto: Name, +502…": what the team needs to act, in one line. */
export function describeAlert(reason: string, contact?: AlertContact): string {
  const name = contact?.name?.trim();
  const phone = contact?.phone ? `+${contact.phone.replace(/^\+/, "")}` : undefined;
  const who = [name, phone].filter(Boolean).join(", ");
  const how = who ? (phone ? who : `${who} (sin número visible; respóndele desde Kapso)`) : "";
  const base = reason.trim().replace(/[.\s]+$/, "");
  return how ? `${base}. Contacto: ${how}` : base;
}

/** Tells the venue team that they must act, through every channel they configured. */
export class TeamNotifier {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly cfg: TeamNotifierConfig) {
    this.fetchFn = cfg.fetchFn ?? fetch;
  }

  /** Never throws. `contact` is who the team should reach, when there is someone. */
  async send(reason: string, contact?: AlertContact): Promise<Delivery> {
    const safeReason = redact(reason);
    const alert: TeamAlert = { reason: safeReason, contact, detail: describeAlert(safeReason, contact) };
    const channels: TeamChannel[] = [...(this.cfg.url ? [this.webhook(this.cfg.url)] : []), ...(this.cfg.channels ?? [])];
    const results = await Promise.all(channels.map((channel) => channel.send(alert).catch((): Delivery => "failed")));
    const delivery: Delivery = results.includes("delivered") ? "delivered" : results.includes("failed") ? "failed" : "not_configured";
    // The log never carries who the person is.
    log.warn("team_alert", { reason: safeReason, delivery });
    return delivery;
  }

  private webhook(url: string): TeamChannel {
    return {
      name: "webhook",
      send: async ({ reason, contact, detail }) => {
        try {
          const res = await this.fetchFn(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: `Cupido: ${detail}`, reason, contact: contact ?? null }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          return res.ok ? "delivered" : "failed";
        } catch {
          return "failed";
        }
      },
    };
  }
}
