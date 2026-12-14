import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { handleInbound } from "../src/agent/inbound.js";
import { isOptOutRequest } from "../src/agent/opt-out.js";
import { executeTool, toolsFor } from "../src/agent/tools.js";
import { inboundEventSchema } from "../src/kapso/schemas.js";
import { fakeKapso, makeContext, SHEET_HEADER } from "./helpers.js";

const PHONE = "50240000001";
const usage = { input_tokens: 1, output_tokens: 1 };

const event = (text: string, id = "wamid.1") =>
  inboundEventSchema.parse({
    message: { id, from_user_id: "GT.123", text: { body: text }, kapso: { direction: "inbound" } },
    conversation: { id: "conv-1", phone_number: PHONE },
  });

/** A model that tries to send two replies to the sender. */
function chattyModel() {
  const reply = (id: string) => ({ type: "tool_use", id, name: "send_whatsapp_text", input: { user_id: "GT.123", text: "Listo" } });
  const create = vi
    .fn()
    .mockResolvedValueOnce({ stop_reason: "tool_use", usage, content: [reply("t1"), reply("t2")] })
    .mockResolvedValue({ stop_reason: "end_turn", usage, content: [] });
  return { anthropic: { messages: { create } } as unknown as Anthropic, create };
}

const run = async (ctx: ReturnType<typeof makeContext>["ctx"], name: string, input: unknown) =>
  JSON.parse(await executeTool(ctx, toolsFor(ctx.kind), name, input)) as Record<string, unknown>;

describe("isOptOutRequest", () => {
  it.each(["STOP", "Baja.", "baja por favor", "Quiero darme de baja", "Denme de baja", "No quiero recibir más mensajes", "no me escriban más", "No me manden mensajes"])(
    "recognizes %s",
    (text) => expect(isOptOutRequest(text)).toBe(true),
  );

  it.each(["Confirmo", "No puedo", "Juego en categoría baja", "No me escriban más tarde de las 8", "no me manden la ubicación", "La presión está baja"])(
    "does not trigger on %s",
    (text) => expect(isOptOutRequest(text)).toBe(false),
  );
});

describe("opt-out", () => {
  it("allows one confirmation, alerts the team and blocks every id of the sender", async () => {
    const { ctx, kapso, webhook } = makeContext("inbound");
    const { anthropic } = chattyModel();
    await handleInbound(anthropic, ctx.services, event("STOP"));
    expect(kapso.sendText).toHaveBeenCalledTimes(1);
    expect(webhook).toHaveBeenCalledTimes(1);
    expect(ctx.services.store.isOptedOut(["GT.123"])).toBe(true);
    expect(ctx.services.store.isOptedOut([PHONE])).toBe(true);
  });

  it("never answers that person again, but tells the team they wrote", async () => {
    const { ctx, kapso, webhook } = makeContext("inbound");
    await handleInbound(chattyModel().anthropic, ctx.services, event("STOP"));
    const later = chattyModel();
    await handleInbound(later.anthropic, ctx.services, event("Hola, ¿hay cancha?", "wamid.2"));
    expect(later.create).not.toHaveBeenCalled();
    expect(kapso.sendText).toHaveBeenCalledTimes(1);
    expect(webhook).toHaveBeenCalledTimes(2);
  });

  it("holds even when the model fails", async () => {
    const { ctx } = makeContext("inbound");
    const anthropic = { messages: { create: vi.fn().mockRejectedValue(new Error("down")) } } as unknown as Anthropic;
    await expect(handleInbound(anthropic, ctx.services, event("BAJA"))).rejects.toThrow("down");
    expect(ctx.services.store.isOptedOut([PHONE])).toBe(true);
  });

  it("can be registered by the model for wordings the patterns miss", async () => {
    const { ctx, kapso } = makeContext("inbound", { explicit: ["GT.123"] });
    await run(ctx, "register_opt_out", { phone: "50249999999" });
    expect(ctx.services.store.isOptedOut(["50249999999"])).toBe(false);
    const reply = { user_id: "GT.123", text: "Entendido" };
    expect(await run(ctx, "send_whatsapp_text", reply)).toMatchObject({ status: "sent" });
    expect(await run(ctx, "send_whatsapp_text", reply)).toMatchObject({ status: "refused" });
    expect(kapso.sendText).toHaveBeenCalledTimes(1);
  });

  it("keeps the confirmation available when it fails to send", async () => {
    const sendText = vi.fn().mockResolvedValueOnce({ ok: false, code: "1", message: "x" }).mockResolvedValue({ ok: true, messageId: "m" });
    const { ctx } = makeContext("inbound", { explicit: ["GT.123"], kapso: fakeKapso({ sendText }) });
    await run(ctx, "register_opt_out", {});
    const reply = { user_id: "GT.123", text: "Entendido" };
    expect(await run(ctx, "send_whatsapp_text", reply)).toMatchObject({ status: "failed" });
    expect(await run(ctx, "send_whatsapp_text", reply)).toMatchObject({ status: "sent" });
  });

  it("marks the player in the sheet and refuses to write to them in a matching run", async () => {
    const rows = [SHEET_HEADER, ["1/1", "Ana", "Lunes", "Noche", "Zona 9", "Damas 2ª", PHONE]];
    const { ctx, kapso } = makeContext("matching", { rows, explicit: [PHONE] });
    await run(ctx, "register_opt_out", { phone: PHONE });
    expect(await run(ctx, "read_signups", {})).toMatchObject({ signups: [{ optedOut: true }] });
    expect(await run(ctx, "send_whatsapp_text", { phone: PHONE, text: "x" })).toMatchObject({ status: "refused" });
    expect(kapso.sendText).not.toHaveBeenCalled();
  });
});
