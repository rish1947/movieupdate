"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { syncCity } from "@/lib/catalog";
import { deliver, telegram, usableChannels, type Settings } from "@/lib/notify/send";
import { getProvider } from "@/lib/providers";
import { adminClient, must } from "@/lib/supabase/admin";
import { requireUser, userClient } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";
import { FORMATS, TIME_SLOTS, type Movie, type Theater } from "@/lib/types";

export type FormState = { ok?: string; error?: string };

const failure = (e: unknown, message: string): FormState => {
  console.error(e);
  return { error: message };
};

// ---------------------------------------------------------------- account
export async function authenticate(_: FormState, form: FormData): Promise<FormState> {
  const input = z.object({ email: z.email(), password: z.string().min(8) }).safeParse(Object.fromEntries(form));
  if (!input.success) return { error: "Enter a valid email and a password of at least 8 characters." };
  const supabase = await userClient();
  if (form.get("intent") === "signup") {
    const h = await headers();
    const origin = h.get("origin") ?? `https://${h.get("host")}`;
    const { data, error } = await supabase.auth.signUp({
      ...input.data, options: { emailRedirectTo: `${origin}/auth/callback` },
    });
    if (error) return { error: error.message };
    if (!data.session) return { ok: "Check your inbox and confirm your email, then sign in." };
  } else {
    const { error } = await supabase.auth.signInWithPassword(input.data);
    if (error) return { error: error.message };
  }
  redirect("/");
}

export async function signOut() {
  await (await userClient()).auth.signOut();
  redirect("/login");
}

// ---------------------------------------------------------------- watch rules
export async function loadCity(cityId: string): Promise<{ movies: Movie[]; theaters: Theater[]; error?: string }> {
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
  return { movies, theaters, error };
}

const ruleSchema = z.object({
  city_id: z.uuid(),
  mode: z.enum(["specific_theaters", "city_wide"]),
  movie_ids: z.array(z.uuid()).min(1, "Choose at least one movie.").max(20, "Choose at most 20 movies."),
  theater_ids: z.array(z.uuid()).max(50, "Choose at most 50 theaters."),
  target_dates: z.array(z.iso.date()).max(31, "Choose at most 31 dates."),
  preferred_time_slots: z.array(z.enum(TIME_SLOTS)),
  preferred_formats: z.array(z.enum(FORMATS)),
  notify_on_open: z.boolean(),
  notify_on_new_show: z.boolean(),
  notify_on_status_change: z.boolean(),
  midnight_drop_mode: z.boolean(),
  channels: z.object({ push: z.boolean(), telegram: z.boolean(), email: z.boolean() }),
}).refine((r) => r.mode === "city_wide" || r.theater_ids.length > 0, "Choose at least one theater, or watch the whole city.")
  .refine((r) => r.notify_on_open || r.notify_on_new_show || r.notify_on_status_change, "Choose at least one thing to be alerted about.")
  .refine((r) => Object.values(r.channels).some(Boolean), "Choose at least one way to be alerted.")
  .refine((r) => r.target_dates.every((d) => d >= localDate(new Date())), "Remove dates that have already passed.");
export type RuleInput = z.infer<typeof ruleSchema>;

export async function createRule(input: RuleInput): Promise<FormState> {
  const { supabase } = await requireUser();
  const parsed = ruleSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const r = parsed.data;
  if (r.mode === "city_wide") r.theater_ids = [];
  try {
    const inCity = async (table: "movies" | "theaters", ids: string[]) =>
      !ids.length || (await must<{ id: string }[]>(supabase.from(table).select("id").eq("city_id", r.city_id).in("id", ids)))
        .length === new Set(ids).size;
    if (!(await inCity("movies", r.movie_ids)) || !(await inCity("theaters", r.theater_ids))) {
      return { error: "Some choices are no longer listed in this city. Pick the city again." };
    }
    await must(supabase.from("watch_rules").insert({ ...r, target_dates: [...new Set(r.target_dates)].sort() }));
  } catch (e) {
    return failure(e, "Could not save the alert. Try again.");
  }
  revalidatePath("/");
  return { ok: "Alert saved. The first check runs within a couple of minutes." };
}

export async function setRuleActive(id: string, active: boolean) {
  const { supabase, user } = await requireUser();
  await must(supabase.from("watch_rules").update({ is_active: active }).eq("id", id).eq("user_id", user.id));
  revalidatePath("/");
}

export async function deleteRule(id: string) {
  const { supabase, user } = await requireUser();
  await must(supabase.from("watch_rules").delete().eq("id", id).eq("user_id", user.id));
  revalidatePath("/");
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
