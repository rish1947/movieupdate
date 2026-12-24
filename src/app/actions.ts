"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { slugify, syncCity } from "@/lib/catalog";
import { syncKey } from "@/lib/heartbeat";
import { deliver, telegram, usableChannels, type Settings } from "@/lib/notify/send";
import { getProvider } from "@/lib/providers";
import { monthKey, type ApiKeyRow } from "@/lib/providers/keys";
import { checkAccount, NO_ENV_KEY } from "@/lib/providers/serpapi";
import { adminClient, must } from "@/lib/supabase/admin";
import { requireUser } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";
import { FORMATS, INTERVALS, TIME_SLOTS, type Movie, type Theater } from "@/lib/types";

export type FormState = { ok?: string; error?: string };

const failure = (e: unknown, message: string): FormState => {
  console.error(e);
  return { error: message };
};

// ---------------------------------------------------------------- watch rules
export async function loadCity(
  cityId: string,
): Promise<{ movies: Movie[]; theaters: Theater[]; openedDates: Record<string, string[]>; error?: string }> {
  const { supabase } = await requireUser();
  const id = z.uuid().parse(cityId);
  let error: string | undefined;
  try {
    await syncCity(adminClient(), getProvider(), id);
  } catch (e) {
    console.error(e);
    error = "Could not refresh this city's listings. Showing the last saved ones.";
  }
  const [movies, theaters] = await Promise.all([
    must<Movie[]>(supabase.from("movies").select("*").eq("city_id", id).neq("status", "ended").order("title")),
    must<Theater[]>(supabase.from("theaters").select("*").eq("city_id", id).order("name")),
  ]);
  const openedDates: Record<string, string[]> = {};
  if (movies.length) {
    const snaps = await must<{ movie_id: string; show_date: string }[]>(
      supabase.from("showtime_snapshots").select("movie_id, show_date")
        .in("movie_id", movies.map((m) => m.id)).eq("is_listed", true).gte("show_date", localDate(new Date())),
    );
    for (const s of snaps) {
      const list = (openedDates[s.movie_id] ??= []);
      if (!list.includes(s.show_date)) list.push(s.show_date);
    }
  }
  return { movies, theaters, openedDates, error };
}

const ruleSchema = z.object({
  city_id: z.uuid(),
  mode: z.enum(["specific_theaters", "city_wide", "nearest_theaters"]),
  movie_ids: z.array(z.uuid()),
  /** Movies typed in by name, for sources without a catalog. */
  movie_titles: z.array(z.string().trim().min(2, "Movie names need at least 2 characters.").max(100, "That movie name is too long.")),
  theater_ids: z.array(z.uuid()).max(50, "Choose at most 50 theaters."),
  theater_queries: z.array(z.string().trim().max(60).refine((q) => /[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(q), "Theater names need at least 2 letters."))
    .max(10, "Type at most 10 theater names."),
  origin: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullable(),
  radius_km: z.number().int().min(1).max(100),
  poll_interval_minutes: z.literal([...INTERVALS]),
  repeat_count: z.number().int().min(1, "Repeat count must be between 1 and 20.").max(20, "Repeat count must be at most 20."),
  repeat_interval_minutes: z.number().int().min(1, "Repeat interval must be at least 1 minute.").max(60, "Repeat interval must be at most 60 minutes."),
  api_key_id: z.uuid().nullable(),
  target_dates: z.array(z.iso.date()).max(31, "Choose at most 31 dates."),
  preferred_time_slots: z.array(z.enum(TIME_SLOTS)),
  preferred_formats: z.array(z.enum(FORMATS)),
  notify_on_open: z.boolean(),
  notify_on_new_show: z.boolean(),
  notify_on_status_change: z.boolean(),
  midnight_drop_mode: z.boolean(),
  channels: z.object({ push: z.boolean(), telegram: z.boolean(), email: z.boolean() }),
}).refine((r) => r.movie_ids.length + r.movie_titles.length > 0, "Choose at least one movie.")
  .refine((r) => r.movie_ids.length + r.movie_titles.length <= 20, "Choose at most 20 movies.")
  .refine((r) => r.mode !== "specific_theaters" || r.theater_ids.length + r.theater_queries.length > 0, "Choose at least one theater, or watch the whole city.")
  .refine((r) => r.mode !== "nearest_theaters" || r.origin, "Share your location first, or pick another option.")
  .refine((r) => r.notify_on_open || r.notify_on_new_show || r.notify_on_status_change, "Choose at least one thing to be alerted about.")
  .refine((r) => Object.values(r.channels).some(Boolean), "Choose at least one way to be alerted.")
  .refine((r) => r.target_dates.every((d) => d >= localDate(new Date())), "Remove dates that have already passed.");
export type RuleInput = z.infer<typeof ruleSchema>;

/** Movies typed in by name. The same name in the same place is the same movie. */
async function saveTitles(cityId: string, titles: string[]) {
  const unique = [...new Map(titles.map((t) => [slugify(t), t.replace(/\s+/g, " ")])).entries()];
  if (!unique.length) return [];
  const rows = await must<{ id: string }[]>(adminClient().from("movies").upsert(
    unique.map(([slug, title]) => ({
      city_id: cityId, external_id: slug, slug, title, status: "now_showing", updated_at: new Date().toISOString(),
    })),
    { onConflict: "city_id,external_id" },
  ).select("id"));
  return rows.map((r) => r.id);
}

/** A place searched by coordinates, rounded to about 1 km: close enough for theaters, and no exact address is kept. */
async function nearMe(origin: { lat: number; lng: number }, townId: string) {
  const db = adminClient();
  const [lat, lng] = [origin.lat.toFixed(2), origin.lng.toFixed(2)];
  const town = await must<{ name: string; provider: string }>(db.from("cities").select("name, provider").eq("id", townId).single());
  const row = await must<{ id: string }>(db.from("cities").upsert({
    provider: town.provider, external_id: `gps:${lat},${lng}`, name: `Near me, ${town.name.split(" — ").at(-1)}`,
    slug: slugify(`near ${lat} ${lng}`), lat: Number(lat), lng: Number(lng),
  }, { onConflict: "provider,external_id" }).select("id").single());
  return row.id;
}

export async function createRule(input: RuleInput): Promise<FormState> {
  const { supabase, user } = await requireUser();
  const parsed = ruleSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { movie_titles, origin, ...r } = parsed.data;
  if (r.mode !== "specific_theaters") r.theater_ids = r.theater_queries = [];
  const provider = getProvider();
  if (!provider.freeform && (movie_titles.length || r.theater_queries.length || r.mode === "nearest_theaters" || r.api_key_id)) {
    return { error: "This showtime source doesn't support that. Reload the page." };
  }
  try {
    const inCity = async (table: "movies" | "theaters", ids: string[]) =>
      !ids.length || (await must<{ id: string }[]>(supabase.from(table).select("id").eq("city_id", r.city_id).in("id", ids)))
        .length === new Set(ids).size;
    if (!(await inCity("movies", r.movie_ids)) || !(await inCity("theaters", r.theater_ids))) {
      return { error: "Some choices are no longer listed in this city. Pick the city again." };
    }
    if (r.api_key_id) {
      const key = await must<unknown[]>(supabase.from("api_keys").select("id").eq("id", r.api_key_id).eq("user_id", user.id));
      if (!key.length) return { error: "That API key was deleted. Choose another." };
    }
    if (r.mode === "nearest_theaters" && origin) {
      // Distances depend on where you stand, so each location is a place of its own with its own copy of the movies.
      const chosen = r.movie_ids.length
        ? await must<{ title: string }[]>(supabase.from("movies").select("title").in("id", r.movie_ids)) : [];
      movie_titles.push(...chosen.map((m) => m.title));
      r.movie_ids = [];
      r.city_id = await nearMe(origin, r.city_id);
    }
    r.movie_ids = [...new Set([...r.movie_ids, ...(await saveTitles(r.city_id, movie_titles))])];
    await must(supabase.from("watch_rules").insert({ ...r, user_id: user.id, target_dates: [...new Set(r.target_dates)].sort() }));
  } catch (e) {
    return failure(e, "Could not save the alert. Try again.");
  }
  revalidatePath("/");
  return { ok: "Alert saved. The first check runs within about 5 minutes." };
}

export async function setRuleActive(id: string, active: boolean) {
  const { supabase, user } = await requireUser();
  await must(supabase.from("watch_rules").update({ is_active: active }).eq("id", id).eq("user_id", user.id));
  if (!active) {
    await must(adminClient().from("notification_logs").delete().eq("watch_rule_id", id).eq("status", "pending"));
  }
  revalidatePath("/");
}

export async function deleteRule(id: string) {
  const { supabase, user } = await requireUser();
  await must(adminClient().from("notification_logs").delete().eq("watch_rule_id", id).eq("status", "pending"));
  await must(supabase.from("watch_rules").delete().eq("id", id).eq("user_id", user.id));
  revalidatePath("/");
}

// ---------------------------------------------------------------- showtime API keys
// Keys go in, and only masked previews ever come back out.
const keySchema = z.object({
  label: z.string().trim().min(1, "Give the key a name.").max(60),
  secret: z.string().trim().regex(/^[A-Za-z0-9]{32,128}$/, "That doesn't look like a SerpApi key."),
  monthly_limit: z.number().int("Use a whole number for the limit.").min(1, "The limit must be at least 1.").max(1_000_000),
});

export async function addApiKey(input: z.infer<typeof keySchema>): Promise<FormState> {
  const { user } = await requireUser();
  const parsed = keySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { label, secret, monthly_limit } = parsed.data;
  const db = adminClient();
  try {
    const existing = await must<unknown[]>(db.from("api_keys").select("id").eq("api_key", secret));
    if (existing.length) return { error: "That key is already added." };
    const account = await checkAccount(secret);
    if (!account.valid) return { error: "SerpApi rejected that key. Copy it again from your SerpApi dashboard." };
    await must(db.from("api_keys").insert({
      user_id: user.id, label, api_key: secret, monthly_limit, used_this_month: account.used,
      month_key: monthKey(new Date()), status: account.left > 0 ? "ok" : "exhausted",
    }));
    // If checks were paused only for want of a key, start again now.
    await must(db.from("provider_state").update({ cooldown_until: null, consecutive_failures: 0, last_error: null })
      .eq("provider", "serpapi").eq("last_error", NO_ENV_KEY));
    revalidatePath("/settings");
    return { ok: `Key added. SerpApi says it has ${account.left} searches left.` };
  } catch (e) {
    return failure(e, "Could not check or save the key. Try again.");
  }
}

export async function testApiKey(id: string): Promise<FormState> {
  const { user } = await requireUser();
  const db = adminClient();
  try {
    const key = await must<ApiKeyRow>(db.from("api_keys").select("*").eq("id", id).eq("user_id", user.id).single());
    const account = await syncKey(db, key, new Date());
    revalidatePath("/settings");
    return account.valid
      ? { ok: `Working. SerpApi says it has ${account.left} searches left.` }
      : { error: "SerpApi rejected this key." };
  } catch (e) {
    return failure(e, "Could not check the key. Try again.");
  }
}

export async function setApiKeyActive(id: string, active: boolean) {
  const { user } = await requireUser();
  await must(adminClient().from("api_keys").update({ is_active: active }).eq("id", id).eq("user_id", user.id));
  revalidatePath("/settings");
}

export async function deleteApiKey(id: string) {
  const { user } = await requireUser();
  await must(adminClient().from("api_keys").delete().eq("id", id).eq("user_id", user.id));
  revalidatePath("/settings");
}

// ---------------------------------------------------------------- notification settings
export async function saveSettings(_: FormState, form: FormData): Promise<FormState> {
  const { supabase, user } = await requireUser();
  const email = String(form.get("email") ?? "").trim();
  if (email && !z.email().safeParse(email).success) return { error: "Enter a valid email address." };
  try {
    await must(supabase.from("notification_settings").update({
      email: email || null,
      email_enabled: form.has("email_enabled"),
      push_enabled: form.has("push_enabled"),
      telegram_enabled: form.has("telegram_enabled"),
    }).eq("user_id", user.id));
  } catch (e) {
    return failure(e, "Could not save your settings. Try again.");
  }
  revalidatePath("/settings");
  return { ok: "Settings saved." };
}

// The server posts to this address, so accept only the browsers' own push services.
const PUSH_HOSTS = /(^|\.)(googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
const subscriptionSchema = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(2000).refine((u) => PUSH_HOSTS.test(new URL(u).hostname)),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});

export async function subscribePush(subscription: unknown): Promise<FormState> {
  const { user } = await requireUser();
  const parsed = subscriptionSchema.safeParse(subscription);
  if (!parsed.success) return { error: "This browser's push service isn't supported." };
  try {
    await must(adminClient().from("push_subscriptions").upsert(
      { user_id: user.id, endpoint: parsed.data.endpoint, ...parsed.data.keys }, { onConflict: "endpoint" },
    ));
  } catch (e) {
    return failure(e, "Could not save this device. Try again.");
  }
  return { ok: "Push is on for this device." };
}

export async function unsubscribePush(endpoint: string): Promise<FormState> {
  const { user } = await requireUser();
  await must(adminClient().from("push_subscriptions").delete().eq("endpoint", endpoint).eq("user_id", user.id));
  return { ok: "Push is off for this device." };
}

const loadSettings = (userId: string) =>
  must<Settings & { telegram_link_code: string }>(
    adminClient().from("notification_settings").select("*").eq("user_id", userId).single(),
  );

export async function telegramLink(): Promise<{ url?: string; error?: string }> {
  const { user } = await requireUser();
  try {
    const [bot, s] = await Promise.all([telegram<{ username: string }>("getMe", {}), loadSettings(user.id)]);
    return { url: `https://t.me/${bot.username}?start=${s.telegram_link_code}` };
  } catch (e) {
    return failure(e, "Telegram isn't available. Check TELEGRAM_BOT_TOKEN on the server.");
  }
}

/** Matches the user's private code, so nobody can attach someone else's chat. */
export async function telegramVerify(): Promise<FormState> {
  const { user } = await requireUser();
  try {
    const s = await loadSettings(user.id);
    const updates = await telegram<{ message?: { text?: string; chat: { id: number } } }[]>(
      "getUpdates", { offset: -100, limit: 100, allowed_updates: ["message"] },
    );
    const hit = updates.findLast((u) => u.message?.text === `/start ${s.telegram_link_code}`);
    if (!hit?.message) return { error: "No message from you yet. Open the bot, press Start, then check again." };
    await must(adminClient().from("notification_settings")
      .update({ telegram_chat_id: String(hit.message.chat.id), telegram_enabled: true }).eq("user_id", user.id));
  } catch (e) {
    return failure(e, "Could not check Telegram. Try again.");
  }
  revalidatePath("/settings");
  return { ok: "Telegram connected." };
}

export async function telegramDisconnect() {
  const { user } = await requireUser();
  await must(adminClient().from("notification_settings").update({ telegram_chat_id: null }).eq("user_id", user.id));
  revalidatePath("/settings");
}

export async function sendTest(): Promise<FormState> {
  const { user } = await requireUser();
  const db = adminClient();
  try {
    const since = new Date(Date.now() - 20_000).toISOString();
    const recent = await must<unknown[]>(db.from("notification_logs").select("id").eq("user_id", user.id)
      .is("watch_rule_id", null).gte("created_at", since).limit(1));
    if (recent.length) return { error: "Wait a few seconds before sending another test." };
    const [settings, subs] = await Promise.all([
      loadSettings(user.id), must<unknown[]>(db.from("push_subscriptions").select("id").eq("user_id", user.id).limit(1)),
    ]);
    const channels = usableChannels(settings, subs.length > 0);
    if (!channels.length) return { error: "No channel is ready. Turn one on and set it up first." };
    const payload = { kind: "test" as const, demo: false, note: "Alerts will reach you here." };
    const results = await Promise.all(channels.map(async (channel) => {
      const id = crypto.randomUUID();
      const error = await deliver(db, channel, settings, payload, id).then(() => null, (e: Error) => e.message);
      await must(db.from("notification_logs").insert({
        id, user_id: user.id, channel, payload, attempts: 1, status: error ? "failed" : "sent",
        error_message: error, sent_at: error ? null : new Date().toISOString(),
      }));
      return { channel, error };
    }));
    revalidatePath("/settings");
    const bad = results.filter((r) => r.error);
    const good = results.filter((r) => !r.error).map((r) => r.channel).join(", ");
    return {
      ok: good ? `Sent to: ${good}.` : undefined,
      error: bad.length ? bad.map((b) => `${b.channel} failed (${b.error})`).join("; ") : undefined,
    };
  } catch (e) {
    return failure(e, "Could not send the test. Try again.");
  }
}

export async function sendRuleTest(ruleId: string): Promise<FormState> {
  const { user } = await requireUser();
  const id = z.uuid().parse(ruleId);
  const db = adminClient();
  try {
    const since = new Date(Date.now() - 15_000).toISOString();
    const recent = await must<unknown[]>(
      db.from("notification_logs").select("id").eq("user_id", user.id)
        .eq("watch_rule_id", id).gte("created_at", since).limit(1),
    );
    if (recent.length) return { error: "Wait a few seconds before testing this alert again." };

    const [rule, settings, subs] = await Promise.all([
      must<{
        id: string; movie_ids: string[]; theater_ids: string[]; target_dates: string[];
        mode: string; channels: Record<string, boolean>; cities: { name: string };
      }>(db.from("watch_rules").select("id, movie_ids, theater_ids, target_dates, mode, channels, cities(name)")
        .eq("id", id).eq("user_id", user.id).single()),
      loadSettings(user.id),
      must<unknown[]>(db.from("push_subscriptions").select("id").eq("user_id", user.id).limit(1)),
    ]);

    const channels = usableChannels(settings, subs.length > 0).filter((c) => rule.channels[c]);
    if (!channels.length) {
      return { error: "No channel enabled for this alert is set up yet. Check Settings." };
    }

    const [movies, theaters] = await Promise.all([
      rule.movie_ids.length
        ? must<{ title: string }[]>(db.from("movies").select("title").in("id", rule.movie_ids)) : [],
      rule.theater_ids.length
        ? must<{ name: string }[]>(db.from("theaters").select("name").in("id", rule.theater_ids)) : [],
    ]);
    const movieTitle = movies.map((m) => m.title).join(", ") || "Your movie";
    const where = theaters.length ? theaters.map((t) => t.name).join(", ") : rule.cities.name;
    const payload = {
      kind: "test" as const,
      demo: false,
      movie: movieTitle,
      city: rule.cities.name,
      date: rule.target_dates[0],
      note: `Test alert for ${movieTitle} (${where}). Your alert channels are working.`,
    };

    const results = await Promise.all(channels.map(async (channel) => {
      const logId = crypto.randomUUID();
      const error = await deliver(db, channel, settings, payload, logId).then(() => null, (e: Error) => e.message);
      await must(db.from("notification_logs").insert({
        id: logId, user_id: user.id, watch_rule_id: rule.id, channel, payload, attempts: 1,
        status: error ? "failed" : "sent", error_message: error, sent_at: error ? null : new Date().toISOString(),
      }));
      return { channel, error };
    }));

    const bad = results.filter((r) => r.error);
    const good = results.filter((r) => !r.error).map((r) => r.channel).join(", ");
    return {
      ok: good ? `Test sent to: ${good}.` : undefined,
      error: bad.length ? bad.map((b) => `${b.channel} failed (${b.error})`).join("; ") : undefined,
    };
  } catch (e) {
    return failure(e, "Could not send test alert. Try again.");
  }
}
