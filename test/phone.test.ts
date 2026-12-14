import { describe, expect, it } from "vitest";
import { isBsuid, normalizePhone, resolveRecipient } from "../src/lib/phone.js";

describe("normalizePhone", () => {
  it("adds 502 to exactly 8 digits", () => {
    expect(normalizePhone("4000 0000")).toEqual({ ok: true, digits: "50240000000" });
    expect(normalizePhone("(4000) 00-00")).toEqual({ ok: true, digits: "50240000000" });
  });

  it("keeps numbers that already have a country code", () => {
    expect(normalizePhone("+502 4000 0000")).toEqual({ ok: true, digits: "50240000000" });
    expect(normalizePhone("00502 4000 0000")).toEqual({ ok: true, digits: "50240000000" });
    expect(normalizePhone("50240000000")).toEqual({ ok: true, digits: "50240000000" });
    expect(normalizePhone("+57 300 123 4567")).toEqual({ ok: true, digits: "573001234567" });
  });

  it("never guesses a country for ambiguous lengths", () => {
    expect(normalizePhone("300123456")).toEqual({ ok: false, reason: "ambiguous" });
    expect(normalizePhone("3001234567")).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("rejects numbers that are too short, too long or not numeric", () => {
    expect(normalizePhone("1234")).toEqual({ ok: false, reason: "invalid" });
    expect(normalizePhone("1234567890123456")).toEqual({ ok: false, reason: "invalid" });
    expect(normalizePhone("40x00 0897")).toEqual({ ok: false, reason: "invalid" });
    expect(normalizePhone("+4000000")).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("recipients", () => {
  it("recognizes a complete business-scoped user id", () => {
    expect(isBsuid("CO.1234567890123456")).toBe(true);
    expect(isBsuid("1234567890123456")).toBe(false);
  });

  it("prefers the complete user id and refuses a stripped one", () => {
    expect(resolveRecipient({ user_id: "CO.1234567890123456", phone: "40000000" })).toEqual({
      ok: true,
      recipient: { kind: "bsuid", id: "CO.1234567890123456" },
    });
    expect(resolveRecipient({ user_id: "1234567890123456" })).toEqual({ ok: false, reason: "invalid" });
  });

  it("falls back to the normalized phone", () => {
    expect(resolveRecipient({ phone: "40000000" })).toEqual({ ok: true, recipient: { kind: "phone", digits: "50240000000" } });
    expect(resolveRecipient({})).toEqual({ ok: false, reason: "missing" });
  });
});
