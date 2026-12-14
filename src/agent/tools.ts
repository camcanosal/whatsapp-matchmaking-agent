import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { RunContext } from "./context.js";
import type { Tool } from "./tool-types.js";
import { checkSlotAvailability } from "./tools-availability.js";
import { getValleySlots, readConversation, readSignups, templateStatusTool } from "./tools-read.js";
import { sendWhatsappTemplate, sendWhatsappText } from "./tools-send.js";
import { registerSignup, signupStatus } from "./tools-signup.js";
import { alertTeam, notifyManagement, registerOptOutTool } from "./tools-team.js";

const ALL_TOOLS: Tool[] = [
  readSignups,
  getValleySlots,
  checkSlotAvailability,
  readConversation,
  templateStatusTool,
  sendWhatsappText,
  sendWhatsappTemplate,
  notifyManagement,
  registerOptOutTool,
  alertTeam,
  signupStatus,
  registerSignup,
];

/** Conversations with players never see the signup sheet or the occupancy data, only a yes or no per slot. */
const INBOUND_TOOLS = new Set([
  "check_slot_availability",
  "read_conversation",
  "template_status",
  "send_whatsapp_text",
  "send_whatsapp_template",
  "notify_management",
  "register_opt_out",
  "alert_team",
  "signup_status",
  "register_signup",
]);

export function toolsFor(kind: RunContext["kind"]): Tool[] {
  return kind === "inbound" ? ALL_TOOLS.filter((t) => INBOUND_TOOLS.has(t.name)) : ALL_TOOLS;
}

export function toAnthropicTools(tools: Tool[]): Anthropic.Tool[] {
  return tools.map((tool) => {
    const { $schema: _omit, ...schema } = z.toJSONSchema(tool.schema) as Record<string, unknown>;
    return { name: tool.name, description: tool.description, input_schema: schema as Anthropic.Tool.InputSchema };
  });
}

/** Runs one tool call. Errors are returned to the model as data and never thrown. */
export async function executeTool(ctx: RunContext, tools: Tool[], name: string, input: unknown): Promise<string> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return JSON.stringify({ error: `herramienta desconocida: ${name}` });
  const parsed = tool.schema.safeParse(input);
  if (!parsed.success) {
    return JSON.stringify({ error: `entrada invalida: ${parsed.error.issues.map((i) => i.message).join("; ")}` });
  }
  try {
    return JSON.stringify(await tool.run(ctx, parsed.data));
  } catch (error) {
    return JSON.stringify({ error: error instanceof Error ? error.message : "error desconocido" });
  }
}
