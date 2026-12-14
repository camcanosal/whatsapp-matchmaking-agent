import { describe, expect, it, vi } from "vitest";
import { describeAlert, TeamNotifier } from "../src/notify/team.js";
import { ALERT_TEMPLATE, WhatsappTeamChannel, type AlertKapso } from "../src/notify/whatsapp-channel.js";

const PHONE = "50256310897";

type FakeKapso = { sendText: ReturnType<typeof vi.fn>; sendTemplate: ReturnType<typeof vi.fn>; getTemplateStatus: ReturnType<typeof vi.fn>; listMessages: ReturnType<typeof vi.fn> };

const fakeKapso = (overrides: Partial<FakeKapso> = {}): FakeKapso => ({
  sendText: vi.fn().mockResolvedValue({ ok: true, messageId: "wamid.text" }),
  sendTemplate: vi.fn().mockResolvedValue({ ok: true, messageId: "wamid.template" }),
  getTemplateStatus: vi.fn().mockResolvedValue("APPROVED"),
  // By default the person wrote to the number a moment ago, so free text is allowed.
  listMessages: vi.fn().mockResolvedValue([{ id: "m", direction: "inbound", text: "hola", phone: PHONE, at: new Date().toISOString() }]),
  ...overrides,
});

const channelWith = (
  kapso: FakeKapso,
  opts: { sendMode?: "dry-run" | "allowlist" | "live"; allowed?: string[]; recipients?: string[]; now?: () => number } = {},
) =>
  new WhatsappTeamChannel({
    kapso: kapso as unknown as AlertKapso,
    recipients: opts.recipients ?? [PHONE],
    sendMode: opts.sendMode ?? "live",
    allowedRecipients: opts.allowed ?? [],
    ...(opts.now ? { now: opts.now } : {}),
  });

const alert = (reason = "un jugador confirmó un partido") => ({ reason, contact: undefined, detail: describeAlert(reason) });

describe("WhatsappTeamChannel", () => {
  it("sends free text first, inside the 24-hour window", async () => {
    const kapso = fakeKapso();
    expect(await channelWith(kapso).send(alert())).toBe("delivered");
    expect(kapso.sendText).toHaveBeenCalledWith({ kind: "phone", digits: PHONE }, "Aviso de Sofia Padel Arena: un jugador confirmó un partido");
    expect(kapso.sendTemplate).not.toHaveBeenCalled();
  });

  it("goes straight to the template when the person has not written in 24 hours", async () => {
    const old = new Date(Date.now() - 25 * 3_600_000).toISOString();
    const kapso = fakeKapso({ listMessages: vi.fn().mockResolvedValue([{ id: "m", direction: "inbound", text: "hola", phone: PHONE, at: old }]) });
    expect(await channelWith(kapso).send(alert())).toBe("delivered");
    expect(kapso.sendText).not.toHaveBeenCalled();
    expect(kapso.sendTemplate).toHaveBeenCalledTimes(1);
  });

  it("falls back to the approved template when WhatsApp refuses the free text", async () => {
    const kapso = fakeKapso({ sendText: vi.fn().mockResolvedValue({ ok: false, code: "422", message: "fuera de ventana" }) });
    expect(await channelWith(kapso).send(alert())).toBe("delivered");
    expect(kapso.sendTemplate).toHaveBeenCalledWith(
      { kind: "phone", digits: PHONE },
      { name: ALERT_TEMPLATE, language: "es", params: { motivo: "un jugador confirmó un partido" } },
    );
  });

  it("reports a failure when the free text is refused and the template is not approved", async () => {
    const kapso = fakeKapso({
      sendText: vi.fn().mockResolvedValue({ ok: false, code: "422", message: "x" }),
      getTemplateStatus: vi.fn().mockResolvedValue("PENDING"),
    });
    expect(await channelWith(kapso).send(alert())).toBe("failed");
    expect(kapso.sendTemplate).not.toHaveBeenCalled();
  });

  it("keeps line breaks out of the template variable", async () => {
    const kapso = fakeKapso({ sendText: vi.fn().mockResolvedValue({ ok: false, code: "422", message: "x" }) });
    await channelWith(kapso).send({ reason: "a", contact: undefined, detail: "a\n\n   b" });
    const params = (kapso.sendTemplate.mock.calls[0]?.[1] as { params: { motivo: string } }).params;
    expect(params.motivo).toBe("a b");
  });

  it("does not send anything in dry-run and only to allowed recipients in allowlist", async () => {
    const dry = fakeKapso();
    expect(await channelWith(dry, { sendMode: "dry-run" }).send(alert())).toBe("not_configured");
    expect(dry.sendText).not.toHaveBeenCalled();

    const blocked = fakeKapso();
    expect(await channelWith(blocked, { sendMode: "allowlist", allowed: ["otro"] }).send(alert())).toBe("not_configured");
    expect(blocked.sendText).not.toHaveBeenCalled();

    const allowed = fakeKapso();
    expect(await channelWith(allowed, { sendMode: "allowlist", allowed: [PHONE] }).send(alert())).toBe("delivered");
  });

  it("addresses a user id as such", async () => {
    const kapso = fakeKapso({
      listMessages: vi.fn().mockResolvedValue([{ id: "m", direction: "inbound", text: "hola", userId: "CO.1234567890123456", at: new Date().toISOString() }]),
    });
    await channelWith(kapso, { recipients: ["CO.1234567890123456"] }).send(alert());
    expect(kapso.sendText).toHaveBeenCalledWith({ kind: "bsuid", id: "CO.1234567890123456" }, expect.any(String));
  });

  it("says nothing when nobody is configured", async () => {
    expect(await channelWith(fakeKapso(), { recipients: [] }).send(alert())).toBe("not_configured");
  });

  it("does not repeat the same alert to the same person within 15 minutes, but sends it later or if it differs", async () => {
    const kapso = fakeKapso();
    let now = 1_000_000;
    const channel = channelWith(kapso, { now: () => now });
    await channel.send(alert("aviso uno"));
    await channel.send(alert("aviso uno"));
    expect(kapso.sendText).toHaveBeenCalledTimes(1);
    await channel.send(alert("aviso dos"));
    expect(kapso.sendText).toHaveBeenCalledTimes(2);
    now += 16 * 60_000;
    await channel.send(alert("aviso uno"));
    expect(kapso.sendText).toHaveBeenCalledTimes(3);
  });

  it("stops at 20 alerts per hour per person", async () => {
    const kapso = fakeKapso();
    const channel = channelWith(kapso, { now: () => 5_000_000 });
    for (let i = 0; i < 25; i += 1) await channel.send(alert(`aviso ${i}`));
    expect(kapso.sendText).toHaveBeenCalledTimes(20);
  });

  it("never throws when Kapso is unreachable", async () => {
    const kapso = fakeKapso({ sendText: vi.fn().mockRejectedValue(new Error("red")), getTemplateStatus: vi.fn().mockRejectedValue(new Error("red")) });
    expect(await channelWith(kapso).send(alert())).toBe("failed");
  });
});

describe("describeAlert", () => {
  it("says the reason and whom to reach", () => {
    expect(describeAlert("no encuentro el contacto de este jugador.", { name: "Luis Example", phone: "50240000000" })).toBe(
      "no encuentro el contacto de este jugador. Contacto: Luis Example, +50240000000",
    );
  });

  it("gives the phone alone, or the name with a hint when WhatsApp shows no number", () => {
    expect(describeAlert("pide armar partidos", { phone: "573053628008" })).toBe("pide armar partidos. Contacto: +573053628008");
    expect(describeAlert("pide armar partidos", { name: "Ana" })).toBe("pide armar partidos. Contacto: Ana (sin número visible; respóndele desde Kapso)");
  });

  it("is the reason alone with nobody to reach, and never shows a conversation id", () => {
    expect(describeAlert("fallo de envío")).toBe("fallo de envío");
    expect(describeAlert("fallo de envío", {})).toBe("fallo de envío");
  });
});

describe("TeamNotifier with channels", () => {
  it("delivers through WhatsApp and the webhook, and is delivered if either arrives", async () => {
    const kapso = fakeKapso();
    const webhook = vi.fn().mockResolvedValue({ ok: false });
    const team = new TeamNotifier({ url: "https://hooks.example.test/x", fetchFn: webhook, channels: [channelWith(kapso)] });
    expect(await team.send("hay que revisar una conversación", { name: "Ana", phone: "50240000000" })).toBe("delivered");
    expect(webhook).toHaveBeenCalledOnce();
    const body = JSON.parse((webhook.mock.calls[0]?.[1] as { body: string }).body) as Record<string, unknown>;
    expect(body).toEqual({
      text: "Cupido: hay que revisar una conversación. Contacto: Ana, +50240000000",
      reason: "hay que revisar una conversación",
      contact: { name: "Ana", phone: "50240000000" },
    });
    expect(kapso.sendText).toHaveBeenCalledWith(
      { kind: "phone", digits: PHONE },
      "Aviso de Sofia Padel Arena: hay que revisar una conversación. Contacto: Ana, +50240000000",
    );
  });

  it("is not_configured with no webhook and no channel, and keeps user ids out of the reason", async () => {
    expect(await new TeamNotifier({ url: undefined }).send("x")).toBe("not_configured");
    const kapso = fakeKapso();
    const team = new TeamNotifier({ url: undefined, channels: [channelWith(kapso)] });
    await team.send("escribió CO.1234567890123456 de nuevo");
    const text = kapso.sendText.mock.calls[0]?.[1] as string;
    expect(text).toContain("escribió [oculto] de nuevo");
    expect(text).not.toContain("CO.123");
  });
});
