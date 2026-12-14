import { normalizeText } from "../lib/text.js";

// Normalizes the day, time and venue of a match so that different spellings compare as equal.
const WEEKDAY = /lunes|martes|miercoles|jueves|viernes|sabado|domingo/;
const HOUR = /(\d{1,2})(?:\s*[:h.]\s*(\d{2}))?\s*(a\.?\s?m\b|p\.?\s?m\b)?/;

function normalizeDay(value: string): string {
  const text = normalizeText(value);
  return WEEKDAY.exec(text)?.[0] ?? text;
}

/** "19:00", "7:00 p.m.", "19h" and "7 de la noche" all become "19:00". */
export function normalizeHour(value: string): string {
  const text = normalizeText(value);
  const match = HOUR.exec(text);
  if (!match) return text;
  let hour = Number(match[1]);
  const half = match[3]?.[0];
  const afternoon = half === "p" || (!half && /tarde|noche/.test(text));
  if (afternoon && hour < 12) hour += 12;
  if (half === "a" && hour === 12) hour = 0;
  return `${String(hour).padStart(2, "0")}:${match[2] ?? "00"}`;
}

export const normalizeVenue = (value: string): string => normalizeText(value.replace(/\([^)]*\)/g, ""));

export type Slot = { dia: string; hora: string; sede: string };

export const slotKey = (slot: Slot): string => `${normalizeDay(slot.dia)}|${normalizeHour(slot.hora)}|${normalizeVenue(slot.sede)}`;
