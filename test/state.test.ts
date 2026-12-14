import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { TeamNotifier } from "../src/notify/team.js";
import { filePersistence } from "../src/state/persistence.js";
import { normalizeHour, slotKey } from "../src/state/slot.js";
import { StateStore } from "../src/state/store.js";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "cupido-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

const fileStore = (now?: () => number) => new StateStore(filePersistence(join(directory, "data", "state.json")), now);

describe("state file", () => {
  it("keeps sends, opt-outs and proposals across a restart", () => {
    const first = fileStore();
    first.recordSend("key");
    first.optOut(["50240000001"]);
    first.addProposal("50240000002", { matchDate: "2099-01-05", dia: "Lunes", hora: "19:00", sede: "Zona 9", categoria: "Damas 2ª", nombre: "Bea" });
    const restarted = fileStore();
    expect(restarted.sentWithin("key", 48)).toBe(true);
    expect(restarted.isOptedOut(["50240000001"])).toBe(true);
    expect(restarted.upcomingMatches(["50240000002"])).toHaveLength(1);
  });

  it("prunes old sends and never forgets an opt-out", () => {
    let now = 0;
    const store = fileStore(() => now);
    store.recordSend("old");
    store.optOut(["50240000001"]);
    now = 365 * 86_400_000;
    store.recordSend("new");
    expect(store.sentWithin("old", 24 * 1000)).toBe(false);
    expect(store.isOptedOut(["50240000001"])).toBe(true);
  });

  it("refuses to start over when the file is damaged", () => {
    const path = join(directory, "state.json");
    writeFileSync(path, "{not json");
    expect(() => new StateStore(filePersistence(path)).verify()).toThrow();
  });
});

describe("slot normalization", () => {
  it("reads the usual ways of writing a time", () => {
    for (const text of ["19:00", "7:00 pm", "7:00 p. m.", "19h", "19:00 hrs", "7 de la noche"]) expect(normalizeHour(text)).toBe("19:00");
    expect(normalizeHour("12 am")).toBe("00:00");
    expect(normalizeHour("7:00 de la mañana")).toBe("07:00");
  });

  it("compares day and venue ignoring accents and extra detail", () => {
    expect(slotKey({ dia: "Miércoles 3", hora: "7pm", sede: "Dinamia Cayalá (Zona 16)" })).toBe(
      slotKey({ dia: "miercoles", hora: "19:00", sede: "Dinamia Cayala" }),
    );
  });
});

describe("TeamNotifier", () => {
  it("posts the reason and whom to reach, without user ids", async () => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: true });
    const notifier = new TeamNotifier({ url: "https://hooks.example.test/x", fetchFn });
    expect(await notifier.send("no encuentro el contacto (GT.123456)", { name: "Ana Perez", phone: "50240000001" })).toBe("delivered");
    const body = String((fetchFn.mock.calls[0]?.[1] as { body: string }).body);
    expect(body).toContain("Ana Perez");
    expect(body).toContain("+50240000001");
    expect(body).not.toContain("GT.123456");
  });

  it("reports when the team could not be reached, without throwing", async () => {
    expect(await new TeamNotifier({ url: undefined }).send("x")).toBe("not_configured");
    const down = vi.fn().mockRejectedValue(new Error("down"));
    expect(await new TeamNotifier({ url: "https://hooks.example.test/x", fetchFn: down }).send("x")).toBe("failed");
  });
});

describe("configuration", () => {
  const env = {
    ANTHROPIC_API_KEY: "test-anthropic-key",
    PBP_API_KEY: "test-pbp-key-123",
    KAPSO_API_KEY: "test-kapso-key-123",
    KAPSO_PHONE_NUMBER_ID: "123456",
    KAPSO_WEBHOOK_SECRET: "a-long-shared-secret-value",
    GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "bot@example.com", private_key: "x".repeat(60) }),
    SIGNUP_SHEET_ID: "sheet-id-123456",
    MGMT_PHONE: "40000000",
  };

  it("normalizes the allowlist like every recipient and rejects an unreadable entry", () => {
    expect(loadConfig({ ...env, ALLOWED_RECIPIENTS: "+502 4000-0001, GT.123" }).ALLOWED_RECIPIENTS).toEqual(["50240000001", "GT.123"]);
    expect(() => loadConfig({ ...env, ALLOWED_RECIPIENTS: "ana" })).toThrow("ALLOWED_RECIPIENTS");
  });

  it("defaults the state file and treats an empty webhook as not configured", () => {
    expect(loadConfig({ ...env, TEAM_WEBHOOK_URL: "" })).toMatchObject({ STATE_FILE: "data/state.json", TEAM_WEBHOOK_URL: undefined });
    expect(() => loadConfig({ ...env, TEAM_WEBHOOK_URL: "not-a-url" })).toThrow("TEAM_WEBHOOK_URL");
  });
});
