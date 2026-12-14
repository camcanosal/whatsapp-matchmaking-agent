import type Anthropic from "@anthropic-ai/sdk";
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { makeContext } from "./helpers.js";

const SECRET = "a-long-shared-secret-value";
const body = JSON.stringify({
  message: { id: "wamid.77", from_user_id: "CO.123", text: { body: "Hola" }, kapso: { direction: "inbound" } },
  conversation: { id: "conv-1" },
});
const signed = (payload: string) => ({
  "content-type": "application/json",
  "x-webhook-signature": createHmac("sha256", SECRET).update(payload).digest("hex"),
});

function appWith(config = {}) {
  const create = vi.fn().mockResolvedValue({
    stop_reason: "end_turn",
    usage: { input_tokens: 1, output_tokens: 1 },
    content: [{ type: "text", text: "ok" }],
  });
  const { ctx } = makeContext("inbound", { config });
  const app = buildApp({ services: ctx.services, anthropic: { messages: { create } } as unknown as Anthropic });
  return { app, create };
}

describe("HTTP app", () => {
  it("reports health and the send mode", async () => {
    const { app } = appWith();
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.json()).toEqual({ ok: true, sendMode: "live" });
  });

  it("rejects an unsigned webhook", async () => {
    const { app, create } = appWith();
    const res = await app.inject({ method: "POST", url: "/webhooks/kapso", headers: { "content-type": "application/json" }, payload: body });
    expect(res.statusCode).toBe(401);
    expect(create).not.toHaveBeenCalled();
  });

  it("accepts a signed webhook right away and answers it afterwards, once", async () => {
    const { app, create } = appWith();
    const first = await app.inject({ method: "POST", url: "/webhooks/kapso", headers: signed(body), payload: body });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ accepted: 1 });
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const retry = await app.inject({ method: "POST", url: "/webhooks/kapso", headers: signed(body), payload: body });
    expect(retry.json()).toEqual({ accepted: 0 });
  });

  it("protects the internal matching endpoint with a token", async () => {
    const { app } = appWith({ INTERNAL_API_TOKEN: "an-internal-token-12345" });
    const denied = await app.inject({ method: "POST", url: "/internal/matching", headers: { "content-type": "application/json" }, payload: "{}" });
    expect(denied.statusCode).toBe(401);
    const ok = await app.inject({
      method: "POST",
      url: "/internal/matching",
      headers: { "content-type": "application/json", authorization: "Bearer an-internal-token-12345" },
      payload: JSON.stringify({ instruction: "Arma los partidos" }),
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ text: "ok" });
  });
});
