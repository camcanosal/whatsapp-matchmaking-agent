import { z } from "zod";
import type { PbpClient } from "./client.js";

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
// /bookings rejects any window wider than 30 days.
const MAX_RANGE_DAYS = 30;
const DAY_MS = 86_400_000;

const facilitySchema = z.object({ id: z.string(), name: z.string() }).passthrough();
const courtSchema = z.object({ facility_id: z.string() }).passthrough();
const segmentSchema = z.object({ weekday: z.string(), start_time: z.string(), end_time: z.string(), shift: z.string() });
const bookingSchema = z
  .object({ status: z.string(), date: z.string(), start_time: z.string(), end_time: z.string() })
  .passthrough();

export type ValleySlot = {
  venue: string;
  weekday: string;
  hour: string;
  shift: string;
  occupancyPct: number;
};

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":");
  return Number(h) * 60 + Number(m);
};

const pct = (part: number, whole: number): number => (whole ? Math.round((part / whole) * 1000) / 10 : 0);

const isoDate = (d: Date): string => d.toISOString().slice(0, 10);

function weekdayOf(isoDay: string): (typeof WEEKDAYS)[number] {
  const index = (new Date(`${isoDay}T00:00:00Z`).getUTCDay() + 6) % 7;
  return WEEKDAYS[index]!;
}

function* chunks(start: Date, end: Date): Generator<[string, string]> {
  let a = start.getTime();
  while (a <= end.getTime()) {
    const b = Math.min(a + (MAX_RANGE_DAYS - 1) * DAY_MS, end.getTime());
    yield [isoDate(new Date(a)), isoDate(new Date(b))];
    a = b + DAY_MS;
  }
}

/**
 * Occupancy per venue, weekday and hour over the last `days` days. Cupido only uses it
 * internally to pick low-occupancy slots; it is never shown to players.
 */
export async function lowOccupancySlots(pbp: PbpClient, days = 28, now: Date = new Date()): Promise<ValleySlot[]> {
  const end = new Date(now.getTime() - DAY_MS);
  const start = new Date(end.getTime() - (days - 1) * DAY_MS);
  const facilities = z.array(facilitySchema).parse(((await pbp.get("/facilities")) as { facilities: unknown }).facilities);
  const courts = z.array(courtSchema).parse(((await pbp.get("/courts")) as { courts: unknown }).courts);
  const slots: ValleySlot[] = [];

  for (const facility of facilities) {
    const courtCount = courts.filter((c) => c.facility_id === facility.id).length;
    const schedule = z
      .array(segmentSchema)
      .parse(((await pbp.get(`/facilities/${facility.id}/schedule`, {}, facility.id)) as { schedule: unknown }).schedule);

    const booked = new Map<string, number>();
    for (const [from, to] of chunks(start, end)) {
      const rows = await pbp.getAll("/bookings", "bookings", { starts_on: from, ends_on: to }, facility.id);
      for (const row of rows) {
        const b = bookingSchema.safeParse(row);
        // `open` slots are unfilled public games, not demand.
        if (!b.success || b.data.status === "open") continue;
        const s = toMinutes(b.data.start_time);
        const e = toMinutes(b.data.end_time);
        for (let block = s - (s % 60); block < e; block += 60) {
          const key = `${weekdayOf(b.data.date)}|${block}`;
          booked.set(key, (booked.get(key) ?? 0) + Math.min(e, block + 60) - Math.max(s, block));
        }
      }
    }

    for (const weekday of WEEKDAYS) {
      let weeks = 0;
      for (let t = start.getTime(); t <= end.getTime(); t += DAY_MS) if (weekdayOf(isoDate(new Date(t))) === weekday) weeks += 1;
      if (!weeks) continue;
      for (const seg of schedule.filter((x) => x.weekday === weekday)) {
        const s = toMinutes(seg.start_time);
        const e = toMinutes(seg.end_time);
        for (let block = s - (s % 60); block < e; block += 60) {
          const capacity = (Math.min(e, block + 60) - Math.max(s, block)) * courtCount * weeks;
          if (capacity <= 0) continue;
          slots.push({
            venue: facility.name,
            weekday,
            hour: `${String(Math.floor(block / 60)).padStart(2, "0")}:00`,
            shift: seg.shift,
            occupancyPct: pct(booked.get(`${weekday}|${block}`) ?? 0, capacity),
          });
        }
      }
    }
  }
  return slots.sort((a, b) => a.occupancyPct - b.occupancyPct);
}
