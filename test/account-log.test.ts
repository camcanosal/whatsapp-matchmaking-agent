import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { runAgentTurn } from "../src/agent/run.js";
import { log } from "../src/lib/logger.js";
import { makeContext } from "./helpers.js";

const message = { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: "listo" }] };

const modelWithHeaders = (headers: Record<string, string>) => {
  const reply = Object.assign(Promise.resolve(message), {
    withResponse: async () => ({ data: message, response: new Response(null, { headers }) }),
  });
  return { messages: { create: vi.fn(() => reply) } } as unknown as Anthropic;
};

const turn = (anthropic: Anthropic) => runAgentTurn(anthropic, { model: "m", system: "s", userMessage: "u", ctx: makeContext("inbound").ctx });

describe("model_call log", () => {
  it("records which Anthropic organization and workspace answered", async () => {
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    const anthropic = modelWithHeaders({
      "anthropic-organization-id": "org-123",
      "anthropic-workspace-id": "wrkspc_456",
      "request-id": "req_789",
    });
    expect(await turn(anthropic)).toMatchObject({ outcome: "completed" });
    expect(info).toHaveBeenCalledWith("model_call", expect.objectContaining({ orgId: "org-123", workspaceId: "wrkspc_456", requestId: "req_789" }));
    info.mockRestore();
  });

  it("still logs the call when the reply carries no headers", async () => {
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    const plain = { messages: { create: vi.fn().mockResolvedValue(message) } } as unknown as Anthropic;
    expect(await turn(plain)).toMatchObject({ outcome: "completed" });
    expect(info).toHaveBeenCalledWith("model_call", expect.not.objectContaining({ orgId: expect.anything() }));
    info.mockRestore();
  });
});
