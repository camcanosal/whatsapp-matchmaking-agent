import type { Config } from "../config.js";
import type { AlertContact } from "../notify/team.js";
import type { KapsoClient } from "../kapso/client.js";
import type { PbpClient } from "../pbp/client.js";
import type { TeamNotifier } from "../notify/team.js";
import type { SheetsClient } from "../sheets/client.js";
import type { StateStore } from "../state/store.js";

export type Services = {
  config: Config;
  kapso: KapsoClient;
  sheets: SheetsClient;
  pbp: PbpClient;
  store: StateStore;
  team: TeamNotifier;
  /** Waits before reading back a delivery status. Zero in tests. */
  statusDelayMs: number;
};

export const MAX_SENDS_PER_RUN = 40;
export const MAX_ERRORS_PER_RUN = 3;
/** Stops a player from rebuilding a venue's occupancy by asking hour after hour. */
export const MAX_AVAILABILITY_CHECKS_PER_RUN = 3;

/** State of one agent run: who it may write to and how much it has sent. */
export type RunContext = {
  kind: "inbound" | "matching";
  services: Services;
  /** Recipient keys this run may write to besides the signup sheet players. */
  explicitRecipients: Set<string>;
  /** Phones of the signup sheet, filled when the sheet is read. */
  signupRecipients: Set<string>;
  /** Conversation of the inbound message, used as the default for reading history. */
  conversationId: string | undefined;
  /** The player the conversation is with, so an alert tells the team whom to reach. Absent for the team itself. */
  sender: AlertContact | undefined;
  /** True while a sender who just opted out can still get one confirmation. */
  farewellPending: boolean;
  /** Template approval statuses already checked in this run. */
  templateStatus: Map<string, string | undefined>;
  sent: number;
  errors: number;
  availabilityChecks: number;
};

export function newRunContext(
  kind: RunContext["kind"],
  services: Services,
  opts: { explicitRecipients?: string[]; conversationId?: string; sender?: AlertContact } = {},
): RunContext {
  return {
    kind,
    services,
    explicitRecipients: new Set(opts.explicitRecipients ?? []),
    signupRecipients: new Set(),
    conversationId: opts.conversationId,
    sender: opts.sender,
    farewellPending: false,
    templateStatus: new Map(),
    sent: 0,
    errors: 0,
    availabilityChecks: 0,
  };
}
