import { describe, expect, it } from "vitest";
import { parseSignups } from "../src/sheets/signups.js";
import { SHEET_HEADER } from "./helpers.js";

const HEADER = ["Timestamp", "Nombre", "Dias", "Horario", "Sedes", "Categoria", "Tel", "Email", "Tel PBP", "Email PBP", "Nota"];

const row = (overrides: Record<number, string> = {}): string[] => {
  const base = ["1/1/2026", "Ana Perez", "Lunes, Martes", "Noche 17:00–22:00", "Zona 9", "Damas 2ª", "4000 0000", "ana@mail.com", "", "", ""];
  return base.map((value, index) => overrides[index] ?? value);
};

describe("sheet columns", () => {
  it("accepts the titles of the form, with or without the Play by Point ones", () => {
    expect(parseSignups([SHEET_HEADER, row()])).toHaveLength(1);
    expect(parseSignups([HEADER, row()])).toHaveLength(1);
    expect(parseSignups([])).toEqual([]);
  });

  it("stops when a column was moved or inserted, naming it", () => {
    const moved = [...HEADER];
    [moved[6], moved[7]] = [moved[7]!, moved[6]!];
    expect(() => parseSignups([moved, row()])).toThrow('columna G deberia ser "Teléfono"');
    expect(() => parseSignups([["Timestamp", "Nivel", ...HEADER.slice(1)], row()])).toThrow("columna B");
  });
});

describe("Play by Point columns", () => {
  it("reads the real sheet, where column I is a note and there are no Play by Point phone or email columns", () => {
    const header = [...SHEET_HEADER, "Nota PBP"];
    const [signup] = parseSignups([header, [...row().slice(0, 8), "POR CONFIRMAR"]]);
    expect(signup).toMatchObject({ name: "Ana Perez", contact: { phone: "50240000000", source: "form" }, needsContactVerification: true });
  });

  it("finds the team columns by title in any order", () => {
    const header = [...SHEET_HEADER, "Nota", "Correo PBP", "Celular PBP"];
    const [signup] = parseSignups([header, [...row().slice(0, 6), "", "", "POR CONFIRMAR", "pbp@mail.com", "4000 2222"]]);
    expect(signup?.contact).toMatchObject({ phone: "50240002222", source: "play-by-point", email: "pbp@mail.com" });
    expect(signup?.needsContactVerification).toBe(true);
  });
});

describe("parseSignups", () => {
  it("skips the header and builds a signup with a normalized phone", () => {
    const [signup] = parseSignups([HEADER, row()]);
    expect(signup).toMatchObject({
      id: 2,
      name: "Ana Perez",
      days: ["Lunes", "Martes"],
      venues: ["Zona 9"],
      category: "Damas 2ª",
      contact: { phone: "50240000000", source: "form", email: "ana@mail.com" },
      missing: [],
    });
  });

  it("falls back to the Play by Point phone for older rows", () => {
    const [signup] = parseSignups([HEADER, row({ 6: "", 7: "", 8: "4000 1111", 9: "pbp@mail.com", 10: "POR CONFIRMAR" })]);
    expect(signup?.contact).toMatchObject({ phone: "50240001111", source: "play-by-point", email: "pbp@mail.com" });
    expect(signup?.needsContactVerification).toBe(true);
  });

  it("flags players without contact and incomplete signups", () => {
    const [signup] = parseSignups([HEADER, row({ 5: "", 6: "", 8: "" })]);
    expect(signup?.contact.source).toBe("none");
    expect(signup?.missing).toEqual(["categoria"]);
  });

  it("does not guess an ambiguous phone", () => {
    const [signup] = parseSignups([HEADER, row({ 6: "300123456" })]);
    expect(signup?.contact).toMatchObject({ phone: undefined, phoneIssue: "ambiguous" });
  });

  it("keeps only the most recent row of a repeated name", () => {
    const signups = parseSignups([HEADER, row({ 5: "Damas 3ª" }), row({ 0: "2/1/2026", 5: "Damas 1ª" }), row({ 1: "Otra Persona" })]);
    expect(signups).toHaveLength(2);
    expect(signups.find((s) => s.name === "Ana Perez")?.category).toBe("Damas 1ª");
  });
});
