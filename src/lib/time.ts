import type { TimeSlot } from "./types";

/** All show dates and off-hours are India time; this offset has no daylight saving. */
export const TIME_ZONE = "Asia/Kolkata";
const OFFSET_MS = 5.5 * 3_600_000;

const shifted = (now: Date) => new Date(now.getTime() + OFFSET_MS);

/** YYYY-MM-DD in India */
export const localDate = (now: Date) => shifted(now).toISOString().slice(0, 10);

/** Minutes since midnight in India */
export const localMinutes = (now: Date) => shifted(now).getUTCHours() * 60 + shifted(now).getUTCMinutes();

export function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export const showStart = (date: string, time: string) => new Date(`${date}T${time.slice(0, 5)}:00+05:30`);

export function timeSlot(time: string): TimeSlot {
  const hour = Number(time.slice(0, 2));
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 16) return "matinee";
  if (hour >= 16 && hour < 20) return "evening";
  return "night";
}

export function formatTime(time: string) {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export const formatDate = (date: string) =>
  new Intl.DateTimeFormat("en-IN", {
    weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

export const formatTimestamp = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", {
    day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: TIME_ZONE,
  }).format(new Date(iso));
