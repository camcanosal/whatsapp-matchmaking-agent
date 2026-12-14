import { describe, expect, it, vi } from "vitest";
import { executeTool, toolsFor } from "../src/agent/tools.js";
import { slotAvailability, venueKey } from "../src/pbp/availability.js";
import type { PbpClient } from "../src/pbp/client.js";
import { makeContext } from "./helpers.js";

const Z9 = { id: "f9", name: "Padel Arena Z9" };
const Z16 = { id: "f16", name: "Padel Arena Z16" };
const courts = [
  { id: "c1", facility_id: "f9" },
  { id: "c2", facility_id: "f9" },
  { id: "c3", facility_id: "f16" },
];
// 2099-01-05 is a Monday.
const schedule = [{ weekday: "monday", start_time: "06:00", end_time: "22:00" }];
const booking = (court: string, start: string, end: string, status = "booked") => ({ court_id: court, status, start_time: start, end_time: end });

const fakePbp = (bookings: unknown[], segments: unknown[] = schedule) =>
  ({
    get: vi.fn(async (path: string) => {
      if (path === "/facilities") return { facilities: [Z9, Z16] };
      if (path.endsWith("/schedule")) return { schedule: segments };
      if (path === "/courts") return { courts };
      throw new Error(`ruta inesperada ${path}`);
    }),
    getAll: vi.fn(async () => bookings),
  }) as unknown as PbpClient;

const ask = (pbp: PbpClient, venue = "Zona 9", hour = "19:00", date = "2099-01-05") =>
  slotAvailability(pbp, { venue, date, hour }, new Date("2098-12-30T12:00:00Z"));

describe("venueKey", () => {
  it("reads the names players use for the three venues", () => {
    expect(venueKey("Zona 9")).toBe("z9");
    expect(venueKey("Padel Arena Z9")).toBe("z9");
    expect(venueKey("Dinamia Cayalá (Zona 16)")).toBe("z16");
    expect(venueKey("Padel Arena Z16")).toBe("z16");
    expect(venueKey("El Naranjo")).toBe("naranjo");
    expect(venueKey("Mixco")).toBeUndefined();
  });
});

describe("slotAvailability", () => {
  it("says yes when one court is free, even if another is taken", async () => {
    expect(await ask(fakePbp([booking("c1", "19:00", "20:00")]))).toEqual({ available: true });
  });

  it("says no when every court of the venue is taken, and a booking overlapping the hour counts", async () => {
    const full = fakePbp([booking("c1", "18:30", "19:30"), booking("c2", "19:00", "21:00")]);
    expect(await ask(full)).toEqual({ available: false });
  });

  it("does not count other hours, other venues or open public games", async () => {
    const pbp = fakePbp([booking("c1", "20:00", "21:00"), booking("c2", "19:00", "20:00", "open"), booking("c3", "19:00", "20:00")]);
    expect(await ask(pbp)).toEqual({ available: true });
  });

  it("treats touching Play by Point shifts as one opening period", async () => {
    const shifts = [
      { weekday: "monday", start_time: "09:00", end_time: "16:30" },
      { weekday: "monday", start_time: "16:30", end_time: "23:00" },
    ];
    expect(await ask(fakePbp([], shifts), "Zona 9", "16:00")).toEqual({ available: true });
    const gap = [
      { weekday: "monday", start_time: "09:00", end_time: "16:00" },
      { weekday: "monday", start_time: "17:00", end_time: "23:00" },
    ];
    expect(await ask(fakePbp([], gap), "Zona 9", "16:00")).toEqual({ available: false });
  });

  it("checks slots that start on the half hour and rejects other minutes", async () => {
    const full = fakePbp([booking("c1", "19:30", "20:30"), booking("c2", "19:30", "20:30")]);
    expect(await ask(full, "Zona 9", "19:30")).toEqual({ available: false });
    expect(await ask(full, "Zona 9", "18:30")).toEqual({ available: true });
    expect(await ask(full, "Zona 9", "19:15")).toMatchObject({ error: expect.stringContaining("HH:30") });
  });

  it("says no outside opening hours and never reveals counts", async () => {
    expect(await ask(fakePbp([]), "Zona 9", "23:00")).toEqual({ available: false });
    expect(Object.keys((await ask(fakePbp([]))) as object)).toEqual(["available"]);
  });

  it("explains what is wrong with the question instead of guessing", async () => {
    expect(await ask(fakePbp([]), "Mixco")).toMatchObject({ error: expect.stringContaining("sede") });
    expect(await ask(fakePbp([]), "Zona 9", "7pm")).toMatchObject({ error: expect.stringContaining("hora") });
    expect(await ask(fakePbp([]), "Zona 9", "19:00", "2098-01-01")).toMatchObject({ error: expect.stringContaining("paso") });
    expect(await ask(fakePbp([]), "Zona 9", "19:00", "2099-06-01")).toMatchObject({ error: expect.stringContaining("30") });
  });
});

describe("check_slot_availability tool", () => {
  it("is available to players, answers yes or no and stops after three checks", async () => {
    const { ctx } = makeContext("inbound");
    expect(toolsFor("inbound").map((t) => t.name)).toContain("check_slot_availability");
    expect(toolsFor("inbound").map((t) => t.name)).not.toContain("get_valley_slots");
    ctx.services.pbp = fakePbp([]);
    const tools = toolsFor("inbound");
    const input = { venue: "Zona 9", date: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), hour: "19:00" };
    for (let i = 0; i < 3; i += 1) {
      const out = JSON.parse(await executeTool(ctx, tools, "check_slot_availability", input)) as Record<string, unknown>;
      expect(Object.keys(out)).not.toContain("count");
    }
    const refused = JSON.parse(await executeTool(ctx, tools, "check_slot_availability", input)) as { error?: string };
    expect(refused.error).toContain("limite");
  });
});
