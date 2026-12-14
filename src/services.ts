import Anthropic from "@anthropic-ai/sdk";
import type { Services } from "./agent/context.js";
import type { Config } from "./config.js";
import { KapsoClient } from "./kapso/client.js";
import { log } from "./lib/logger.js";
import { TeamNotifier } from "./notify/team.js";
import { WhatsappTeamChannel } from "./notify/whatsapp-channel.js";
import { PbpClient } from "./pbp/client.js";
import { SheetsClient } from "./sheets/client.js";
import { filePersistence } from "./state/persistence.js";
import { StateStore } from "./state/store.js";

const STATUS_DELAY_MS = 2500;

export function createServices(config: Config): { services: Services; anthropic: Anthropic } {
  const store = new StateStore(filePersistence(config.STATE_FILE));
  store.verify();
  if (!config.TEAM_WEBHOOK_URL && config.TEAM_ALERT_RECIPIENTS.length === 0) log.warn("team_alerts_not_configured");
  const kapso = new KapsoClient({ apiKey: config.KAPSO_API_KEY, phoneNumberId: config.KAPSO_PHONE_NUMBER_ID });
  const services: Services = {
    config,
    kapso,
    sheets: new SheetsClient({
      clientEmail: config.GOOGLE_SERVICE_ACCOUNT_JSON.client_email,
      privateKey: config.GOOGLE_SERVICE_ACCOUNT_JSON.private_key,
    }),
    pbp: new PbpClient({ apiKey: config.PBP_API_KEY }),
    store,
    team: new TeamNotifier({
      url: config.TEAM_WEBHOOK_URL,
      channels: [
        new WhatsappTeamChannel({
          kapso,
          recipients: config.TEAM_ALERT_RECIPIENTS,
          sendMode: config.SEND_MODE,
          allowedRecipients: config.ALLOWED_RECIPIENTS,
        }),
      ],
    }),
    statusDelayMs: STATUS_DELAY_MS,
  };
  return { services, anthropic: new Anthropic({ apiKey: config.ANTHROPIC_API_KEY }) };
}
