import { z, type ZodType } from "zod";
import type { RunContext } from "./context.js";

export type Tool<T = unknown> = {
  name: string;
  description: string;
  schema: ZodType<T>;
  run: (ctx: RunContext, input: T) => Promise<unknown>;
};

/** Erases the input type so tools with different inputs can live in one list. */
export const defineTool = <T>(tool: Tool<T>): Tool => tool as unknown as Tool;

/** Input fields of the tools that point at one person. */
export const addressing = {
  phone: z.string().optional().describe("Phone number as it appears in the sheet or as the team gave it; the tool normalizes it"),
  user_id: z.string().optional().describe("Complete business-scoped user id such as CO.123456, exactly as received, with the prefix"),
};

export type Addressed = { phone?: string | undefined; user_id?: string | undefined };

export const refuseAddress = (reason: string) => ({ status: "refused", reason: `destinatario no valido (${reason})` });
