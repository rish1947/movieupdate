import { z } from "zod";
import { addDays, daysBetween, localDate } from "../time";
import type { KeyPool } from "./keys";
import { CITIES, searchPlace } from "./locations";
import { ProviderBlockedError, QuotaError, type ProviderShow, type ShowtimeProvider } from "./types";

const TIMEOUT_MS = 10_000;

const response = z.object({
  error: z.string().optional(),
  showtimes: z.array(z.object({
    day: z.string().optional(),
    date: z.string().optional(),
    theaters: z.array(z.object({
      name: z.string().min(1),
      link: z.string().optional(),
      distance: z.string().optional(),
      address: z.string().optional(),
      showing: z.array(z.object({ time: z.array(z.string()), type: z.string().optional() })).optional(),
    })).optional(),
  })).optional(),
});
type Response_ = z.infer<typeof response>;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** "Dec 25", "25 Dec", "Today", "Fri"… as YYYY-MM-DD, or null. A missing year is the one nearest today. */
export function parseDay(entry: { day?: string; date?: string }, today: string): string | null {
  for (const text of [entry.date, entry.day]) {
    if (!text) continue;
    const t = text.toLowerCase();
    const month = MONTHS.findIndex((m) => new RegExp(`\\b${m}`).test(t));
    const day = Number(t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/)?.[1]);
    if (month >= 0 && day >= 1 && day <= 31) {
      const year = Number(today.slice(0, 4));
      const on = (y: number) => `${y}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      return [year - 1, year, year + 1].map(on)
        .sort((a, b) => Math.abs(daysBetween(today, a)) - Math.abs(daysBetween(today, b)))[0];
    }
    if (/\btoday\b/.test(t)) return today;
    if (/\btomorrow\b/.test(t)) return addDays(today, 1);
    const weekday = WEEKDAYS.findIndex((w) => new RegExp(`\\b${w}`).test(t));
    if (weekday >= 0) return addDays(today, (weekday - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7);
  }
  return null;
}

/** Google's times as HH:MM. One without am/pm takes it from the next that has one, else is 24-hour. */
export function parseTimes(times: string[]): string[] {
  let meridiem = "";
  return times.toReversed().flatMap((text) => {
    const m = text.replace(/\s+/g, " ").trim().match(/^(\d{1,2})(?:[:.](\d{2}))? ?(?:([ap])\.?m\.?)?$/i);
    if (!m) return [];
    if (m[3]) meridiem = m[3].toLowerCase();
    let hour = Number(m[1]);
    if (meridiem && hour >= 1 && hour <= 12) hour = (hour % 12) + (meridiem === "p" ? 12 : 0);
    const minute = Number(m[2] ?? 0);
    return hour < 24 && minute < 60 ? [`${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`] : [];
  }).reverse();
}

export function parseDistanceKm(text?: string): number | null {
  const m = text?.replace(/,/g, "").match(/([\d.]+)\s*(km|mi|m|ft)\b/i);
  if (!m) return null;
  return Math.round(Number(m[1]) * { km: 1, mi: 1.609344, m: 0.001, ft: 0.0003048 }[m[2].toLowerCase()]! * 100) / 100;
}

const slug = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

export function parseShowtimes(body: Response_, today: string) {
  const dates = new Map<string, ProviderShow[]>();
  const unread: string[] = [];
  for (const entry of body.showtimes ?? []) {
    if (!entry.theaters) continue;
    const date = parseDay(entry, today);
    if (!date) {
      unread.push(entry.date ?? entry.day ?? "no date");
      continue;
    }
    const shows = dates.get(date) ?? [];
    dates.set(date, shows);
    for (const t of entry.theaters) {
      for (const showing of t.showing ?? []) {
        const type = showing.type?.trim() ?? "";
        const format = /^standard$/i.test(type) ? "2D" : type;
        for (const time of parseTimes(showing.time)) {
          shows.push({
            id: `${time}-${slug(format)}`,
            theater: { id: slug(t.name) || t.name, name: t.name, area: t.address ?? null, distanceKm: parseDistanceKm(t.distance) },
            time, format, status: "listed", bookingUrl: t.link ?? null,
          });
        }
      }
    }
  }
  return { dates, unread };
}

/**
 * Google's showtimes, read through SerpApi. One search covers every date Google lists, so the dates
 * of one movie share a request within a run: make a new provider for each run.
 */
export function serpapiProvider(
  keys: KeyPool, clock: () => Date = () => new Date(), fetcher: typeof fetch = fetch,
): ShowtimeProvider {
  const searches = new Map<string, Promise<ReturnType<typeof parseShowtimes>>>();

  async function search(cityId: string, title: string, keyIds?: string[] | null) {
    const params = new URLSearchParams({
      engine: "google", google_domain: "google.co.in", gl: "in", hl: "en",
      no_cache: "true", // SerpApi's cache lasts an hour, which would hide a new opening
    });
    const gps = cityId.match(/^gps:(-?[\d.]+),(-?[\d.]+)$/);
    if (gps) {
      params.set("q", `${title} showtimes`);
      params.set("lat", gps[1]);
      params.set("lon", gps[2]);
    } else {
      const place = searchPlace(cityId);
      params.set("q", `${title} showtimes ${place.town}`);
      params.set("location", place.location);
    }
    for (const key of await keys.candidates(keyIds)) {
      params.set("api_key", key.secret);
      let res: Response;
      let raw: unknown;
      try {
        res = await fetcher(`https://serpapi.com/search.json?${params}`, {
          signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store",
        });
        raw = await res.json();
      } catch (e) {
        // The search may still have been charged. Never pass the original error on: its URL holds the key.
        await keys.record(key, { counted: true, error: "No answer from SerpApi" });
        throw new Error(`SerpApi did not answer (${e instanceof Error ? e.name : "error"})`);
      }
      const parsed = response.safeParse(raw);
      const error = (parsed.data?.error ?? (raw as { error?: unknown } | null)?.error ?? "")
        .toString().replaceAll(key.secret, "[key]").slice(0, 200);
      if (res.status === 401) {
        await keys.record(key, { counted: false, status: "invalid", error: "SerpApi rejected this key" });
        continue;
      }
      if (res.status === 429 && /run out of searches/i.test(error)) {
        await keys.record(key, { counted: false, status: "exhausted", error });
        continue;
      }
      if (res.status === 429 || res.status === 403) {
        await keys.record(key, { counted: false, error });
        throw new ProviderBlockedError(`SerpApi returned ${res.status}: ${error || "request refused"}`);
      }
      const noResults = /hasn't returned any results/i.test(error);
      if (!res.ok || (error && !noResults)) {
        await keys.record(key, { counted: false, error });
        throw new Error(`SerpApi returned ${res.status}: ${error || "no details"}`);
      }
      await keys.record(key, { counted: true });
      // These cost a search each time, so pause instead of retrying at once.
      if (!parsed.success) throw new ProviderBlockedError("SerpApi's showtimes format has changed");
      const result = parseShowtimes(parsed.data, localDate(clock()));
      if (!result.dates.size && result.unread.length) {
        throw new ProviderBlockedError(`Could not read Google's show dates ("${result.unread[0]}")`);
      }
      return result;
    }
    if (!keys.remembers) throw new ProviderBlockedError(NO_ENV_KEY);
    throw new QuotaError(keyIds ?? null);
  }

  return {
    name: "serpapi",
    isDemo: false,
    freeform: true,
    listCities: async () => CITIES.map(([id, name]) => ({ id, name })),
    // Google has no catalog to list: movies are typed in, and theaters are learned from results.
    listMovies: async () => [],
    listTheaters: async () => [],
    async getShowtimes({ cityId, movieId, title, date, keyIds, onNote }) {
      const id = JSON.stringify([cityId, movieId, keyIds]);
      let pending = searches.get(id);
      if (!pending) searches.set(id, (pending = search(cityId, title, keyIds)));
      const { dates } = await pending;
      if (!dates.size) {
        onNote?.("Google showed no showtimes at all for this movie here. It may not be on sale yet, or Google may not cover it. Check the movie's spelling.");
      } else if (!dates.has(date)) {
        onNote?.(`Google lists showtimes up to ${[...dates.keys()].sort().at(-1)}, but not this date yet.`);
      }
      return dates.get(date) ?? [];
    },
  };
}

export const NO_ENV_KEY = "No SerpApi key has searches left";

const account = z.object({
  total_searches_left: z.number(), this_month_usage: z.number(), searches_per_month: z.number().nullish(),
});

/** Ask SerpApi about a key. This is free and does not use a search. */
export async function checkAccount(secret: string, fetcher: typeof fetch = fetch) {
  let res: Response;
  let raw: unknown;
  try {
    res = await fetcher(`https://serpapi.com/account.json?${new URLSearchParams({ api_key: secret })}`, {
      signal: AbortSignal.timeout(8_000), cache: "no-store",
    });
    raw = await res.json();
  } catch {
    throw new Error("SerpApi did not answer. Try again.");
  }
  if (res.status === 401) return { valid: false as const };
  const parsed = account.safeParse(raw);
  if (!res.ok || !parsed.success) throw new Error(`SerpApi returned ${res.status}. Try again.`);
  return { valid: true as const, left: parsed.data.total_searches_left, used: parsed.data.this_month_usage };
}
