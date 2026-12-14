import { z } from "zod";
import { slotAvailability } from "../pbp/availability.js";
import { MAX_AVAILABILITY_CHECKS_PER_RUN, type RunContext } from "./context.js";
import { defineTool } from "./tool-types.js";

type SlotInput = { venue: string; date: string; hour: string };

export const checkSlotAvailability = defineTool({
  name: "check_slot_availability",
  description:
    "Says only yes or no: whether the venue has a court free for one hour starting on the hour or half hour on a given day. Use it when a player asks about one specific venue, day and hour. It returns { available: true|false } and nothing more: never say how many courts are free, never offer or list other hours, and never describe how busy a venue is. If the player has not said venue, day and hour, ask for them first. It cannot be called more than a few times per conversation.",
  schema: z.object({
    venue: z.string().describe("Zona 9, Dinamia Cayala (Zona 16) or El Naranjo"),
    date: z.string().describe("Day as YYYY-MM-DD, in Guatemala time"),
    hour: z.string().describe("Start of the one-hour slot as HH:00 or HH:30, 24-hour clock (reservations start on the hour or half hour)"),
  }),
  run: async (ctx: RunContext, input: SlotInput) => {
    if (ctx.availabilityChecks >= MAX_AVAILABILITY_CHECKS_PER_RUN) {
      return { error: "limite de consultas de disponibilidad alcanzado: pide a la persona que reserve en la app o con la sede" };
    }
    ctx.availabilityChecks += 1;
    return slotAvailability(ctx.services.pbp, input);
  },
});
