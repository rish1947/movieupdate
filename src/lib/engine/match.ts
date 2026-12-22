import { addDays, timeSlot } from "../time";
import type { Snapshot, WatchRule } from "../types";

/** How far ahead an "any upcoming date" rule looks, today included. */
export const ANY_DATE_DAYS = 7;

export function ruleDates(rule: WatchRule, today: string): string[] {
  return rule.target_dates.length
    ? rule.target_dates.filter((d) => d >= today)
    : Array.from({ length: ANY_DATE_DAYS }, (_, i) => addDays(today, i));
}

export function ruleMatches(rule: WatchRule, show: Snapshot): boolean {
  return (
    rule.movie_ids.includes(show.movie_id) &&
    (rule.target_dates.length === 0 || rule.target_dates.includes(show.show_date)) &&
    (rule.mode === "city_wide" || rule.theater_ids.includes(show.theater_id)) &&
    (rule.preferred_time_slots.length === 0 || rule.preferred_time_slots.includes(timeSlot(show.show_time))) &&
    (rule.preferred_formats.length === 0 ||
      rule.preferred_formats.some((f) => show.format.toUpperCase().includes(f)))
  );
}
