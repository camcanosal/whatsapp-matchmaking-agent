const DAY_MS = 86_400_000;
// en-CA prints dates as YYYY-MM-DD.
const guatemala = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" });

/** The calendar day in Guatemala, as YYYY-MM-DD. */
export const guatemalaDate = (at: number = Date.now()): string => guatemala.format(at);

const toIsoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const parseDay = (isoDay: string): number => Date.parse(`${isoDay}T00:00:00Z`);

export const addDays = (isoDay: string, days: number): string => toIsoDay(parseDay(isoDay) + days * DAY_MS);

/** True for an existing calendar day written as YYYY-MM-DD. */
export function isRealDay(value: string): boolean {
  const ms = parseDay(value);
  return !Number.isNaN(ms) && toIsoDay(ms) === value;
}
