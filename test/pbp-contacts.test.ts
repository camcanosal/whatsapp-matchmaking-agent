import { describe, expect, it, vi } from "vitest";
import { normalizeText } from "../src/lib/text.js";
import { withPbpContacts } from "../src/pbp/contacts.js";
import type { PbpClient } from "../src/pbp/client.js";
import { parseSignups } from "../src/sheets/signups.js";
import { SHEET_HEADER } from "./helpers.js";

const sheetRow = (name: string, phone = ""): string[] => ["1/1/2026", name, "Lunes", "Noche (17:00 – 22:00)", "Zona 9", "Damas 2ª", phone, ""];

const signupsOf = (...rows: string[][]) => parseSignups([SHEET_HEADER, ...rows]);

type Customer = { id: string; name: string; phone: string | null; email?: string };

/** A fake Play by Point: the first facility answers /customers, the others reject it like the real API does. */
const fakePbp = (customers: Customer[]) => {
  const get = vi.fn(async (path: string, params: Record<string, string | undefined> = {}, facilityId?: string) => {
    if (path === "/facilities") return { facilities: [{ id: "f1" }, { id: "f2" }] };
    if (facilityId !== "f1") throw new Error("Play by Point respondio 422 en /customers");
    const q = normalizeText(params.q ?? "");
    return { customers: customers.filter((c) => normalizeText(c.name).includes(q)) };
  });
  return { pbp: { get } as unknown as PbpClient, get };
};

describe("withPbpContacts", () => {
  it("fills the phone of a player the sheet has none for, from the exact name in Play by Point", async () => {
    const { pbp } = fakePbp([{ id: "1", name: "Luis Example", phone: "+502 4000 0000", email: "luis@mail.com" }]);
    const [signup] = await withPbpContacts(pbp, signupsOf(sheetRow("Luis Example")));
    expect(signup?.contact).toMatchObject({ phone: "50240000000", source: "play-by-point", email: "luis@mail.com", pbpLookup: "found" });
  });

  it("matches names without caring about case or accents", async () => {
    const { pbp } = fakePbp([{ id: "1", name: "José Pérez", phone: "4000 0000" }]);
    const [signup] = await withPbpContacts(pbp, signupsOf(sheetRow("jose perez")));
    expect(signup?.contact.phone).toBe("50240000000");
  });

  it("keeps the phone the player wrote in the form and does not call Play by Point for them", async () => {
    const { pbp, get } = fakePbp([]);
    const [signup] = await withPbpContacts(pbp, signupsOf(sheetRow("Ana Perez", "4000 1111")));
    expect(signup?.contact).toMatchObject({ phone: "50240001111", source: "form" });
    expect(get).not.toHaveBeenCalled();
  });

  it("leaves the contact empty when nobody has exactly that name", async () => {
    const { pbp } = fakePbp([{ id: "1", name: "Luis Example Gomez", phone: "4000 0000" }]);
    const [signup] = await withPbpContacts(pbp, signupsOf(sheetRow("Luis Example")));
    expect(signup?.contact).toMatchObject({ phone: undefined, source: "none", pbpLookup: "not_found" });
  });

  it("does not choose between two different people with the same name", async () => {
    const { pbp } = fakePbp([
      { id: "1", name: "Luis Example", phone: "4000 0000" },
      { id: "2", name: "Luis Example", phone: "4000 9999" },
    ]);
    const [signup] = await withPbpContacts(pbp, signupsOf(sheetRow("Luis Example")));
    expect(signup?.contact).toMatchObject({ phone: undefined, pbpLookup: "ambiguous" });
  });

  it("accepts a duplicated customer record that carries the same phone", async () => {
    const { pbp } = fakePbp([
      { id: "1", name: "Luis Example", phone: "4000 0000" },
      { id: "2", name: "Luis Example", phone: "+502 4000 0000" },
    ]);
    const [signup] = await withPbpContacts(pbp, signupsOf(sheetRow("Luis Example")));
    expect(signup?.contact.phone).toBe("50240000000");
  });

  it("does not guess when Play by Point cannot be reached", async () => {
    const pbp = { get: vi.fn().mockRejectedValue(new Error("down")) } as unknown as PbpClient;
    const [signup] = await withPbpContacts(pbp, signupsOf(sheetRow("Luis Example")));
    expect(signup?.contact).toMatchObject({ phone: undefined, pbpLookup: "unavailable" });
  });
});
