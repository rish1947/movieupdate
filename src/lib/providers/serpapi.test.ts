import { describe, expect, it } from "vitest";
import { currentUsage, maskKey, type KeyPool, type KeyResult, type PoolKey } from "./keys";
import { CITIES, searchPlace } from "./locations";
import { parseDay, parseDistanceKm, parseTimes, serpapiProvider } from "./serpapi";
import { ProviderBlockedError, QuotaError } from "./types";

const TODAY = "2026-12-23"; // a Wednesday
const NOW = () => new Date("2026-12-23T18:42:00+05:30");
const SECRET = "a".repeat(64);
const q = { cityId: "thrissur", movieId: "marco", title: "Marco", date: "2026-12-25" };
const listing = {
  showtimes: [
    { day: "Today", date: "Dec 23", theaters: [{ name: "Ragam Theatre", showing: [{ time: ["9:00pm"], type: "Standard" }] }] },
    { day: "Fri", date: "Dec 25", theaters: [
      { name: "Ragam Theatre", link: "https://www.google.com/search?q=ragam", distance: "1.5 mi", address: "Round", showing: [{ time: ["11:00am", "2:30pm"], type: "Standard" }, { time: ["6:00pm"], type: "IMAX" }] },
    ] },
  ],
};

function setup(answers: Record<string, () => Response>, secrets = Object.keys(answers), remembers = true) {
  const records: [string, KeyResult][] = [];
  const urls: URL[] = [];
  const keys: PoolKey[] = secrets.map((secret) => ({ id: secret, secret }));
  const pool: KeyPool = {
    remembers,
    candidates: async (ids) => keys.filter((k) => !ids || ids.includes(k.id!)),
    record: async (k, r) => { records.push([k.id!, r]); },
  };
  const provider = serpapiProvider(pool, NOW, async (input) => {
    const url = new URL(String(input));
    urls.push(url);
    return answers[url.searchParams.get("api_key")!]();
  });
  return { provider, records, urls };
}
const ok = (body: unknown = listing) => () => Response.json(body);
const spent = () => Response.json({ error: "Your account has run out of searches." }, { status: 429 });

describe("parsing Google's listings", () => {
  it("reads dates in every shape, and picks the nearest year", () => {
    expect(["Dec 25", "25 Dec", "Fri, Dec 25", "December 25, 2026"].map((date) => parseDay({ date }, TODAY))).toEqual(Array(4).fill("2026-12-25"));
    expect(parseDay({ date: "Jan 2" }, TODAY)).toBe("2027-01-02");
    expect(parseDay({ date: "Dec 31" }, "2027-01-01")).toBe("2026-12-31");
    expect(["Today", "Tomorrow", "Fri", "Tuesday"].map((day) => parseDay({ day }, TODAY))).toEqual([TODAY, "2026-12-24", "2026-12-25", "2026-12-29"]);
    expect(parseDay({ day: "Soon" }, TODAY)).toBeNull();
  });
  it("reads times with, without and sharing am/pm", () => {
    expect(parseTimes(["12:15am", "9:00 AM", "12:00\u202fpm", "6 p.m."])).toEqual(["00:15", "09:00", "12:00", "18:00"]);
    expect(parseTimes(["1:00", "3:30", "7:00pm"])).toEqual(["13:00", "15:30", "19:00"]);
    expect(parseTimes(["10:30", "18:45", "sold out"])).toEqual(["10:30", "18:45"]);
  });
  it("converts distances", () => {
    expect(["1.5 mi", "2.3 km", "850 m", undefined, "near"].map(parseDistanceKm)).toEqual([2.41, 2.3, 0.85, null, null]);
  });
  it("knows where to search for every town", () => {
    for (const [id] of CITIES) expect(searchPlace(id).location).toMatch(/^[\w ]+, [\w ]+, India$/);
    expect(searchPlace("mattannur")).toEqual({ town: "Mattannur", location: "Kannur, Kerala, India" });
  });
});

describe("serpapiProvider", () => {
  it("returns only the wanted date, from one search for all dates", async () => {
    const { provider, urls, records } = setup({ k1: ok() });
    const shows = await provider.getShowtimes(q);
    expect(shows.map((s) => [s.time, s.format, s.status, s.theater.distanceKm])).toEqual([
      ["11:00", "2D", "listed", 2.41], ["14:30", "2D", "listed", 2.41], ["18:00", "IMAX", "listed", 2.41],
    ]);
    const notes: string[] = [];
    expect(await provider.getShowtimes({ ...q, date: "2026-12-26", onNote: (n) => notes.push(n) })).toEqual([]);
    expect(notes[0]).toContain("up to 2026-12-25");
    expect(urls).toHaveLength(1);
    expect(records).toEqual([["k1", { counted: true }]]);
    expect(Object.fromEntries(urls[0].searchParams)).toMatchObject({
      q: "Marco showtimes Thrissur", location: "Thrissur, Kerala, India", gl: "in", no_cache: "true",
    });
  });
  it("searches by coordinates near me, never together with a location", async () => {
    const { provider, urls } = setup({ k1: ok() });
    await provider.getShowtimes({ ...q, cityId: "gps:10.53,76.21" });
    expect(urls[0].searchParams.get("lat")).toBe("10.53");
    expect(urls[0].searchParams.get("lon")).toBe("76.21");
    expect(urls[0].searchParams.has("location")).toBe(false);
  });
  it("treats no results as not open, and says so", async () => {
    const { provider, records } = setup({ k1: ok({ error: "Google hasn't returned any results for this query." }) });
    const notes: string[] = [];
    expect(await provider.getShowtimes({ ...q, onNote: (n) => notes.push(n) })).toEqual([]);
    expect(notes[0]).toContain("no showtimes at all");
    expect(records[0][1].counted).toBe(true);
  });
  it("moves on from used-up and rejected keys, and remembers why", async () => {
    const { provider, records } = setup({ k1: spent, k2: () => Response.json({ error: "Invalid API key." }, { status: 401 }), k3: ok() });
    expect(await provider.getShowtimes(q)).toHaveLength(3);
    expect(records.map(([k, r]) => [k, r.counted, r.status])).toEqual([["k1", false, "exhausted"], ["k2", false, "invalid"], ["k3", true, undefined]]);
  });
  it("keeps to the chosen key", async () => {
    const { provider, urls } = setup({ k1: spent, k2: ok() });
    await expect(provider.getShowtimes({ ...q, keyIds: ["k1"] })).rejects.toBeInstanceOf(QuotaError);
    expect(urls).toHaveLength(1);
  });
  it("backs off on the hourly limit instead of switching keys", async () => {
    const { provider, urls } = setup({ k1: () => Response.json({ error: "You are exceeding the hourly throughput limit." }, { status: 429 }), k2: ok() });
    await expect(provider.getShowtimes(q)).rejects.toBeInstanceOf(ProviderBlockedError);
    expect(urls).toHaveLength(1);
  });
  it("backs off when only environment keys exist and they are spent", async () => {
    await expect(setup({ k1: spent }, [], false).provider.getShowtimes(q)).rejects.toBeInstanceOf(ProviderBlockedError);
  });
  it("fails loudly on unreadable data rather than reporting closed", async () => {
    await expect(setup({ k1: ok({ showtimes: [{ date: "??", theaters: [{ name: "A" }] }] }) }).provider.getShowtimes(q)).rejects.toBeInstanceOf(ProviderBlockedError);
    await expect(setup({ k1: ok({ showtimes: "x" }) }).provider.getShowtimes(q)).rejects.toBeInstanceOf(ProviderBlockedError);
  });
  it("never puts the key in an error", async () => {
    const thrown = (r: () => Response) => setup({ [SECRET]: r }).provider.getShowtimes(q).then(() => "", (e: Error) => e.message);
    const messages = await Promise.all([
      thrown(() => { throw new Error(`fetch failed: https://serpapi.com/?api_key=${SECRET}`); }),
      thrown(() => Response.json({ error: `bad ${SECRET}` }, { status: 400 })),
    ]);
    for (const m of messages) expect(m).toMatch(/^SerpApi (?!.*aaaa)/);
  });
});

describe("key usage", () => {
  const key = { month_key: "2026-12", used_this_month: 250, status: "exhausted" as const, monthly_limit: 250 };
  it("starts afresh each month, but a rejected key stays rejected", () => {
    expect(currentUsage(key, NOW())).toEqual({ used: 250, status: "exhausted", left: 0 });
    expect(currentUsage({ ...key, status: "ok" }, NOW()).status).toBe("exhausted");
    expect(currentUsage(key, new Date("2027-01-01T00:00:00+05:30"))).toEqual({ used: 0, status: "ok", left: 250 });
    expect(currentUsage({ ...key, status: "invalid" }, new Date("2027-01-01T00:00:00+05:30")).left).toBe(0);
  });
  it("masks keys", () => {
    expect(maskKey("bd85" + "x".repeat(56) + "0b0f")).toBe("bd85…0b0f");
    expect(maskKey("short")).toBe("…");
  });
});
