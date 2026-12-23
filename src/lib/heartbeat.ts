import type { SupabaseClient } from "@supabase/supabase-js";
import { loadKeys, monthKey, type ApiKeyRow } from "./providers/keys";
import { checkAccount } from "./providers/serpapi";
import { must } from "./supabase/admin";
import { addDays, localDate } from "./time";

const KEEP_DAYS = 30;

/** Copy a key's real usage from SerpApi, whose month starts on the account's own renewal day. */
export async function syncKey(db: SupabaseClient, key: ApiKeyRow, now: Date, fetcher: typeof fetch = fetch) {
  const account = await checkAccount(key.api_key, fetcher);
  await must(db.from("api_keys").update(
    account.valid
      ? { used_this_month: account.used, month_key: monthKey(now), status: account.left > 0 ? "ok" : "exhausted", last_error: null }
      : { status: "invalid", last_error: "SerpApi rejected this key" },
  ).eq("id", key.id));
  return account;
}

/** Once a day: write a row, so the database is never idle, and refresh every key's usage. */
export async function beat(db: SupabaseClient, now: Date = new Date(), fetcher: typeof fetch = fetch) {
  const today = localDate(now);
  const keys = await loadKeys(db);
  const rules = await must<{ id: string }[]>(db.from("watch_rules").select("id").eq("is_active", true));
  const row = { beat_date: today, active_rules: rules.length, active_keys: keys.filter((k) => k.is_active).length, note: null as string | null };
  // Write first: a slow SerpApi must not cost the day's heartbeat.
  await must(db.from("system_heartbeats").upsert({ ...row, created_at: now.toISOString() }, { onConflict: "beat_date" }));
  await must(db.from("system_heartbeats").delete().lt("beat_date", addDays(today, -KEEP_DAYS)));
  const synced = await Promise.allSettled(keys.map((k) => syncKey(db, k, now, fetcher)));
  const failed = synced.filter((r) => r.status === "rejected").length;
  if (failed) {
    row.note = `Could not refresh ${failed} of ${keys.length} API keys`;
    await must(db.from("system_heartbeats").update({ note: row.note }).eq("beat_date", today));
  }
  return row;
}
