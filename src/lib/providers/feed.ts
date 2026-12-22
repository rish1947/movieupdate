import { z } from "zod";
import { STATUSES } from "../types";
import { ProviderBlockedError, type ShowtimeProvider } from "./types";

const httpUrl = z.url({ protocol: /^https?$/ }).nullish();
const city = z.object({ id: z.string().min(1), name: z.string().min(1) });
const theater = z.object({ id: z.string().min(1), name: z.string().min(1), area: z.string().nullish() });
const movie = z.object({
  id: z.string().min(1), title: z.string().min(1),
  status: z.enum(["now_showing", "upcoming"]), posterUrl: httpUrl,
});
const show = z.object({
  id: z.string().min(1), theater, time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  format: z.string(), language: z.string().nullish(), status: z.enum(STATUSES), bookingUrl: httpUrl,
});

/** Client for a licensed showtime API, or a small gateway in front of one. Contract: README. */
export function feedProvider(baseUrl: string, token?: string, fetcher: typeof fetch = fetch): ShowtimeProvider {
  async function get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const res = await fetcher(`${baseUrl.replace(/\/$/, "")}${path}`, {
      headers: { accept: "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    if (res.status === 403 || res.status === 429) {
      const after = Number(res.headers.get("retry-after"));
      throw new ProviderBlockedError(`Showtime source returned ${res.status}`, after > 0 ? after : undefined);
    }
    if (!res.ok) throw new Error(`Showtime source returned ${res.status}`);
    if (!res.headers.get("content-type")?.includes("json")) {
      throw new ProviderBlockedError("Showtime source returned a web page instead of data");
    }
    return schema.parse(await res.json());
  }
  const enc = encodeURIComponent;
  return {
    name: "feed",
    isDemo: false,
    listCities: () => get("/cities", z.array(city)),
    listMovies: (id) => get(`/cities/${enc(id)}/movies`, z.array(movie)),
    listTheaters: (id) => get(`/cities/${enc(id)}/theaters`, z.array(theater)),
    getShowtimes: (q) =>
      get(`/showtimes?city=${enc(q.cityId)}&movie=${enc(q.movieId)}&date=${q.date}`, z.array(show)),
  };
}
