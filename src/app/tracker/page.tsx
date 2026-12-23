import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { linkLabel, safeUrl } from "@/lib/notify/message";
import { getProvider } from "@/lib/providers";
import { fetchAll, must } from "@/lib/supabase/admin";
import { requireUser } from "@/lib/supabase/server";
import { formatDate, formatTime, formatTimestamp, localDate } from "@/lib/time";
import { STATUS_LABEL, type BookingEvent, type City, type Movie, type Snapshot, type Status, type Theater } from "@/lib/types";

export const metadata: Metadata = { title: "Tracker" };

const PILL: Record<Status, string> = {
  listed: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  available: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  filling_fast: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  almost_full: "bg-orange-200 text-orange-950 dark:bg-orange-950 dark:text-orange-200",
  sold_out: "bg-zinc-200 text-zinc-700 line-through dark:bg-zinc-800 dark:text-zinc-300",
};

function Tabs({ label, items }: { label: string; items: { key: string; text: string; href: string; current: boolean }[] }) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2">
      {items.map((i) => (
        <Link
          key={i.key} href={i.href} aria-current={i.current ? "true" : undefined}
          className="chip aria-[current]:border-accent aria-[current]:bg-soft aria-[current]:font-medium"
        >
          {i.text}
        </Link>
      ))}
    </nav>
  );
}

export default async function Tracker({ searchParams }: PageProps<"/tracker">) {
  const { supabase } = await requireUser();
  const query = await searchParams;
  const provider = getProvider();
  const today = localDate(new Date());

  const [targets, state] = await Promise.all([
    fetchAll<{ movie_id: string; show_date: string; last_polled_at: string; note: string | null; movies: Movie & { cities: City } }>((a, b) =>
      supabase.from("poll_targets").select("*, movies!inner(*, cities!inner(*))").eq("movies.cities.provider", provider.name)
        .gte("show_date", today).order("show_date").order("movie_id").range(a, b)),
    must<{ cooldown_until: string | null; last_run_at: string | null } | null>(
      supabase.from("provider_state").select("cooldown_until, last_run_at").eq("provider", provider.name).maybeSingle()),
  ]);

  // Fall back to the first tracked option whenever a filter is missing or no longer valid.
  const pick = <T,>(items: T[], id: (t: T) => string, wanted: unknown) => items.find((i) => id(i) === wanted) ?? items[0];
  const cities = [...new Map(targets.map((t) => [t.movies.cities.id, t.movies.cities])).values()];
  const city = pick(cities, (c) => c.id, query.city);
  const inCity = targets.filter((t) => t.movies.city_id === city?.id);
  const movies = [...new Map(inCity.map((t) => [t.movie_id, t.movies])).values()];
  const movie = pick(movies, (m) => m.id, query.movie);
  const dates = inCity.filter((t) => t.movie_id === movie?.id);
  const target = pick(dates, (t) => t.show_date, query.date);
  const pausedUntil = state?.cooldown_until && new Date(state.cooldown_until) > new Date() ? state.cooldown_until : null;

  const pausedNote = pausedUntil && (
    <p className="card border-accent">
      Checks are paused because the showtime source refused or failed our requests. They resume around {formatTimestamp(pausedUntil)}.
    </p>
  );
  if (!target) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">Tracker</h1>
        {pausedNote}
        <p className="text-muted">
          Nothing has been checked yet. <Link href="/" className="text-accent underline">Create an alert</Link> and showtimes appear here after its first check.
        </p>
      </div>
    );
  }

  const [shows, openings] = await Promise.all([
    fetchAll<Snapshot & { theaters: Theater }>((a, b) =>
      supabase.from("showtime_snapshots").select("*, theaters(*)").eq("movie_id", movie.id).eq("show_date", target.show_date)
        .eq("is_listed", true).order("show_time").order("id").range(a, b)),
    must<(BookingEvent & { theaters: Theater })[]>(
      supabase.from("opening_events").select("*, theaters(*)").eq("movie_id", movie.id).eq("event_type", "booking_opened")
        .order("detected_at", { ascending: false }).limit(50)),
  ]);
  const theaters = [...Map.groupBy(shows, (s) => s.theater_id).values()]
    .sort((a, b) => (a[0].theaters.distance_km ?? 0) - (b[0].theaters.distance_km ?? 0) || a[0].theaters.name.localeCompare(b[0].theaters.name));
  const href = (q: Record<string, string>) => `/tracker?${new URLSearchParams(q)}`;

  return (
    <div className="space-y-6">
      <AutoRefresh />
      <h1 className="text-xl font-semibold">Tracker</h1>
      {pausedNote}
      <div className="space-y-3">
        <Tabs label="City" items={cities.map((c) => ({ key: c.id, text: c.name, current: c === city, href: href({ city: c.id }) }))} />
        <Tabs label="Movie" items={movies.map((m) => ({ key: m.id, text: m.title, current: m === movie, href: href({ city: city.id, movie: m.id }) }))} />
        <Tabs label="Date" items={dates.map((t) => ({
          key: t.show_date, text: formatDate(t.show_date), current: t === target,
          href: href({ city: city.id, movie: movie.id, date: t.show_date }),
        }))} />
      </div>

      <section className="card">
        <h2 className="text-lg font-semibold">{movie.title}, {formatDate(target.show_date)}</h2>
        <p className="mb-4 text-sm text-muted">Last checked {formatTimestamp(target.last_polled_at)}</p>
        {!theaters.length && <p>No showtimes are listed for this date. {target.note}</p>}
        <ul className="divide-y divide-line">
          {theaters.map((list) => {
            const url = safeUrl(list.find((s) => s.booking_url)?.booking_url);
            return (
              <li key={list[0].theater_id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start">
                <div className="sm:w-56 sm:shrink-0">
                  <p className="font-medium">{list[0].theaters.name}</p>
                  <p className="text-sm text-muted">{list[0].theaters.area}</p>
                  {list[0].theaters.distance_km != null && <p className="text-sm text-muted">{list[0].theaters.distance_km} km away</p>}
                </div>
                <ul className="flex flex-1 flex-wrap gap-2">
                  {list.map((s) => (
                    <li key={s.id} className={`rounded-lg px-3 py-1.5 text-sm ${PILL[s.availability_status]}`}>
                      <span className="font-semibold">{formatTime(s.show_time)}</span> {s.format}
                      {s.availability_status !== "listed" && <span className="block text-xs">{STATUS_LABEL[s.availability_status]}</span>}
                    </li>
                  ))}
                </ul>
                {url && <a href={url} target="_blank" rel="noreferrer" className="btn-quiet">{linkLabel(url)}</a>}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="card">
        <h2 className="mb-3 text-lg font-semibold">When bookings opened</h2>
        {!openings.length && <p className="text-muted">No openings recorded for this movie yet.</p>}
        <ul className="space-y-2 text-sm">
          {openings.map((e) => (
            <li key={e.id}>
              <span className="font-medium">{e.theaters.name}</span>, for {formatDate(e.show_date)}:{" "}
              {e.is_baseline
                ? <span className="text-muted">already open at our first check, {formatTimestamp(e.detected_at)}</span>
                : formatTimestamp(e.detected_at)}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
