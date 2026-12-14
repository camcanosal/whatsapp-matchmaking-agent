import { normalizeText } from "../lib/text.js";
import type { RunContext } from "./context.js";

// Deliberately narrow: "categoría baja" or "no me escriban más tarde" must not unsubscribe anyone.
// Other wordings are caught by the model, which has the register_opt_out tool.
const OPT_OUT_PATTERNS = [
  /^(por favor )?(stop|baja)( por favor| gracias)?$/,
  /\b(darme|dame|denme|deme|darnos) de baja\b/,
  /\bno (quiero|deseo) (recibir )?(mas )?(sus )?mensajes\b/,
  /\bno me (escriban|manden|envien|escribas|mandes|envies) (mas mensajes|mensajes|mas(?! (tarde|temprano|de)\b))\b/,
];

export function isOptOutRequest(text: string): boolean {
  const plain = normalizeText(text.replace(/[^\p{L}\p{N}\s]/gu, " "));
  return OPT_OUT_PATTERNS.some((pattern) => pattern.test(plain));
}

/** Blocks every future message to these keys. A sender who just asked may get one confirmation. */
export async function registerOptOut(ctx: RunContext, keys: string[]): Promise<void> {
  if (!ctx.services.store.optOut(keys)) return;
  if (ctx.kind === "inbound") ctx.farewellPending = true;
  await ctx.services.team.send("un contacto pidió no recibir más mensajes", ctx.sender);
}
