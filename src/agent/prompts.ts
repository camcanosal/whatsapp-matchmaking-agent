import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PROMPTS_DIR = fileURLToPath(new URL("../../prompts/", import.meta.url));

const load = (file: string): string => readFileSync(`${PROMPTS_DIR}${file}`, "utf8").trim();

/** Prompt of the agent for matching runs and for team conversations. */
export function matchingSystemPrompt(): string {
  return load("cupido.system.md");
}

/** Prompt for an inbound WhatsApp message: the common instructions plus the inbound handling steps. */
export function inboundSystemPrompt(): string {
  return `${load("cupido.system.md")}\n\n## Inbound WhatsApp message handling\n\n${load("cupido.inbound.md")}`;
}

/** Prompt for a court administrator writing by WhatsApp: the common instructions plus the admin handling steps. */
export function adminSystemPrompt(): string {
  return `${load("cupido.system.md")}\n\n## WhatsApp conversation with a court administrator\n\n${load("cupido.admin.md")}`;
}
