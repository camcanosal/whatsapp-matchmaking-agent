import { describe, expect, it } from "vitest";
import { executeTool, toolsFor } from "../src/agent/tools.js";
import { makeContext, SHEET_HEADER } from "./helpers.js";

const PHONE = "50240009999";
const DATA = { name: "Luis Prueba", days: ["lunes", "miercoles"], blocks: ["noche"], venues: ["zona 9"], category: "Caballeros 3ª" };

const run = async (ctx: ReturnType<typeof makeContext>["ctx"], name: string, input: unknown) =>
  JSON.parse(await executeTool(ctx, toolsFor("inbound"), name, input)) as Record<string, unknown>;

const newPlayer = (rows: string[][] = [SHEET_HEADER]) =>
  makeContext("inbound", { rows, explicit: [PHONE], sender: { name: "Luis", phone: PHONE } });

describe("registering a new player", () => {
  it("saves the row with the sender's own phone when every datum was given", async () => {
    const { ctx } = newPlayer();
    expect(await run(ctx, "register_signup", { ...DATA, email: "luis@example.com" })).toEqual({ status: "registered" });
    const append = ctx.services.sheets.appendRow as unknown as { mock: { calls: string[][][] } };
    const row = append.mock.calls[0]![2]!;
    expect(row.slice(1)).toEqual(["Luis Prueba", "Lunes, Miércoles", "Noche", "Zona 9", "Caballeros 3ª", `+${PHONE}`, "luis@example.com"]);
  });

  it("saves nothing when a datum is missing or invalid", async () => {
    const { ctx } = newPlayer();
    const { category: _c, ...withoutCategory } = DATA;
    expect(await run(ctx, "register_signup", withoutCategory)).toHaveProperty("error");
    expect(await run(ctx, "register_signup", { ...DATA, days: [] })).toMatchObject({ status: "refused" });
    expect(await run(ctx, "register_signup", { ...DATA, venues: ["Mixco"] })).toMatchObject({ status: "refused" });
    expect(ctx.services.sheets.appendRow).not.toHaveBeenCalled();
  });

  it("does not add someone who is already in the sheet", async () => {
    const rows = [SHEET_HEADER, ["1/1", "Luis", "Lunes", "Noche", "Zona 9", "Caballeros 3ª", `+${PHONE}`]];
    const { ctx } = newPlayer(rows);
    expect(await run(ctx, "signup_status", {})).toEqual({ registered: true, canRegister: true });
    expect(await run(ctx, "register_signup", DATA)).toEqual({ status: "already_registered" });
    expect(ctx.services.sheets.appendRow).not.toHaveBeenCalled();
  });

  it("reports a new player and refuses when WhatsApp shows no phone", async () => {
    expect(await run(newPlayer().ctx, "signup_status", {})).toEqual({ registered: false, canRegister: true });
    const { ctx } = makeContext("inbound", { explicit: ["CO.1"], sender: { name: "Luis" } });
    expect(await run(ctx, "register_signup", DATA)).toMatchObject({ status: "refused" });
    expect(ctx.services.sheets.appendRow).not.toHaveBeenCalled();
  });
});
