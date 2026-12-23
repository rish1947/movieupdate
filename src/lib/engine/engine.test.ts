import { describe, expect, it } from "vitest";
import { feedProvider } from "../providers/feed";
import { mockProvider } from "../providers/mock";
import { ProviderBlockedError } from "../providers/types";
import { render } from "../notify/message";
import type { BookingEvent, Snapshot, WatchRule } from "../types";
import { planAlerts } from "./alerts";
import { diffShowtimes } from "./diff";
import { resolveRule } from "./match";
import { cooldownMinutes, dueTargets, pollInterval, searchesPerDay } from "./schedule";

const NOW = new Date("2026-12-23T18:42:00+05:30");
const D = "2026-12-25";
const snap = (o: Partial<Snapshot> = {}): Snapshot => ({
  id: "s1", movie_id: "m1", theater_id: "t1", external_id: "x1", show_date: D, show_time: "18:30:00",
  format: "3D", language: null, availability_status: "available", booking_url: null, is_listed: true, ...o,
});
const rule = (o: Partial<WatchRule> = {}): WatchRule => ({
  id: "r1", user_id: "u1", city_id: "c1", mode: "specific_theaters", movie_ids: ["m1"], theater_ids: ["t1"], theater_queries: [], radius_km: 15, poll_interval_minutes: 15, api_key_id: null,
  target_dates: [D], preferred_time_slots: [], preferred_formats: [], notify_on_open: true, notify_on_new_show: true,
  notify_on_status_change: true, midnight_drop_mode: false, channels: { email: true }, is_active: true,
  expires_at: null, created_at: "2026-12-23T10:00:00Z", ...o,
});
const event = (o: Partial<BookingEvent> = {}): BookingEvent => ({
  id: "e1", movie_id: "m1", theater_id: "t1", showtime_id: null, event_type: "booking_opened", show_date: D,
  show_time: null, previous_status: null, new_status: null, is_baseline: false, detected_at: NOW.toISOString(), ...o,
});
const incoming = (theater_id: string, external_id: string, status: Snapshot["availability_status"] = "available") => ({
  theater_id, external_id, show_time: "18:30", format: "3D", language: null, status, booking_url: null,
});

describe("diffShowtimes", () => {
  it("reports one opening per theater, not one per show", () => {
    const { events, shows } = diffShowtimes([], [incoming("t1", "a"), incoming("t1", "b"), incoming("t2", "a")], false);
    expect(events.map((e) => [e.event_type, e.theater_id])).toEqual([["booking_opened", "t1"], ["booking_opened", "t2"]]);
    expect(shows).toHaveLength(3);
  });
  it("marks shows found on the first poll as baseline", () => {
    expect(diffShowtimes([], [incoming("t1", "a")], true).events[0].is_baseline).toBe(true);
  });
  it("separates new shows and status changes at an open theater", () => {
    const { events } = diffShowtimes([snap({ external_id: "a" })], [incoming("t1", "a", "sold_out"), incoming("t1", "b")], false);
    expect(events.map((e) => [e.event_type, e.previous_status, e.new_status])).toEqual([
      ["status_change", "available", "sold_out"], ["new_show", null, "available"],
    ]);
  });
  it("does not treat a show that vanished and came back as new", () => {
    expect(diffShowtimes([snap({ external_id: "a", is_listed: false })], [incoming("t1", "a")], false).events).toEqual([]);
  });
});

describe("planAlerts", () => {
  const plan = (r: WatchRule, s: Snapshot[], e: BookingEvent[] = [], sent: string[] = []) => planAlerts([r], s, e, new Set(sent), NOW);

  it("sends one open alert, covering its event so nothing repeats", () => {
    const [a, ...rest] = plan(rule(), [snap()], [event()]);
    expect(rest).toEqual([]);
    expect(a).toMatchObject({ kind: "open", eventId: "e1" });
    expect(plan(rule(), [snap()], [event()], a.keys)).toEqual([]);
  });
  it("alerts a rule created after bookings opened", () => {
    expect(plan(rule(), [snap()])).toMatchObject([{ kind: "open", eventId: null }]);
  });
  it("ignores other dates, theaters, formats, times, unlisted and past shows", () => {
    expect(plan(rule(), [snap({ show_date: "2026-12-26" })])).toEqual([]);
    expect(plan(rule(), [snap({ theater_id: "t2" })])).toEqual([]);
    expect(plan(rule({ preferred_formats: ["IMAX"] }), [snap()])).toEqual([]);
    expect(plan(rule({ preferred_time_slots: ["morning"] }), [snap()])).toEqual([]);
    expect(plan(rule(), [snap({ is_listed: false })])).toEqual([]);
    expect(plan(rule({ target_dates: ["2026-12-23"] }), [snap({ show_date: "2026-12-23", show_time: "18:00" })])).toEqual([]);
  });
  it("sends the open alert when the wanted format arrives after the theater opened", () => {
    const r = rule({ preferred_formats: ["IMAX"] });
    const imax = snap({ id: "s2", format: "IMAX 3D" });
    const alerts = plan(r, [snap(), imax], [event({ id: "e2", event_type: "new_show", showtime_id: "s2" })]);
    expect(alerts).toMatchObject([{ kind: "open", shows: [{ id: "s2" }] }]);
    expect(alerts[0].keys).toContain("r1:event:e2");
  });
  it("alerts each chosen theater as it opens", () => {
    const r = rule({ theater_ids: ["t1", "t2"] });
    const first = plan(r, [snap()]);
    const second = plan(r, [snap(), snap({ id: "s2", theater_id: "t2" })], [], first[0].keys);
    expect(second).toMatchObject([{ kind: "open", shows: [{ theater_id: "t2" }] }]);
  });
  it("sends one city-wide open alert, then later theaters as new shows", () => {
    const r = rule({ mode: "city_wide", theater_ids: [] });
    const first = plan(r, [snap()], [event()]);
    const later = [snap(), snap({ id: "s2", theater_id: "t2" })];
    expect(plan(r, later, [event(), event({ id: "e2", theater_id: "t2" })], first[0].keys))
      .toMatchObject([{ kind: "new_show", shows: [{ theater_id: "t2" }] }]);
  });
  it("respects event switches and ignores events older than the rule", () => {
    const sent = [`r1:open:m1:${D}:t1`];
    const change = event({ event_type: "status_change", showtime_id: "s1" });
    expect(plan(rule(), [snap()], [change], sent)).toMatchObject([{ kind: "status_change" }]);
    expect(plan(rule({ notify_on_status_change: false }), [snap()], [change], sent)).toEqual([]);
    expect(plan(rule({ created_at: "2026-12-23T18:00:00Z" }), [snap()], [change], sent)).toEqual([]);
  });
});

describe("schedule", () => {
  const at = (t: string) => new Date(`2026-12-23T${t}:00+05:30`);
  it("uses the rule's interval, slower once settled and overnight", () => {
    const r = rule({ poll_interval_minutes: 5 });
    expect(pollInterval(r, true, NOW)).toBe(5);
    expect(pollInterval(r, false, NOW)).toBe(60);
    expect(pollInterval(r, true, at("03:00"))).toBe(30);
    expect(pollInterval(rule({ poll_interval_minutes: 5, midnight_drop_mode: true }), true, at("03:00"))).toBe(5);
  });
  it("estimates searches a day, overnight slowdown included", () => {
    expect([5, 15, 30, 60].map((m) => searchesPerDay(m, false))).toEqual([238, 86, 48, 24]);
    expect(searchesPerDay(5, true)).toBe(288);
  });
  it("lets the most frequent rule set the pace, and any unpinned rule free the key choice", () => {
    const fast = rule({ id: "r2", poll_interval_minutes: 5, api_key_id: "k2" });
    expect(dueTargets([rule({ api_key_id: "k1" }), fast], [], new Map(), NOW)).toMatchObject([{ intervalMinutes: 5, keyIds: ["k1", "k2"] }]);
    expect(dueTargets([rule(), fast], [], new Map(), NOW)).toMatchObject([{ keyIds: null }]);
  });
  it("stops checking for an open-only rule once every chosen theater is open", () => {
    const r = rule({ theater_ids: ["t1", "t2"], notify_on_new_show: false, notify_on_status_change: false });
    expect(dueTargets([r], [snap()], new Map(), NOW)).toHaveLength(1);
    expect(dueTargets([r], [snap(), snap({ id: "s2", theater_id: "t2" })], new Map(), NOW)).toEqual([]);
  });
  it("fetches each movie+date once however many rules want it, and drops past dates", () => {
    const rules = [rule({ target_dates: ["2026-12-20", D] }), rule({ id: "r2", mode: "city_wide", theater_ids: [] })];
    expect(dueTargets(rules, [], new Map(), NOW).map((t) => t.date)).toEqual([D]);
  });
  it("stays urgent while any rule is still waiting", () => {
    const polled = new Map([[`m1|${D}`, new Date(NOW.getTime() - 16 * 60_000).toISOString()]]);
    expect(dueTargets([rule()], [snap()], polled, NOW)).toEqual([]);
    expect(dueTargets([rule(), rule({ id: "r2", theater_ids: ["t2"] })], [snap()], polled, NOW)).toHaveLength(1);
  });
  it("backs off exponentially and honours Retry-After", () => {
    expect([1, 2, 3, 9].map((n) => cooldownMinutes(n))).toEqual([30, 60, 120, 360]);
    expect(cooldownMinutes(1, 7200)).toBe(120);
  });
});

describe("resolveRule", () => {
  const theater = (id: string, name: string, distance_km: number | null = null) =>
    ({ id, city_id: "c1", external_id: id, name, area: null, distance_km });
  it("matches parts of theater names, ignoring case and punctuation, in that city only", () => {
    const r = resolveRule(rule({ theater_ids: [], theater_queries: ["pvr lulu", "ragam"] }),
      [theater("t1", "PVR: Lulu Mall"), theater("t2", "Jos"), { ...theater("t3", "PVR Lulu"), city_id: "c2" }]);
    expect(r.theater_ids).toEqual(["t1"]);
    // "ragam" has not appeared yet, so the rule is still waiting even though PVR is open
    expect(dueTargets([r], [snap()], new Map(), NOW)).toMatchObject([{ intervalMinutes: 15 }]);
  });
  it("keeps theaters within the radius, or of unknown distance", () => {
    const r = resolveRule(rule({ mode: "nearest_theaters", theater_ids: [], radius_km: 10 }),
      [theater("t1", "A", 9.9), theater("t2", "B", 10.1), theater("t3", "C")]);
    expect(r.theater_ids).toEqual(["t1", "t3"]);
  });
});

describe("providers", () => {
  const q = { cityId: "kochi", movieId: "doomsday", title: "Doomsday", date: D };
  it("demo data opens the day-after-tomorrow theaters gradually", async () => {
    const count = async (t: string) => new Set((await mockProvider(() => new Date(t)).getShowtimes(q)).map((s) => s.theater.id)).size;
    expect(await count("2026-12-22T23:59:00+05:30")).toBe(0);
    expect(await count("2026-12-24T00:00:00+05:30")).toBe(5);
  });
  const feed = (res: Response) => feedProvider("https://feed.test/", "k", async () => res).getShowtimes(q);
  it("treats refusals and challenge pages as blocks, and other failures as errors", async () => {
    await expect(feed(new Response("", { status: 429, headers: { "retry-after": "90" } }))).rejects.toMatchObject({ retryAfterSeconds: 90 });
    await expect(feed(new Response("<html>", { headers: { "content-type": "text/html" } }))).rejects.toBeInstanceOf(ProviderBlockedError);
    await expect(feed(new Response("", { status: 500 }))).rejects.not.toBeInstanceOf(ProviderBlockedError);
    await expect(feed(Response.json([{ id: "x" }]))).rejects.toThrow();
  });
});

describe("render", () => {
  it("escapes HTML and drops unsafe links", () => {
    const m = render({
      kind: "open", demo: true, movie: "<script>", date: D, detectedAt: NOW.toISOString(),
      theaters: [{ name: "A&B", url: "javascript:alert(1)", shows: [{ time: "18:30:00", format: "IMAX", status: "filling_fast" }] }],
    });
    expect(m.html).not.toContain("<script>");
    expect(m.html).not.toContain("javascript:");
    expect(m.url).toBeNull();
    expect(m.text).toContain("6:30 PM IMAX (Filling Fast)");
    expect(m.subject).toContain("[DEMO]");
  });
});
