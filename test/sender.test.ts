import { describe, expect, it, vi } from "vitest";
import { MAX_SENDS_PER_RUN } from "../src/agent/context.js";
import { executeTool, toolsFor } from "../src/agent/tools.js";
import { addDays, guatemalaDate } from "../src/lib/date.js";
import { fakeKapso, makeContext, SHEET_HEADER } from "./helpers.js";

const PLAYER = "50240000000";
const TOMORROW = addDays(guatemalaDate(), 1);
const proposal = (phone: string, hora = "19:00") => ({
  template: "cupido_propuesta_partido",
  phone,
  match_date: TOMORROW,
  params: { nombre: "Ana", dia: "Lunes", hora, sede: "Zona 9", categoria: "Damas 2ª", jugadores: "Ana, Bea, Cami, Dani" },
});

/** A Kapso that shows the given player writing to the number a minute ago, so free text is allowed. */
const wrote = (phone: string, minutesAgo = 1) =>
  fakeKapso({
    listMessages: vi.fn().mockResolvedValue([{ id: "m", direction: "inbound", text: "hola", phone, at: new Date(Date.now() - minutesAgo * 60_000).toISOString() }]),
  });

const run = async (kind: "inbound" | "matching", ctx: ReturnType<typeof makeContext>["ctx"], name: string, input: unknown) =>
  JSON.parse(await executeTool(ctx, toolsFor(kind), name, input)) as Record<string, unknown>;

describe("sending guardrails", () => {
  it("replies to the sender in an inbound conversation", async () => {
    const { ctx, kapso } = makeContext("inbound", { explicit: ["CO.123"] });
    const out = await run("inbound", ctx, "send_whatsapp_text", { user_id: "CO.123", text: "Hola" });
    expect(out).toMatchObject({ status: "sent" });
    expect(kapso.sendText).toHaveBeenCalledWith({ kind: "bsuid", id: "CO.123" }, "Hola");
  });

  it("refuses to write to anyone but the sender in an inbound conversation", async () => {
    const { ctx, kapso } = makeContext("inbound", { explicit: ["CO.123"] });
    const out = await run("inbound", ctx, "send_whatsapp_text", { phone: "4000 0000", text: "Hola" });
    expect(out).toMatchObject({ status: "refused" });
    expect(kapso.sendText).not.toHaveBeenCalled();
  });

  it("refuses a stripped user id and an ambiguous phone", async () => {
    const { ctx } = makeContext("inbound", { explicit: ["CO.123"] });
    expect(await run("inbound", ctx, "send_whatsapp_text", { user_id: "123", text: "x" })).toMatchObject({ status: "refused" });
    expect(await run("inbound", ctx, "send_whatsapp_text", { phone: "300123456", text: "x" })).toMatchObject({ status: "refused" });
  });

  it("does not send in dry-run mode and only to the allowlist in test mode", async () => {
    const dry = makeContext("matching", { config: { SEND_MODE: "dry-run" }, explicit: [PLAYER], kapso: wrote(PLAYER) });
    expect(await run("matching", dry.ctx, "send_whatsapp_text", { phone: PLAYER, text: "x" })).toEqual({ status: "dry_run" });
    expect(dry.kapso.sendText).not.toHaveBeenCalled();

    const guarded = makeContext("matching", { config: { SEND_MODE: "allowlist", ALLOWED_RECIPIENTS: ["50240001111"] }, explicit: [PLAYER], kapso: wrote(PLAYER) });
    expect(await run("matching", guarded.ctx, "send_whatsapp_text", { phone: PLAYER, text: "x" })).toMatchObject({ status: "refused" });
  });

  it("only writes to sheet players or to numbers the team gave", async () => {
    const rows = [SHEET_HEADER, ["1/1", "Ana", "Lunes", "Noche", "Zona 9", "Damas 2ª", "4000 0000"]];
    const { ctx, kapso } = makeContext("matching", { rows, kapso: wrote(PLAYER) });
    expect(await run("matching", ctx, "send_whatsapp_text", { phone: PLAYER, text: "x" })).toMatchObject({ status: "refused" });
    await run("matching", ctx, "read_signups", {});
    expect(await run("matching", ctx, "send_whatsapp_text", { phone: PLAYER, text: "x" })).toMatchObject({ status: "sent" });
    expect(kapso.sendText).toHaveBeenCalledTimes(1);
  });

  it("never sends the same proposal twice within 48 hours", async () => {
    const { ctx, kapso } = makeContext("matching", { explicit: [PLAYER] });
    expect(await run("matching", ctx, "send_whatsapp_template", proposal(PLAYER))).toMatchObject({ status: "sent" });
    expect(await run("matching", ctx, "send_whatsapp_template", proposal(PLAYER))).toMatchObject({ status: "refused" });
    expect(await run("matching", ctx, "send_whatsapp_template", proposal(PLAYER, "20:00"))).toMatchObject({ status: "sent" });
    expect(kapso.sendTemplate).toHaveBeenCalledTimes(2);
  });

  it("does not use a template that is not approved or has missing variables", async () => {
    const pending = makeContext("matching", { explicit: [PLAYER], kapso: fakeKapso({ getTemplateStatus: vi.fn().mockResolvedValue("PENDING") }) });
    expect(await run("matching", pending.ctx, "send_whatsapp_template", proposal(PLAYER))).toMatchObject({ status: "refused" });
    const { ctx } = makeContext("matching", { explicit: [PLAYER] });
    const out = await run("matching", ctx, "send_whatsapp_template", { ...proposal(PLAYER), params: { nombre: "Ana" } });
    expect(out).toMatchObject({ status: "refused" });
  });

  it("stops at 40 messages per run", async () => {
    const phones = Array.from({ length: MAX_SENDS_PER_RUN + 1 }, (_, i) => `5025000${String(i).padStart(4, "0")}`);
    const { ctx } = makeContext("matching", { explicit: phones, kapso: fakeKapso({ listMessages: vi.fn().mockResolvedValue(phones.map((phone) => ({ id: phone, direction: "inbound", text: "hola", phone, at: new Date().toISOString() }))) }) });
    for (const phone of phones.slice(0, MAX_SENDS_PER_RUN)) await run("matching", ctx, "send_whatsapp_text", { phone, text: "x" });
    expect(await run("matching", ctx, "send_whatsapp_text", { phone: phones.at(-1), text: "x" })).toMatchObject({ status: "refused" });
  });

  it("reports a failed delivery instead of success", async () => {
    const { ctx } = makeContext("matching", { explicit: [PLAYER], kapso: fakeKapso({ getMessageStatus: vi.fn().mockResolvedValue("failed"), listMessages: wrote(PLAYER).listMessages }) });
    expect(await run("matching", ctx, "send_whatsapp_text", { phone: PLAYER, text: "x" })).toMatchObject({ status: "failed" });
    expect(ctx.errors).toBe(1);
  });
});

describe("tool access", () => {
  it("hides the sheet and the occupancy data from player conversations", async () => {
    const names = toolsFor("inbound").map((t) => t.name);
    expect(names).not.toContain("read_signups");
    expect(names).not.toContain("get_valley_slots");
    expect(toolsFor("matching").map((t) => t.name)).toContain("get_valley_slots");
  });
});

describe("free text needs an open 24-hour window", () => {
  it("refuses text to a player who has not written in 24 hours and sends nothing", async () => {
    const { ctx, kapso } = makeContext("matching", { explicit: [PLAYER], kapso: wrote(PLAYER, 25 * 60) });
    const out = await run("matching", ctx, "send_whatsapp_text", { phone: PLAYER, text: "Hola" });
    expect(out).toMatchObject({ status: "refused" });
    expect(String(out.reason)).toContain("send_whatsapp_template");
    expect(kapso.sendText).not.toHaveBeenCalled();
  });

  it("refuses text to a player with no messages at all", async () => {
    const { ctx, kapso } = makeContext("matching", { explicit: [PLAYER] });
    expect(await run("matching", ctx, "send_whatsapp_text", { phone: PLAYER, text: "Hola" })).toMatchObject({ status: "refused" });
    expect(kapso.sendText).not.toHaveBeenCalled();
  });

  it("allows text to someone who wrote less than 24 hours ago", async () => {
    const { ctx, kapso } = makeContext("matching", { explicit: [PLAYER], kapso: wrote(PLAYER, 23 * 60) });
    expect(await run("matching", ctx, "send_whatsapp_text", { phone: PLAYER, text: "Hola" })).toMatchObject({ status: "sent" });
    expect(kapso.sendText).toHaveBeenCalledTimes(1);
  });

  it("always allows the reply to the person writing right now", async () => {
    const { ctx, kapso } = makeContext("matching", { explicit: ["CO.9"], conversationId: "c1" });
    expect(await run("matching", ctx, "send_whatsapp_text", { user_id: "CO.9", text: "Hola" })).toMatchObject({ status: "sent" });
    expect(kapso.sendText).toHaveBeenCalledTimes(1);
  });
});
