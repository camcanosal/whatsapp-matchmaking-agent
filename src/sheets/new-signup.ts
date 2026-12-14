import { z } from "zod";
import { normalizeText } from "../lib/text.js";

export const DAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"] as const;
export const BLOCKS = ["Mañana", "Tarde", "Noche"] as const;
export const VENUES = ["Zona 9", "Dinamia Cayala (Zona 16)", "El Naranjo"] as const;
const CATEGORY = /^(Caballeros [1-6]ª|Damas [1-3]ª)$/;

const pick = <T extends string>(options: readonly T[]) =>
  z.array(z.string()).min(1).transform((values, ctx) => {
    const found = values.map((v) => options.find((o) => normalizeText(o) === normalizeText(v)));
    if (found.some((f) => f === undefined)) {
      ctx.addIssue({ code: "custom", message: `valores validos: ${options.join(", ")}` });
      return z.NEVER;
    }
    return [...new Set(found as T[])];
  });

/** Every datum the form asks for; a player who does not give all of them is not saved. */
export const newSignupSchema = z.object({
  name: z.string().trim().min(3).max(100),
  days: pick(DAYS),
  blocks: pick(BLOCKS),
  venues: pick(VENUES),
  category: z.string().trim().regex(CATEGORY, "categoria valida: Caballeros 1ª a 6ª o Damas 1ª a 3ª"),
  email: z.email().optional(),
});

export type NewSignup = z.infer<typeof newSignupSchema>;

const pad = (n: number) => String(n).padStart(2, "0");

/** Timestamp as the form writes it (d/M/yyyy H:mm:ss), in Guatemala time. */
function formTimestamp(now: Date): string {
  const gt = new Date(now.getTime() - 6 * 60 * 60 * 1000);
  return `${gt.getUTCDate()}/${gt.getUTCMonth() + 1}/${gt.getUTCFullYear()} ${gt.getUTCHours()}:${pad(gt.getUTCMinutes())}:${pad(gt.getUTCSeconds())}`;
}

/** The row in the order of the form columns A to H. */
export function signupRow(signup: NewSignup, phoneDigits: string, now = new Date()): string[] {
  return [
    formTimestamp(now),
    signup.name,
    signup.days.join(", "),
    signup.blocks.join(", "),
    signup.venues.join(", "),
    signup.category,
    `+${phoneDigits}`,
    signup.email ?? "",
  ];
}
