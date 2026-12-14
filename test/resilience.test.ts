import type Anthropic from "@anthropic-ai/sdk";
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { handleInbound } from "../src/agent/inbound.js";
import { runAgentTurn } from "../src/agent/run.js";
import { executeTool, toolsFor } from "../src/agent/tools.js";
import { buildApp } from "../src/app.js";
import { inboundEventSchema, messageBody } from "../src/kapso/schemas.js";
import { PbpClient } from "../src/pbp/client.js";
import { fakeKapso, makeContext } from "./helpers.js";

const SECRET = "a-long-shared-secret-value";
const TOKEN = "an-internal-token-12345";
const PHONE = "50240000001";
const usage = { input_tokens: 1, output_tokens: 1 };
const answer = (stop_reason: string, text = "parcial") => ({ stop_reason, usage, content: [{ type: "text", text }] });
const toolUse = (name: string, input: unknown) => ({
  stop_reason: "tool_use",
  usage,
  content: [{ type: "tool_use", id: "t1", name, input }],
});
const model = (create: ReturnType<typeof vi.fn>) => ({ messages: { create } }) as unknown as Anthropic;
const event = inboundEventSchema.parse({
  message: { id: "wamid.1", from: PHONE, text: { body: "Hola" } },
  conversation: { id: "conv-1" },
});

describe("incomplete answers", () => {
  const turn = async (create: ReturnType<typeof vi.fn>) =>
    runAgentTurn(model(create), { model: "m", system: "s", userMessage: "u", ctx: makeContext("matching").ctx });

  it.each([
    ["end_turn", "completed"],
    ["max_tokens", "max_tokens"],
    ["refusal", "refusal"],
    ["pause_turn", "interrupted"],
  ])("reports %s as %s", async (stopReason, outcome) => {
    expect(await turn(vi.fn().mockResolvedValue(answer(stopReason)))).toMatchObject({ outcome });
  });

  it("reports a run that never stops calling tools", async () => {
    const create = vi.fn().mockResolvedValue(toolUse("template_status", { template: "cupido_aviso_gerencia" }));
    expect(await turn(create)).toMatchObject({ outcome: "max_steps", text: "" });
  });

  it("tells the team when a player's answer was cut short", async () => {
    const { ctx, webhook } = makeContext("inbound");
    await handleInbound(model(vi.fn().mockResolvedValue(answer("max_tokens"))), ctx.services, event);
    expect(webhook).toHaveBeenCalledTimes(1);
  });
});

describe("sends with an unknown result", () => {
  it("are not retried and are handed to the team", async () => {
    const sendTemplate = vi.fn().mockRejectedValue(new Error("timeout"));
    const { ctx, webhook } = makeContext("matching", { explicit: [PHONE], kapso: fakeKapso({ sendTemplate }) });
    const input = { template: "cupido_partido_confirmado", phone: PHONE, params: { nombre: "A", dia: "Lunes", hora: "19:00", sede: "Zona 9" } };
    const send = async () => JSON.parse(await executeTool(ctx, toolsFor("matching"), "send_whatsapp_template", input)) as unknown;
    expect(await send()).toMatchObject({ status: "failed", code: "unconfirmed" });
    expect(await send()).toMatchObject({ status: "refused" });
    expect(sendTemplate).toHaveBeenCalledTimes(1);
    expect(webhook).toHaveBeenCalledTimes(1);
  });
});

function appWith(create: ReturnType<typeof vi.fn>) {
  const wrote = fakeKapso({ listMessages: vi.fn().mockResolvedValue([{ id: "m", direction: "inbound", text: "hola", phone: PHONE, at: new Date().toISOString() }]) });
  const { ctx, webhook } = makeContext("inbound", { config: { INTERNAL_API_TOKEN: TOKEN }, kapso: wrote });
  const app = buildApp({ services: ctx.services, anthropic: model(create) });
  const deliver = () => {
    const payload = JSON.stringify(event);
    const signature = createHmac("sha256", SECRET).update(payload).digest("hex");
    const headers = { "content-type": "application/json", "x-webhook-signature": signature };
    return app.inject({ method: "POST", url: "/webhooks/kapso", headers, payload });
  };
  const matching = (body: unknown) => {
    const headers = { "content-type": "application/json", authorization: `Bearer ${TOKEN}` };
    return app.inject({ method: "POST", url: "/internal/matching", headers, payload: JSON.stringify(body) });
  };
  return { app, webhook, deliver, matching };
}

describe("inbound messages", () => {
  it("reach the team when they cannot be answered", async () => {
    const { deliver, webhook } = appWith(vi.fn().mockRejectedValue(new Error("down")));
    await deliver();
    await vi.waitFor(() => expect(webhook).toHaveBeenCalledTimes(1));
    const body = String((webhook.mock.calls[0]?.[1] as { body: string }).body);
    expect(body).toContain("Contacto: +50240000001");
    expect(body).not.toContain("conv-1");
  });

  it("are finished before the server closes", async () => {
    let finished = false;
    const create = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      finished = true;
      return answer("end_turn");
    });
    const { app, deliver } = appWith(create);
    await deliver();
    await app.close();
    expect(finished).toBe(true);
  });
});

describe("POST /internal/matching", () => {
  const body = { instruction: "Arma los partidos" };

  it("says when the answer is incomplete and how much was sent", async () => {
    const { matching } = appWith(vi.fn().mockResolvedValue(answer("max_tokens")));
    expect((await matching(body)).json()).toMatchObject({ complete: false, outcome: "max_tokens", sent: 0 });
  });

  it("reports what had been sent when a run breaks half way", async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce(toolUse("send_whatsapp_text", { phone: PHONE, text: "x" }))
      .mockRejectedValue(new Error("down"));
    const { matching } = appWith(create);
    const res = await matching({ ...body, explicit_recipients: ["+502 4000.0001"] });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: "matching_failed", sent: 1 });
  });

  it("rejects an unreadable recipient before running anything", async () => {
    const create = vi.fn();
    const res = await appWith(create).matching({ ...body, explicit_recipients: ["4000.0001", "abc"] });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "invalid_recipients", invalid: ["abc"] });
    expect(create).not.toHaveBeenCalled();
  });
});

describe("providers", () => {
  it("reads a tapped button as what the player said", () => {
    expect(messageBody({ button: { text: "Confirmo" } })).toBe("Confirmo");
    expect(messageBody({ interactive: { button_reply: { title: "No puedo" } } })).toBe("No puedo");
    expect(messageBody({ kapso: { content: "audio" } })).toBe("audio");
  });

  it("puts a timeout on requests and stops a cursor that never ends", async () => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ bookings: [], next_cursor: "same" }) });
    const client = new PbpClient({ apiKey: "k", fetchFn });
    await expect(client.getAll("/bookings", "bookings", {})).rejects.toThrow("paginar");
    expect(fetchFn.mock.calls[0]?.[1]).toMatchObject({ signal: expect.any(AbortSignal) });
  });
});
