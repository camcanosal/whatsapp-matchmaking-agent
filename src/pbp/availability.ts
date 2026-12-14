import { z } from "zod";
import type { PbpClient } from "./client.js";

const SLOT_MINUTES = 60;
const MAX_DAYS_AHEAD = 30;
const DAY_MS = 86_400_000;
const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

const facilitySchema = z.object({ id: z.string(), name: z.string() }).passthrough();
const courtSchema = z.object({ id: z.string(), facility_id: z.string() }).passthrough();
const segmentSchema = z.object({ weekday: z.string(), start_time: z.string(), end_time: z.string() }).passthrough();
const bookingSchema = z
  .object({ court_id: z.string(), status: z.string(), start_time: z.string(), end_time: z.string() })
  .passthrough();

export type SlotQuery = { venue: string; date: string; hour: string };
export type SlotAnswer = { available: boolean } | { error: string };

const strip = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** The three venues under the names players and Play by Point use for them. */
export function venueKey(text: string): "z9" | "z16" | "naranjo" | undefined {
  const t = strip(text);
  if (/\bz(ona)?\s*16\b|cayala|dinamia/.test(t)) return "z16";
  if (/\bz(ona)?\s*9\b/.test(t)) return "z9";
  if (/naranjo/.test(t)) return "naranjo";
  return undefined;
}

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":");
  return Number(h) * 60 + Number(m);
};

function weekdayOf(isoDay: string): (typeof WEEKDAYS)[number] {
  return WEEKDAYS[(new Date(`${isoDay}T00:00:00Z`).getUTCDay() + 6) % 7]!;
}

type Segment = z.infer<typeof segmentSchema>;

/**
 * Whether the venue is open for the whole slot. Play by Point splits a day into shifts (lowtime, primetime) that
 * touch each other, so a slot such as 16:00-17:00 can span two segments: they are merged before checking.
 */
function isOpen(schedule: Segment[], weekday: string, start: number, end: number): boolean {
  const spans = schedule
    .filter((s) => s.weekday === weekday)
    .map((s) => [toMinutes(s.start_time), toMinutes(s.end_time)] as const)
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [from, to] of spans) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged.some(([from, to]) => from <= start && to >= end);
}

/**
 * Whether at least one court of a venue is free for one hour. The answer is a single yes or no: how
 * many courts are free or taken, and anything about other hours, never leaves this function.
 */
export async function slotAvailability(pbp: PbpClient, query: SlotQuery, now: Date = new Date()): Promise<SlotAnswer> {
  const key = venueKey(query.venue);
  if (!key) return { error: "sede desconocida: usa Zona 9, Dinamia Cayala (Zona 16) o El Naranjo" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(query.date) || Number.isNaN(Date.parse(query.date))) return { error: "fecha invalida: usa AAAA-MM-DD" };
  if (!/^([01]\d|2[0-3]):(00|30)$/.test(query.hour)) return { error: "hora invalida: las reservas empiezan en punto o y media (HH:00 o HH:30, reloj de 24 horas)" };
  const today = now.toISOString().slice(0, 10);
  const days = (Date.parse(query.date) - Date.parse(today)) / DAY_MS;
  if (days < 0) return { error: "esa fecha ya paso" };
  if (days > MAX_DAYS_AHEAD) return { error: "solo se consulta hasta 30 dias adelante" };

  const facilities = z.array(facilitySchema).parse(((await pbp.get("/facilities")) as { facilities: unknown }).facilities);
  const facility = facilities.find((f) => venueKey(f.name) === key);
  if (!facility) return { error: "la sede no esta en Play by Point" };

  const start = toMinutes(query.hour);
  const end = start + SLOT_MINUTES;
  const schedule = z
    .array(segmentSchema)
    .parse(((await pbp.get(`/facilities/${facility.id}/schedule`, {}, facility.id)) as { schedule: unknown }).schedule);
  const weekday = weekdayOf(query.date);
  if (!isOpen(schedule, weekday, start, end)) return { available: false };

  const courts = z.array(courtSchema).parse(((await pbp.get("/courts", {}, facility.id)) as { courts: unknown }).courts);
  const courtIds = courts.filter((c) => c.facility_id === facility.id).map((c) => c.id);
  const rows = await pbp.getAll("/bookings", "bookings", { starts_on: query.date, ends_on: query.date }, facility.id);
  const taken = new Set<string>();
  for (const row of rows) {
    const b = bookingSchema.safeParse(row);
    // `open` rows are public games still looking for players: the court is not blocked.
    if (!b.success || b.data.status === "open") continue;
    if (toMinutes(b.data.start_time) < end && toMinutes(b.data.end_time) > start) taken.add(b.data.court_id);
  }
  return { available: courtIds.some((id) => !taken.has(id)) };
}
