import { describe, expect, it } from "vitest";
import { senderContact } from "../src/agent/inbound.js";
import { alertTeam } from "../src/agent/tools-team.js";
import { inboundEventSchema } from "../src/kapso/schemas.js";
import { makeContext } from "./helpers.js";

const bodyOf = (webhook: { mock: { calls: unknown[][] } }) =>
  JSON.parse((webhook.mock.calls[0]?.[1] as { body: string }).body) as { text: string; contact: unknown };

describe("alert_team", () => {
  it("carries the name and phone of the player in the conversation without the model repeating them", async () => {
    const { ctx, webhook } = makeContext("inbound");
    ctx.sender = { name: "Ana Perez", phone: "50240000001" };
    await alertTeam.run(ctx, { reason: "pregunta por precios" });
    expect(bodyOf(webhook).text).toBe("Cupido: pregunta por precios. Contacto: Ana Perez, +50240000001");
  });

  it("uses the contact the model gives when the alert is about someone else, not the sender", async () => {
    const { ctx, webhook } = makeContext("matching");
    ctx.sender = { name: "Quien escribe", phone: "50240000009" };
    await alertTeam.run(ctx, { reason: "no encuentro el contacto de este jugador", contact_name: "Luis Example" });
    const body = bodyOf(webhook);
    expect(body.text).toContain("Contacto: Luis Example (sin número visible");
    expect(body.text).not.toContain("Quien escribe");
    expect(body.contact).toEqual({ name: "Luis Example" });
  });

  it("normalizes a phone the model passes and drops one that is not valid", async () => {
    const good = makeContext("matching");
    await alertTeam.run(good.ctx, { reason: "x", contact_name: "Luis", contact_phone: "+502 4000 0000" });
    expect(bodyOf(good.webhook).text).toContain("Luis, +50240000000");

    const bad = makeContext("matching");
    await alertTeam.run(bad.ctx, { reason: "x", contact_name: "Luis", contact_phone: "abc" });
    expect(bodyOf(bad.webhook).text).not.toContain("abc");
  });

  it("sends only the reason when nobody is on the other side, such as an administrator's chat", async () => {
    const { ctx, webhook } = makeContext("matching");
    await alertTeam.run(ctx, { reason: "falló la hoja" });
    expect(bodyOf(webhook).text).toBe("Cupido: falló la hoja");
  });
});

describe("senderContact", () => {
  const event = (message: Record<string, unknown>, conversation: Record<string, unknown>) =>
    inboundEventSchema.parse({ message: { id: "w1", type: "text", ...message }, conversation });

  it("takes the name and the phone when WhatsApp shows them", () => {
    expect(senderContact(event({ from: "+57 305 3628008" }, { id: "c1", contact_name: "Camilo" }))).toEqual({
      name: "Camilo",
      phone: "573053628008",
    });
  });

  it("falls back to the username and has no phone for a user known only by a business-scoped id", () => {
    expect(senderContact(event({ from: null }, { id: "c1", username: "camilo1708", business_scoped_user_id: "CO.1234567890123456" }))).toEqual({
      name: "camilo1708",
      phone: undefined,
    });
  });
});
