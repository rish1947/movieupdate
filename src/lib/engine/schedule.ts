import { localDate, localMinutes } from "../time";
import type { Snapshot, WatchRule } from "../types";
import { ruleDates, stillWaiting, type ResolvedRule } from "./match";

export type Target = {
  cityId: string; movieId: string; date: string; intervalMinutes: number;
  /** API keys the request may use; null means any. */
  keyIds: string[] | null;
};

const OFF_HOURS = [90, 390]; // 1:30 AM to 6:30 AM
const OFF_HOURS_MINUTES = 30;
const SETTLED_MINUTES = 60;

/** Minutes between checks for one rule. Once everything it waits for is open, only extras remain, so hourly will do. */
export function pollInterval(
  rule: Pick<WatchRule, "poll_interval_minutes" | "midnight_drop_mode">, waiting: boolean, now: Date,
) {
  const base = waiting ? rule.poll_interval_minutes : Math.max(rule.poll_interval_minutes, SETTLED_MINUTES);
  const minutes = localMinutes(now);
  const off = !rule.midnight_drop_mode && minutes >= OFF_HOURS[0] && minutes < OFF_HOURS[1];
  return off ? Math.max(base, OFF_HOURS_MINUTES) : base;
}

/** Searches a day for one movie in one place while waiting for it to open. */
export function searchesPerDay(intervalMinutes: number, midnightDrop: boolean) {
  const off = OFF_HOURS[1] - OFF_HOURS[0];
  const offInterval = midnightDrop ? intervalMinutes : Math.max(intervalMinutes, OFF_HOURS_MINUTES);
  return Math.round((1440 - off) / intervalMinutes + off / offInterval);
}

/**
 * Every movie+date to fetch now, at most once each however many rules want it, most overdue first.
 * The most frequent rule sets the pace. Rules with nothing left to report are left out.
 */
export function dueTargets(
  rules: ResolvedRule[], shows: Snapshot[], lastPolled: Map<string, string>, now: Date,
): Target[] {
  const groups = new Map<string, Target>();
  for (const rule of rules) {
    for (const movieId of rule.movie_ids) {
      for (const date of ruleDates(rule, localDate(now))) {
        const here = shows.filter((s) => s.movie_id === movieId && s.show_date === date);
        const waiting = stillWaiting(rule, here);
        if (!waiting && !rule.notify_on_new_show && !rule.notify_on_status_change) continue;
        const key = `${movieId}|${date}`;
        const intervalMinutes = pollInterval(rule, waiting, now);
        const keyIds = rule.api_key_id ? [rule.api_key_id] : null;
        const group = groups.get(key);
        groups.set(key, group
          ? {
            ...group, intervalMinutes: Math.min(group.intervalMinutes, intervalMinutes),
            keyIds: group.keyIds && keyIds ? [...new Set([...group.keyIds, ...keyIds])].sort() : null,
          }
          : { cityId: rule.city_id, movieId, date, intervalMinutes, keyIds });
      }
    }
  }
  const due: (Target & { overdue: number })[] = [];
  for (const [key, target] of groups) {
    const last = lastPolled.get(key);
    const elapsed = last ? (now.getTime() - Date.parse(last)) / 60_000 : Infinity;
    // A minute of slack, so cron jitter does not skip a whole tick.
    if (elapsed >= target.intervalMinutes - 1) due.push({ ...target, overdue: elapsed / target.intervalMinutes });
  }
  return due.sort((a, b) => b.overdue - a.overdue || a.date.localeCompare(b.date));
}

/** 30 minutes, doubling per repeat up to 6 hours, and never shorter than the source asked for. */
export function cooldownMinutes(consecutive: number, retryAfterSeconds = 0) {
  return Math.max(Math.min(30 * 2 ** (consecutive - 1), 360), Math.ceil(retryAfterSeconds / 60));
}
