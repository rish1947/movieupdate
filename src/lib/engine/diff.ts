import type { BookingEvent, Snapshot, Status } from "../types";

export type IncomingShow = {
  id: string; theater_id: string; external_id: string; show_time: string;
  format: string; language: string | null; status: Status; booking_url: string | null;
};
export type NewEvent = Omit<BookingEvent, "id" | "movie_id" | "show_date" | "detected_at">;

/**
 * Compare one movie+date fetch with everything ever seen for it.
 * `previous` must include unlisted shows, so a show that vanishes and returns is not "new".
 */
export function diffShowtimes(
  previous: Snapshot[], incoming: Omit<IncomingShow, "id">[], isFirstPoll: boolean,
  newId: () => string = () => crypto.randomUUID(),
): { shows: IncomingShow[]; events: NewEvent[] } {
  const key = (s: { theater_id: string; external_id: string }) => `${s.theater_id}|${s.external_id}`;
  const known = new Map(previous.map((s) => [key(s), s]));
  const openTheaters = new Set(previous.map((s) => s.theater_id));
  const opening = new Set<string>();
  const shows = new Map<string, IncomingShow>();
  const events: NewEvent[] = [];

  for (const show of incoming) {
    if (shows.has(key(show))) continue;
    const before = known.get(key(show));
    const row = { ...show, id: before?.id ?? newId() };
    shows.set(key(show), row);
    const base = { theater_id: show.theater_id, previous_status: null, new_status: show.status, is_baseline: false };

    if (before) {
      if (before.availability_status !== show.status) {
        events.push({
          ...base, showtime_id: row.id, event_type: "status_change", show_time: show.show_time,
          previous_status: before.availability_status,
        });
      }
    } else if (openTheaters.has(show.theater_id)) {
      events.push({ ...base, showtime_id: row.id, event_type: "new_show", show_time: show.show_time });
    } else if (!opening.has(show.theater_id)) {
      opening.add(show.theater_id);
      events.push({
        ...base, showtime_id: null, event_type: "booking_opened", show_time: null, new_status: null,
        is_baseline: isFirstPoll,
      });
    }
  }
  return { shows: [...shows.values()], events };
}
