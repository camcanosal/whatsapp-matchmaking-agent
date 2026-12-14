import { describe, expect, it, vi } from "vitest";
import { executeTool, toolsFor } from "../src/agent/tools.js";
import { KapsoClient } from "../src/kapso/client.js";
import { fakeKapso, makeContext } from "./helpers.js";

const message = (text: string, phone: string | undefined, userId?: string) => ({
  id: text,
  direction: "inbound",
  status: "read",
  text,
  at: "t",
  phone,
  userId,
  contactName: "Alguien",
});

const history = () =>
  fakeKapso({
    listMessages: vi.fn().mockResolvedValue([message("mío", "50240000001"), message("ajeno", "50240000002"), message("sin dueño", undefined)]),
  });

const read = async (ctx: ReturnType<typeof makeContext>["ctx"], input: unknown) =>
  JSON.parse(await executeTool(ctx, toolsFor(ctx.kind), "read_conversation", input)) as { messages: Record<string, unknown>[] };

describe("read_conversation", () => {
  it("ignores the conversation the model asks for and returns only the sender's messages", async () => {
    const { ctx, kapso } = makeContext("inbound", { explicit: ["50240000001"], conversationId: "mine", kapso: history() });
    const out = await read(ctx, { conversation_id: "someone-else", limit: 20 });
    expect(kapso.listMessages).toHaveBeenCalledWith({ conversationId: "mine", limit: 20 });
    expect(out.messages.map((m) => m.text)).toEqual(["mío"]);
  });

  it("still filters by sender when the event has no conversation id", async () => {
    const { ctx } = makeContext("inbound", { explicit: ["50240000001"], kapso: history() });
    expect((await read(ctx, {})).messages.map((m) => m.text)).toEqual(["mío"]);
  });

  it("says who wrote each message in a matching run", async () => {
    const { ctx, kapso } = makeContext("matching", { kapso: history() });
    const out = await read(ctx, { direction: "inbound", limit: 100 });
    expect(kapso.listMessages).toHaveBeenCalledWith({ direction: "inbound", limit: 100 });
    expect(out.messages[1]).toMatchObject({ text: "ajeno", phone: "50240000002", contact_name: "Alguien" });
  });
});

describe("KapsoClient.listMessages", () => {
  it("takes the other party from the sender or the recipient of each message", async () => {
    const data = [
      { id: "1", from: "50240000001", from_user_id: "GT.1", kapso: { direction: "inbound", content: "Confirmo", contact_name: "Ana" } },
      { id: "2", to: "50240000002", kapso: { direction: "outbound" } },
      { id: "3", from: null, kapso: { direction: "inbound", phone_number: "+50240000003" } },
    ];
    const fetchFn = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data }) });
    const client = new KapsoClient({ apiKey: "k", phoneNumberId: "1", fetchFn });
    expect(await client.listMessages({ limit: 5, direction: "inbound" })).toMatchObject([
      { phone: "50240000001", userId: "GT.1", contactName: "Ana" },
      { phone: "50240000002", userId: undefined },
      { phone: "50240000003" },
    ]);
    expect(String(fetchFn.mock.calls[0]?.[0])).toContain("direction=inbound");
  });
});
