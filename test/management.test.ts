import { describe, expect, it, vi } from "vitest";
import { executeTool, toolsFor } from "../src/agent/tools.js";
import { addDays, guatemalaDate } from "../src/lib/date.js";
import { memoryPersistence } from "../src/state/persistence.js";
import { StateStore } from "../src/state/store.js";
import { fakeKapso, makeContext } from "./helpers.js";

const ANA = "50240000001";
const BEA = "50240000002";
const MATCH = { dia: "Lunes", hora: "19:00", sede: "Zona 9" };
const TOMORROW = addDays(guatemalaDate(), 1);

type Context = ReturnType<typeof makeContext>["ctx"];

const run = async (ctx: Context, name: string, input: unknown) =>
  JSON.parse(await executeTool(ctx, toolsFor(ctx.kind), name, input)) as Record<string, unknown>;

const invite = (store: StateStore, phone: string, nombre: string, matchDate = TOMORROW) =>
  store.addProposal(phone, { ...MATCH, matchDate, categoria: "Damas 2ª", nombre });

/** A store where Ana and Bea were invited to the same match. */
function invitedStore(now?: () => number): StateStore {
  const store = new StateStore(memoryPersistence(), now);
  invite(store, ANA, "Ana");
  invite(store, BEA, "Bea");
  return store;
}

describe("court management notice", () => {
  it("is built from the proposal that was sent, not from what the model writes", async () => {
    const { ctx, kapso } = makeContext("inbound", { explicit: [ANA], store: invitedStore() });
    const input = { dia: "lunes", hora: "7:00 p.m.", sede: "zona 9", jugador: "Otra", categoria: "Caballeros 1ª" };
    expect(await run(ctx, "notify_management", input)).toMatchObject({ status: "sent" });
    expect(kapso.sendTemplate.mock.calls[0]?.[0]).toEqual({ kind: "phone", digits: "50240000000" });
    expect(kapso.sendTemplate.mock.calls[0]?.[1]).toMatchObject({
      name: "cupido_aviso_gerencia",
      params: { ...MATCH, jugador: "Ana", categoria: "Damas 2ª" },
    });
  });

  it("is refused for a sender who was never invited, or to another match", async () => {
    const store = invitedStore();
    const stranger = makeContext("inbound", { explicit: ["50249999999"], store });
    expect(await run(stranger.ctx, "notify_management", MATCH)).toMatchObject({ status: "refused" });
    const ana = makeContext("inbound", { explicit: [ANA], store });
    expect(await run(ana.ctx, "notify_management", { ...MATCH, hora: "20:00" })).toMatchObject({ status: "refused" });
    // In a player conversation the phone given by the model is ignored.
    expect(await run(stranger.ctx, "notify_management", { ...MATCH, phone: ANA })).toMatchObject({ status: "refused" });
    expect(stranger.kapso.sendTemplate).not.toHaveBeenCalled();
    expect(ana.kapso.sendTemplate).not.toHaveBeenCalled();
  });

  it("goes out once per match, however the time is written and even when two players confirm at once", async () => {
    const store = invitedStore();
    const kapso = fakeKapso();
    const ana = makeContext("inbound", { explicit: [ANA], store, kapso });
    const bea = makeContext("inbound", { explicit: [BEA], store, kapso });
    const both = await Promise.all([run(ana.ctx, "notify_management", MATCH), run(bea.ctx, "notify_management", MATCH)]);
    expect(both.map((r) => r.status).sort()).toEqual(["refused", "sent"]);
    for (const hora of ["19h", "7pm", "19:00 hrs"]) {
      expect(await run(ana.ctx, "notify_management", { ...MATCH, hora })).toMatchObject({ status: "refused" });
    }
    expect(kapso.sendTemplate).toHaveBeenCalledTimes(1);
  });

  it("goes out again for next week's match, even a few days later", async () => {
    let now = Date.now();
    const store = invitedStore(() => now);
    const { ctx, kapso } = makeContext("inbound", { explicit: [ANA], store });
    expect(await run(ctx, "notify_management", MATCH)).toMatchObject({ status: "sent" });
    now += 6 * 86_400_000;
    invite(store, ANA, "Ana", addDays(TOMORROW, 7));
    expect(await run(ctx, "notify_management", MATCH)).toMatchObject({ status: "sent" });
    expect(kapso.sendTemplate).toHaveBeenCalledTimes(2);
  });

  it("can be retried when the delivery failed", async () => {
    const getMessageStatus = vi.fn().mockResolvedValueOnce("failed").mockResolvedValue("sent");
    const { ctx } = makeContext("inbound", { explicit: [ANA], store: invitedStore(), kapso: fakeKapso({ getMessageStatus }) });
    expect(await run(ctx, "notify_management", MATCH)).toMatchObject({ status: "failed" });
    expect(await run(ctx, "notify_management", MATCH)).toMatchObject({ status: "sent" });
  });

  it("works from a matching run for the player the team points at", async () => {
    const { ctx } = makeContext("matching", { store: invitedStore() });
    expect(await run(ctx, "notify_management", MATCH)).toMatchObject({ status: "refused" });
    expect(await run(ctx, "notify_management", { ...MATCH, phone: ANA })).toMatchObject({ status: "sent" });
  });
});

describe("match proposals", () => {
  const proposal = {
    template: "cupido_propuesta_partido",
    phone: ANA,
    match_date: TOMORROW,
    params: { nombre: "Ana", ...MATCH, categoria: "Damas 2ª", jugadores: "Ana, Bea, Cami, Dani" },
  };

  it("remembers the match once sent, so the player can confirm it", async () => {
    const { ctx } = makeContext("matching", { explicit: [ANA] });
    await run(ctx, "send_whatsapp_template", proposal);
    expect(ctx.services.store.upcomingMatches([ANA])).toMatchObject([{ nombre: "Ana", match: { matchDate: TOMORROW } }]);
  });

  it("forgets a proposal that did not go out and records none in dry-run", async () => {
    const sendTemplate = vi.fn().mockResolvedValue({ ok: false, code: "131000", message: "x" });
    const failed = makeContext("matching", { explicit: [ANA], kapso: fakeKapso({ sendTemplate }) });
    await run(failed.ctx, "send_whatsapp_template", proposal);
    const dry = makeContext("matching", { explicit: [ANA], config: { SEND_MODE: "dry-run" } });
    await run(dry.ctx, "send_whatsapp_template", proposal);
    expect(failed.ctx.services.store.upcomingMatches([ANA])).toEqual([]);
    expect(dry.ctx.services.store.upcomingMatches([ANA])).toEqual([]);
  });

  it("needs a valid date and cannot be started from a player conversation", async () => {
    const matching = makeContext("matching", { explicit: [ANA] });
    for (const match_date of [undefined, "lunes", "2000-01-01", addDays(TOMORROW, 60)]) {
      expect(await run(matching.ctx, "send_whatsapp_template", { ...proposal, match_date })).toMatchObject({ status: "refused" });
    }
    const inbound = makeContext("inbound", { explicit: [ANA] });
    expect(await run(inbound.ctx, "send_whatsapp_template", proposal)).toMatchObject({ status: "refused" });
    expect(inbound.kapso.sendTemplate).not.toHaveBeenCalled();
  });
});
