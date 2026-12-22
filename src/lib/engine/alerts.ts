import { localDate, showStart } from "../time";
import type { BookingEvent, Snapshot, WatchRule } from "../types";
import { ruleDates, ruleMatches } from "./match";

export type PlannedAlert = {
  rule: WatchRule;
  kind: "open" | "new_show" | "status_change";
  movieId: string;
  date: string;
  shows: Snapshot[];
  /** Dedupe keys this alert uses up. */
  keys: string[];
  eventId: string | null;
};

/**
 * Decide what to send. "Open" alerts come from current state, not from events, so a rule made
 * after bookings opened still gets one, and a crashed run is simply picked up by the next.
 */
export function planAlerts(
  rules: WatchRule[], shows: Snapshot[], events: BookingEvent[], sent: Set<string>, now: Date,
): PlannedAlert[] {
  const alerts: PlannedAlert[] = [];
  const upcoming = shows.filter((s) => s.is_listed && showStart(s.show_date, s.show_time) > now);

  for (const rule of rules) {
    const eventKey = (e: BookingEvent) => `${rule.id}:event:${e.id}`;
    for (const movieId of rule.movie_ids) {
      for (const date of ruleDates(rule, localDate(now))) {
        const matching = upcoming.filter(
          (s) => s.movie_id === movieId && s.show_date === date && ruleMatches(rule, s),
        );
        if (!matching.length) continue;
        const fresh = events.filter(
          (e) =>
            e.movie_id === movieId && e.show_date === date && !sent.has(eventKey(e)) &&
            Date.parse(e.detected_at) >= Date.parse(rule.created_at),
        );

        const justOpened = new Set<string>();
        if (rule.notify_on_open) {
          const keyFor = (theaterId: string) =>
            rule.mode === "city_wide"
              ? `${rule.id}:open:${movieId}:${date}`
              : `${rule.id}:open:${movieId}:${date}:${theaterId}`;
          const opened = matching.filter((s) => !sent.has(keyFor(s.theater_id)));
          if (opened.length) {
            for (const s of opened) justOpened.add(s.theater_id);
            const covered = fresh.filter((e) => justOpened.has(e.theater_id));
            alerts.push({
              rule, kind: "open", movieId, date, shows: opened,
              keys: [...new Set([...opened.map((s) => keyFor(s.theater_id)), ...covered.map(eventKey)])],
              eventId: covered.find((e) => e.event_type === "booking_opened")?.id ?? null,
            });
          }
        }

        const rest = fresh.filter((e) => !justOpened.has(e.theater_id));
        const plan = (kind: "new_show" | "status_change", wanted: BookingEvent[]) => {
          const hits = wanted
            .map((e) => ({
              e,
              shows: matching.filter((s) => (e.showtime_id ? s.id === e.showtime_id : s.theater_id === e.theater_id)),
            }))
            .filter((h) => h.shows.length);
          if (!hits.length) return;
          alerts.push({
            rule, kind, movieId, date, eventId: hits[0].e.id,
            shows: [...new Set(hits.flatMap((h) => h.shows))], keys: hits.map((h) => eventKey(h.e)),
          });
        };
        if (rule.notify_on_new_show) {
          // City-wide rules get one "open" alert; later theaters arrive as new shows.
          plan("new_show", rest.filter(
            (e) => e.event_type === "new_show" || (rule.mode === "city_wide" && e.event_type === "booking_opened"),
          ));
        }
        if (rule.notify_on_status_change) plan("status_change", rest.filter((e) => e.event_type === "status_change"));
      }
    }
  }
  return alerts;
}
