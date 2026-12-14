import { z } from "zod";

const matchSchema = z.object({
  /** Date, time, venue and category: what makes it one match. */
  id: z.string(),
  matchDate: z.string(),
  dia: z.string(),
  hora: z.string(),
  sede: z.string(),
  categoria: z.string(),
  /** Recipient key of every player the proposal was sent to. */
  players: z.record(z.string(), z.object({ nombre: z.string(), sentAt: z.number() })),
});

export const stateSchema = z.object({
  version: z.literal(1),
  /** Dedupe key of a sent message to the time it was sent. */
  sends: z.record(z.string(), z.number()),
  /** Recipient key of everyone who asked for no more messages, to the time they asked. */
  optOuts: z.record(z.string(), z.number()),
  matches: z.array(matchSchema),
});

export type State = z.infer<typeof stateSchema>;
export type Match = z.infer<typeof matchSchema>;

export const emptyState = (): State => ({ version: 1, sends: {}, optOuts: {}, matches: [] });
