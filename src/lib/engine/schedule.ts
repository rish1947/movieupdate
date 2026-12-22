import { daysBetween, localDate, localMinutes } from "../time";
import type { Snapshot, WatchRule } from "../types";
import { ruleDates, ruleMatches } from "./match";

export type Target = { cityId: string; movieId: string; date: string; intervalMinutes: number };

const OFF_HOURS = [90, 390]; // 1:30 AM to 6:30 AM

export function pollInterval(q: { date: string; waiting: boolean; midnightDrop: boolean; now: Date }) {
  const minutes = localMinutes(q.now);
  if (!q.midnightDrop && minutes >= OFF_HOURS[0] && minutes < OFF_HOURS[1]) return 30;
  return q.waiting && daysBetween(localDate(q.now), q.date) <= 3 ? 2 : 10;
}

/**
 * Every movie+date to fetch now, at most once each however many rules want it, most overdue first.
 * `waiting` means at least one rule has no matching show yet for that date.
 */
export function dueTargets(
  rules: WatchRule[], shows: Snapshot[], lastPolled: Map<string, string>, now: Date,
): Target[] {
  const groups = new Map<string, { cityId: string; movieId: string; date: string; rules: WatchRule[] }>();
  for (const rule of rules) {
    for (const movieId of rule.movie_ids) {
      for (const date of ruleDates(rule, localDate(now))) {
        const key = `${movieId}|${date}`;
        const group = groups.get(key) ?? { cityId: rule.city_id, movieId, date, rules: [] };
        group.rules.push(rule);
        groups.set(key, group);
      }
    }
  }
  const due: (Target & { overdue: number })[] = [];
  for (const [key, g] of groups) {
    const here = shows.filter((s) => s.movie_id === g.movieId && s.show_date === g.date);
    const intervalMinutes = pollInterval({
      date: g.date, now,
      waiting: g.rules.some((r) => !here.some((s) => ruleMatches(r, s))),
      midnightDrop: g.rules.some((r) => r.midnight_drop_mode),
    });
    const last = lastPolled.get(key);
    const elapsed = last ? (now.getTime() - Date.parse(last)) / 60_000 : Infinity;
    // Half a minute of slack, so cron jitter does not skip a whole tick.
    if (elapsed >= intervalMinutes - 0.5) {
      due.push({ cityId: g.cityId, movieId: g.movieId, date: g.date, intervalMinutes, overdue: elapsed / intervalMinutes });
    }
  }
  return due.sort((a, b) => b.overdue - a.overdue || a.date.localeCompare(b.date));
}

/** 30 minutes, doubling per repeat up to 6 hours, and never shorter than the source asked for. */
export function cooldownMinutes(consecutive: number, retryAfterSeconds = 0) {
  return Math.max(Math.min(30 * 2 ** (consecutive - 1), 360), Math.ceil(retryAfterSeconds / 60));
}
