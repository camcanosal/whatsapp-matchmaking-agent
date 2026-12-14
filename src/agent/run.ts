import type Anthropic from "@anthropic-ai/sdk";
import type { APIPromise } from "@anthropic-ai/sdk";
import { log } from "../lib/logger.js";
import type { RunContext } from "./context.js";
import { executeTool, toAnthropicTools, toolsFor } from "./tools.js";

const MAX_STEPS = 14;
// Covers thinking plus a full matching report, and stays below the size where the SDK requires streaming.
const MAX_OUTPUT_TOKENS = 16_000;

export type AgentRun = {
  model: string;
  system: string;
  userMessage: string;
  ctx: RunContext;
  /** Per model call; when absent the SDK default applies. */
  timeoutMs?: number;
};

/** Anything but "completed" means the text is partial and part of the work may be undone. */
export type Outcome = "completed" | "max_tokens" | "max_steps" | "refusal" | "interrupted";

const OUTCOMES: Partial<Record<Anthropic.StopReason, Outcome>> = {
  end_turn: "completed",
  stop_sequence: "completed",
  max_tokens: "max_tokens",
  refusal: "refusal",
};

export type AgentResult = {
  text: string;
  outcome: Outcome;
  toolCalls: string[];
  steps: number;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
};

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : "unknown");

type ModelReply = { data: Anthropic.Message; response: Response | undefined };

/** The reply with its HTTP headers when the SDK offers them; a plain reply otherwise. */
const withHeaders = (request: APIPromise<Anthropic.Message>): Promise<ModelReply> =>
  typeof request.withResponse === "function" ? request.withResponse() : request.then((data) => ({ data, response: undefined }));

/** Which Anthropic organization and workspace answered, so the account that is billed can be checked in the logs. */
function accountHeaders(raw: Response | undefined): Record<string, string> {
  if (!raw) return {};
  const pick = (name: string) => raw.headers.get(name) ?? undefined;
  const found = { orgId: pick("anthropic-organization-id"), workspaceId: pick("anthropic-workspace-id"), requestId: pick("request-id") };
  return Object.fromEntries(Object.entries(found).filter((e): e is [string, string] => e[1] !== undefined));
}

/** One agent turn: the model may call tools until it produces a final answer. */
export async function runAgentTurn(anthropic: Anthropic, run: AgentRun): Promise<AgentResult> {
  const tools = toolsFor(run.ctx.kind);
  const toolSpecs = toAnthropicTools(tools);
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: run.userMessage }];
  const toolCalls: string[] = [];
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };

  for (let step = 1; step <= MAX_STEPS; step += 1) {
    const startedAt = Date.now();
    const request = anthropic.messages.create(
      {
        model: run.model,
        max_tokens: MAX_OUTPUT_TOKENS,
        // The cache breakpoint on the system block also covers the tool definitions before it.
        system: [{ type: "text", text: run.system, cache_control: { type: "ephemeral" } }],
        tools: toolSpecs,
        messages,
      },
      run.timeoutMs ? { timeout: run.timeoutMs } : undefined,
    );
    const { data: response, response: raw } = await withHeaders(request).catch((error: unknown) => {
      log.error("model_call_failed", { model: run.model, step, ms: Date.now() - startedAt, message: errorMessage(error) });
      throw error;
    });
    log.info("model_call", {
      model: run.model,
      step,
      ms: Date.now() - startedAt,
      stopReason: response.stop_reason,
      ...accountHeaders(raw),
    });
    usage.inputTokens += response.usage.input_tokens;
    usage.outputTokens += response.usage.output_tokens;
    usage.cacheReadTokens += response.usage.cache_read_input_tokens ?? 0;

    const calls = response.content.filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use");
    if (response.stop_reason !== "tool_use" || calls.length === 0) {
      const text = response.content
        .filter((block): block is Anthropic.TextBlock => block.type === "text")
        .map((block) => block.text)
        .join("\n")
        .trim();
      const outcome: Outcome = (response.stop_reason && OUTCOMES[response.stop_reason]) || "interrupted";
      if (outcome !== "completed") log.warn("agent_incomplete", { model: run.model, outcome, steps: step });
      return { text, outcome, toolCalls, steps: step, usage };
    }

    messages.push({ role: "assistant", content: response.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const call of calls) {
      toolCalls.push(call.name);
      results.push({
        type: "tool_result",
        tool_use_id: call.id,
        content: await executeTool(run.ctx, tools, call.name, call.input),
      });
    }
    messages.push({ role: "user", content: results });
  }

  log.warn("agent_incomplete", { model: run.model, outcome: "max_steps", steps: MAX_STEPS });
  return { text: "", outcome: "max_steps", toolCalls, steps: MAX_STEPS, usage };
}
