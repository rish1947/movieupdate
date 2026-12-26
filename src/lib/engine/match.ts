import { addDays, timeSlot } from "../time";
import type { Snapshot, Theater, WatchRule } from "../types";

/** How far ahead an "any upcoming date" rule looks, today included. */
export const ANY_DATE_DAYS = 7;

export function ruleDates(rule: WatchRule, today: string): string[] {
  return rule.target_dates.length
    ? rule.target_dates.filter((d) => d >= today)
    : Array.from({ length: ANY_DATE_DAYS }, (_, i) => addDays(today, i));
}

/** A rule with its theater names and radius turned into theater ids. */
export type ResolvedRule = WatchRule & {
  /** The rule waits until each of these groups has a match. An empty group never does. */
  wanted?: string[][];
};

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const coreWords = (s: string) =>
  s.toLowerCase()
    .replace(/\b(4k|2k|3d|rgb|dolby|atmos|dts|laser|imax|cinemas?|theatres?|theaters?|cineplex|multiplex|miniplex|screen|payyanur|payyannur|kannur|thrissur|kochi)\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .trim();

function theaterNameMatches(a: string, b: string) {
  const pa = plain(a);
  const pb = plain(b);
  if (!pa || !pb) return false;
  if (pa.includes(pb) || pb.includes(pa)) return true;
  const ca = coreWords(a);
  const cb = coreWords(b);
  return ca.length >= 4 && cb.length >= 4 && (ca.includes(cb) || cb.includes(ca));
}

export function resolveRule(rule: WatchRule, theaters: Theater[]): ResolvedRule {
  if (rule.mode === "city_wide") return rule;
  const local = theaters.filter((t) => t.city_id === rule.city_id);
  if (rule.mode === "nearest_theaters") {
    // A theater whose distance is unknown is kept: an extra alert beats a missed one.
    const near = local.filter((t) => t.distance_km == null || t.distance_km <= rule.radius_km);
    return { ...rule, theater_ids: near.map((t) => t.id), wanted: [[]] };
  }
  const byId = new Map(local.map((t) => [t.id, t]));
  const expandedIds = rule.theater_ids.map((id) => {
    const picked = byId.get(id);
    if (!picked) return [id];
    const siblings = local.filter((t) => t.id === id || theaterNameMatches(picked.name, t.name)).map((t) => t.id);
    return siblings.length ? siblings : [id];
  });
  const named = (rule.theater_queries ?? []).map((q) => local.filter((t) => plain(t.name).includes(plain(q))).map((t) => t.id));
  return {
    ...rule, theater_ids: [...new Set([...expandedIds.flat(), ...named.flat()])],
    wanted: [...expandedIds, ...named],
  };
}

/** Whether the rule still has something to wait for among these shows, all of one movie and date. */
export function stillWaiting(rule: ResolvedRule, shows: Snapshot[]) {
  const open = shows.filter((s) => ruleMatches(rule, s));
  if (rule.mode === "city_wide") return !open.length;
  const wanted = rule.wanted ?? rule.theater_ids.map((id) => [id]);
  return wanted.some((group) => !open.some((s) => group.includes(s.theater_id)));
}

export function ruleMatches(rule: WatchRule, show: Snapshot): boolean {
  return (
    rule.movie_ids.includes(show.movie_id) &&
    (rule.target_dates.length === 0 || rule.target_dates.includes(show.show_date)) &&
    (rule.mode === "city_wide" || rule.theater_ids.includes(show.theater_id)) &&
    (rule.preferred_time_slots.length === 0 || rule.preferred_time_slots.includes(timeSlot(show.show_time))) &&
    (rule.preferred_formats.length === 0 ||
      rule.preferred_formats.some((f) => (show.format.trim() || "2D").toUpperCase().includes(f)))
  );
}
