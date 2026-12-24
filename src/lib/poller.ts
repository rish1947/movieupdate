import type { SupabaseClient } from "@supabase/supabase-js";
import { isCoolingDown, startCooldown, upsertTheaters } from "./catalog";
import { planAlerts, type PlannedAlert } from "./engine/alerts";
import { diffShowtimes } from "./engine/diff";
import { resolveRule, type ResolvedRule } from "./engine/match";
import { dueTargets, type Target } from "./engine/schedule";
import type { AlertPayload } from "./notify/message";
import { drainOutbox, usableChannels, type Settings } from "./notify/send";
import { monthKey } from "./providers/keys";
import { ProviderBlockedError, QuotaError, type ShowtimeProvider } from "./providers/types";
import { fetchAll, must } from "./supabase/admin";
import { formatTimestamp, localDate } from "./time";
import type { BookingEvent, Channel, City, Movie, Snapshot, Theater, WatchRule } from "./types";

// Netlify stops scheduled functions at 30 seconds, so leave room to send alerts.
const FETCH_BUDGET_MS = 12_000;
const TOTAL_BUDGET_MS = 24_000;
const EVENT_WINDOW_MS = 2 * 3_600_000;
const ERRORS_BEFORE_COOLDOWN = 3;

export type PollSummary = {
  skipped?: "locked"; paused?: boolean; checked: number; events: number; alerts: number; sent: number; failed: number;
  errors: string[];
};

export async function runPoll(
  db: SupabaseClient, provider: ShowtimeProvider, clock: () => Date = () => new Date(),
): Promise<PollSummary> {
  const started = Date.now();
  const summary: PollSummary = { checked: 0, events: 0, alerts: 0, sent: 0, failed: 0, errors: [] };
  const locked = await must<boolean>(db.rpc("acquire_poll_lock", { p_provider: provider.name, p_seconds: 60 }));
  if (!locked) return { ...summary, skipped: "locked" };
  try {
    const now = clock();
    await must(db.from("watch_rules").update({ is_active: false }).eq("is_active", true).lte("expires_at", now.toISOString()));
    const rules = await fetchAll<WatchRule>((a, b) =>
      db.from("watch_rules").select("*, cities!inner(provider)").eq("is_active", true)
        .eq("cities.provider", provider.name).order("id").range(a, b));

    if (rules.length) {
      if (await isCoolingDown(db, provider.name, now)) summary.paused = true;
      else await fetchDue(db, provider, rules, clock, started + FETCH_BUDGET_MS, summary);
      await queueAlerts(db, provider, rules, clock(), summary);
    }
    Object.assign(summary, await drainOutbox(db, started + TOTAL_BUDGET_MS));
    return summary;
  } finally {
    await must(db.from("provider_state").update({ locked_until: new Date(0).toISOString() }).eq("provider", provider.name));
  }
}

const movieIds = (rules: WatchRule[]) => [...new Set(rules.flatMap((r) => r.movie_ids))];

/** Everything ever seen for these movies from today on, unlisted shows included. */
const loadShows = (db: SupabaseClient, rules: WatchRule[], now: Date) =>
  fetchAll<Snapshot>((a, b) =>
    db.from("showtime_snapshots").select("*").in("movie_id", movieIds(rules))
      .gte("show_date", localDate(now)).order("id").range(a, b));

/** Turn theater names and radiuses into the theaters known so far. */
async function resolveRules(db: SupabaseClient, rules: WatchRule[]): Promise<ResolvedRule[]> {
  const cityIds = rules.filter((r) => r.mode === "nearest_theaters" || r.theater_queries?.length).map((r) => r.city_id);
  const theaters = cityIds.length
    ? await fetchAll<Theater>((a, b) =>
      db.from("theaters").select("*").in("city_id", [...new Set(cityIds)]).order("id").range(a, b))
    : [];
  return rules.map((r) => resolveRule(r, theaters));
}

async function fetchDue(
  db: SupabaseClient, provider: ShowtimeProvider, rules: WatchRule[], clock: () => Date,
  deadline: number, summary: PollSummary,
) {
  const now = clock();
  const [resolved, shows, polled, movies, cities] = await Promise.all([
    resolveRules(db, rules),
    loadShows(db, rules, now),
    fetchAll<{ movie_id: string; show_date: string; last_polled_at: string }>((a, b) =>
      db.from("poll_targets").select("*").in("movie_id", movieIds(rules)).gte("show_date", localDate(now))
        .order("movie_id").order("show_date").range(a, b)),
    must<Movie[]>(db.from("movies").select("*").in("id", movieIds(rules))),
    must<City[]>(db.from("cities").select("*").eq("provider", provider.name)),
  ]);
  const lastPolled = new Map(polled.map((p) => [`${p.movie_id}|${p.show_date}`, p.last_polled_at]));

  let errorsInARow = 0;
  const failed = new Set<string>();
  for (const target of dueTargets(resolved, shows.filter((s) => s.is_listed), lastPolled, now)) {
    if (Date.now() >= deadline) break; // the rest are more overdue next time, so they go first
    const movie = movies.find((m) => m.id === target.movieId);
    const city = cities.find((c) => c.id === target.cityId);
    if (!movie || !city || movie.city_id !== city.id || failed.has(movie.id)) continue;
    let note: string | null = null;
    try {
      const incoming = await provider.getShowtimes({
        cityId: city.external_id, movieId: movie.external_id, title: movie.title, date: target.date,
        keyIds: target.keyIds, onNote: (text) => { note = text; },
      });
      summary.events += await store(db, target, incoming, shows, !lastPolled.has(`${target.movieId}|${target.date}`), clock());
      if (provider.freeform) {
        await must(db.from("poll_targets").update({ note }).eq("movie_id", target.movieId).eq("show_date", target.date));
      }
      summary.checked++;
      errorsInARow = 0;
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      summary.errors.push(`${movie.title} ${target.date}: ${error.message}`);
      failed.add(movie.id); // its other dates would most likely fail the same way
      if (error instanceof QuotaError) {
        // Nothing was requested, so there is no source to back off from. Say so once a month per key.
        const affected = rules.filter((r) => r.movie_ids.includes(movie.id));
        await queueNotice(db, provider, affected, `quota:${monthKey(now)}:${error.keyIds?.join(",") ?? "all"}`,
          `${error.message}, so its showtimes are not being checked. Add or switch keys in Settings, or wait for the monthly reset.`);
        continue;
      }
      if (error instanceof ProviderBlockedError || ++errorsInARow >= ERRORS_BEFORE_COOLDOWN) {
        summary.paused = true;
        const { until, isNew } = await startCooldown(db, provider.name, error, clock());
        if (isNew) {
          await queueNotice(db, provider, rules, `pause:${provider.name}:${until.toISOString()}`,
            `The showtime source refused or failed our requests. Checks resume around ${formatTimestamp(until.toISOString())}. Until then, check the booking site yourself for anything urgent.`);
        }
        return;
      }
    }
  }
  if (summary.checked) {
    await must(db.from("provider_state").update({ consecutive_failures: 0, cooldown_until: null, last_error: null })
      .eq("provider", provider.name));
  }
}

async function store(
  db: SupabaseClient, target: Target, incoming: Awaited<ReturnType<ShowtimeProvider["getShowtimes"]>>,
  shows: Snapshot[], isFirstPoll: boolean, now: Date,
) {
  const theaterIds = await upsertTheaters(db, target.cityId, incoming.map((s) => s.theater));
  const previous = shows.filter((s) => s.movie_id === target.movieId && s.show_date === target.date);
  const diff = diffShowtimes(
    previous,
    incoming.map((s) => ({
      theater_id: theaterIds.get(s.theater.id)!, external_id: s.id, show_time: s.time, format: s.format,
      language: s.language ?? null, status: s.status, booking_url: s.bookingUrl ?? null,
    })),
    isFirstPoll,
  );
  await must(db.rpc("record_poll", {
    p_movie_id: target.movieId, p_show_date: target.date, p_now: now.toISOString(),
    p_shows: diff.shows, p_events: diff.events,
  }));
  return diff.events.length;
}

async function loadChannels(db: SupabaseClient, userIds: string[]) {
  const [settings, subs] = await Promise.all([
    must<Settings[]>(db.from("notification_settings").select("*").in("user_id", userIds)),
    must<{ user_id: string }[]>(db.from("push_subscriptions").select("user_id").in("user_id", userIds)),
  ]);
  const withPush = new Set(subs.map((s) => s.user_id));
  return new Map(settings.map((s) => [s.user_id, usableChannels(s, withPush.has(s.user_id))]));
}

async function queueAlerts(db: SupabaseClient, provider: ShowtimeProvider, rules: WatchRule[], now: Date, summary: PollSummary) {
  const ruleIds = rules.map((r) => r.id);
  const [resolved, shows, events, claims, channels] = await Promise.all([
    resolveRules(db, rules), // again, as this run may have found new theaters
    loadShows(db, rules, now),
    fetchAll<BookingEvent>((a, b) =>
      db.from("opening_events").select("*").in("movie_id", movieIds(rules))
        .gte("detected_at", new Date(now.getTime() - EVENT_WINDOW_MS).toISOString()).order("id").range(a, b)),
    fetchAll<{ key: string }>((a, b) =>
      db.from("alert_claims").select("key").in("watch_rule_id", ruleIds).order("key").range(a, b)),
    loadChannels(db, [...new Set(rules.map((r) => r.user_id))]),
  ]);
  // Without a working channel nothing is claimed, so the alert still goes out once one is set up.
  const channelsFor = (r: WatchRule): Channel[] => (channels.get(r.user_id) ?? []).filter((c) => r.channels[c]);
  const alerts = planAlerts(
    resolved.filter((r) => channelsFor(r).length), shows, events, new Set(claims.map((c) => c.key)), now,
  );
  if (!alerts.length) return;

  const [movies, cities, theaters] = await Promise.all([
    must<Movie[]>(db.from("movies").select("*").in("id", [...new Set(alerts.map((a) => a.movieId))])),
    must<City[]>(db.from("cities").select("*").in("id", [...new Set(alerts.map((a) => a.rule.city_id))])),
    fetchAll<Theater>((a, b) =>
      db.from("theaters").select("*").in("city_id", [...new Set(alerts.map((x) => x.rule.city_id))]).order("id").range(a, b)),
  ]);
  for (const alert of alerts) {
    const event = events.find((e) => e.id === alert.eventId);
    const ruleChannels = channelsFor(alert.rule);
    const repeatCount = Math.max(1, Math.min(20, alert.rule.repeat_count ?? 1));
    const repeatGapMin = Math.max(1, Math.min(60, alert.rule.repeat_interval_minutes ?? 2));
    const basePayload = buildPayload(alert, event, provider.isDemo, movies, cities, theaters);
    const firstPayload = repeatCount > 1
      ? { ...basePayload, note: basePayload.note ? `${basePayload.note} (Alert 1/${repeatCount})` : `Alert 1 of ${repeatCount}` }
      : basePayload;
    const queued = await must<boolean>(db.rpc("enqueue_alert", {
      p_user_id: alert.rule.user_id, p_rule_id: alert.rule.id, p_event_id: alert.eventId,
      p_keys: alert.keys, p_channels: ruleChannels,
      p_payload: firstPayload,
    }));
    if (queued) {
      summary.alerts++;
      if (repeatCount > 1) {
        const extraRows = [];
        for (let i = 1; i < repeatCount; i++) {
          const sendAfter = new Date(now.getTime() + i * repeatGapMin * 60_000).toISOString();
          const note = basePayload.note
            ? `${basePayload.note} (Reminder ${i + 1}/${repeatCount})`
            : `Reminder ${i + 1} of ${repeatCount}`;
          for (const channel of ruleChannels) {
            extraRows.push({
              user_id: alert.rule.user_id,
              watch_rule_id: alert.rule.id,
              event_id: alert.eventId,
              channel,
              payload: { ...basePayload, note },
              send_after: sendAfter,
            });
          }
        }
        if (extraRows.length) await must(db.from("notification_logs").insert(extraRows));
      }
    }
  }
}

function buildPayload(
  alert: PlannedAlert, event: BookingEvent | undefined, demo: boolean, movies: Movie[], cities: City[], theaters: Theater[],
): AlertPayload {
  const byTheater = Map.groupBy(alert.shows, (s) => s.theater_id);
  return {
    kind: alert.kind, demo, date: alert.date,
    movie: movies.find((m) => m.id === alert.movieId)?.title,
    city: cities.find((c) => c.id === alert.rule.city_id)?.name,
    detectedAt: event && !event.is_baseline ? event.detected_at : undefined,
    theaters: [...byTheater].map(([id, shows]) => ({
      name: theaters.find((t) => t.id === id)?.name ?? "Theater",
      url: shows.find((s) => s.booking_url)?.booking_url ?? null,
      shows: shows.sort((a, b) => a.show_time.localeCompare(b.show_time))
        .map((s) => ({ time: s.show_time, format: s.format, status: s.availability_status })),
    })),
  };
}

/** Tell the owners of these rules that checks have stopped, once per key. */
async function queueNotice(db: SupabaseClient, provider: ShowtimeProvider, rules: WatchRule[], key: string, note: string) {
  const userIds = [...new Set(rules.map((r) => r.user_id))];
  const channels = await loadChannels(db, userIds);
  for (const userId of userIds) {
    const usable = channels.get(userId) ?? [];
    if (!usable.length) continue;
    const payload: AlertPayload = { kind: "paused", demo: provider.isDemo, note };
    await must(db.rpc("enqueue_alert", {
      p_user_id: userId, p_rule_id: null, p_event_id: null,
      p_keys: [`${key}:${userId}`], p_channels: usable, p_payload: payload,
    }));
  }
}
