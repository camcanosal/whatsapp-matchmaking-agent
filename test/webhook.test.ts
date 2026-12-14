import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { senderKeys } from "../src/agent/inbound.js";
import { explainRejected, extractEvents, isAuthentic, SeenMessages } from "../src/webhook.js";

const SECRET = "a-long-shared-secret-value";
const body = JSON.stringify({ message: { id: "wamid.1", from_user_id: "CO.123", text: { body: "Hola" } }, conversation: { id: "c1" } });

describe("isAuthentic", () => {
  it("accepts a valid HMAC signature", () => {
    const signature = createHmac("sha256", SECRET).update(body).digest("hex");
    expect(isAuthentic(body, { "x-webhook-signature": signature }, SECRET)).toBe(true);
  });

  it("rejects a wrong signature or a tampered body", () => {
    const signature = createHmac("sha256", SECRET).update(body).digest("hex");
    expect(isAuthentic(body, { "x-webhook-signature": "00".repeat(32) }, SECRET)).toBe(false);
    expect(isAuthentic(`${body} `, { "x-webhook-signature": signature }, SECRET)).toBe(false);
  });

  it("accepts the shared secret header and rejects a missing one", () => {
    expect(isAuthentic(body, { "x-webhook-secret": SECRET }, SECRET)).toBe(true);
    expect(isAuthentic(body, { "x-webhook-secret": "nope" }, SECRET)).toBe(false);
    expect(isAuthentic(body, {}, SECRET)).toBe(false);
  });
});

describe("extractEvents", () => {
  it("reads a single event, a data wrapper and a batch", () => {
    const event = JSON.parse(body) as unknown;
    expect(extractEvents(event)).toHaveLength(1);
    expect(extractEvents({ data: event })).toHaveLength(1);
    expect(extractEvents({ data: [event, event] })).toHaveLength(2);
    expect(extractEvents([event, { other: true }])).toHaveLength(1);
  });

  it("ignores payloads that are not messages", () => {
    expect(extractEvents({ hello: "world" })).toEqual([]);
    expect(extractEvents("nope")).toEqual([]);
  });
});

describe("SeenMessages", () => {
  it("answers a retried delivery only once", () => {
    const seen = new SeenMessages();
    expect(seen.firstTime("wamid.1")).toBe(true);
    expect(seen.firstTime("wamid.1")).toBe(false);
    expect(seen.firstTime(undefined)).toBe(true);
  });
});

describe("explainRejected", () => {
  it("reports field names and schema problems but never the content", () => {
    const report = explainRejected({ event: "x", data: { message: { id: 5, text: { body: "secreto" } } } });
    expect(report.keys).toEqual(["event", "data"]);
    expect(report.candidates).toBe(1);
    expect(report.issues).toEqual(["message.id:invalid_type"]);
    expect(JSON.stringify(report)).not.toContain("secreto");
  });

  it("reports no candidates for a delivery without a message", () => {
    expect(explainRejected({ hello: "world" })).toEqual({ keys: ["hello"], candidates: 0, issues: [] });
    expect(explainRejected("nope")).toEqual({ keys: [], candidates: 0, issues: [] });
  });
});

describe("a sender known only by a business-scoped user id", () => {
  const delivery = {
    message: { id: "wamid.2", from: null, from_user_id: null, type: "text", text: { body: "Hola" } },
    conversation: { id: "c2", username: "alguien", business_scoped_user_id: "CO.1234567890123456" },
    phone_number_id: "1",
    is_new_conversation: false,
  };

  it("is accepted and identified by the user id", () => {
    const events = extractEvents(delivery);
    expect(events).toHaveLength(1);
    expect(senderKeys(events[0]!)).toEqual(["CO.1234567890123456"]);
  });
});
