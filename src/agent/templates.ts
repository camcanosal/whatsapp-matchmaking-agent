import { z } from "zod";

/** Approved WhatsApp templates used by Cupido, with the variables each one requires. */
export const TEMPLATES = {
  cupido_propuesta_partido: z.object({
    nombre: z.string(), dia: z.string(), hora: z.string(), sede: z.string(), categoria: z.string(), jugadores: z.string(),
  }),
  cupido_partido_confirmado: z.object({ nombre: z.string(), dia: z.string(), hora: z.string(), sede: z.string() }),
  cupido_partido_no_completado: z.object({ nombre: z.string(), dia: z.string(), hora: z.string(), sede: z.string() }),
  cupido_aviso_gerencia: z.object({
    jugador: z.string(), dia: z.string(), hora: z.string(), sede: z.string(), categoria: z.string(),
  }),
  /** Alert to the team outside the 24-hour window; one variable, the reason, as plain text. */
  cupido_aviso_equipo_v2: z.object({ motivo: z.string() }),
} as const;

export type TemplateName = keyof typeof TEMPLATES;

export const PLAYER_TEMPLATES = [
  "cupido_propuesta_partido",
  "cupido_partido_confirmado",
  "cupido_partido_no_completado",
] as const;

export const TEMPLATE_LANGUAGE = "es";
