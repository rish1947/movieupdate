import type { SupabaseClient } from "@supabase/supabase-js";
import { must } from "../supabase/admin";
import { localDate } from "../time";

export type KeyStatus = "ok" | "exhausted" | "invalid";
export type ApiKeyRow = {
  id: string; label: string; api_key: string; monthly_limit: number; used_this_month: number;
  month_key: string; status: KeyStatus; is_active: boolean; last_error: string | null; last_used_at: string | null;
};
/** What the browser may see of a key. */
export type ApiKeyView = Omit<ApiKeyRow, "api_key" | "month_key"> & { preview: string };

export type PoolKey = { id: string | null; secret: string };
export type KeyResult = { counted: boolean; status?: KeyStatus; error?: string };
export interface KeyPool {
  /** False when used-up keys cannot be remembered between runs. */
  readonly remembers: boolean;
  /** Usable keys, the one with most searches left first. `ids` limits the choice to those keys. */
  candidates(ids?: string[] | null): Promise<PoolKey[]>;
  record(key: PoolKey, result: KeyResult): Promise<void>;
}

export const monthKey = (now: Date) => localDate(now).slice(0, 7);

/** Usage as of now: last month's count and exhaustion no longer apply. */
export function currentUsage(k: Pick<ApiKeyRow, "month_key" | "used_this_month" | "status" | "monthly_limit">, now: Date) {
  const thisMonth = k.month_key === monthKey(now);
  const used = thisMonth ? k.used_this_month : 0;
  const status: KeyStatus =
    k.status === "invalid" ? "invalid" : (thisMonth && k.status === "exhausted") || used >= k.monthly_limit ? "exhausted" : "ok";
  return { used, status, left: status === "ok" ? k.monthly_limit - used : 0 };
}

export const maskKey = (key: string) => (key.length >= 20 ? `${key.slice(0, 4)}…${key.slice(-4)}` : "…");

export function toView(k: ApiKeyRow, now: Date): ApiKeyView {
  const { used, status } = currentUsage(k, now);
  return {
    id: k.id, label: k.label, preview: maskKey(k.api_key), monthly_limit: k.monthly_limit, used_this_month: used,
    status, is_active: k.is_active, last_error: k.last_error, last_used_at: k.last_used_at,
  };
}

export const loadKeys = (db: SupabaseClient) =>
  must<ApiKeyRow[]>(db.from("api_keys").select("*").eq("provider", "serpapi").order("created_at"));

/** Keys saved in Settings; SERPAPI_API_KEYS (comma-separated) or SERPAPI_API_KEY only while there are none. */
export function keyPool(
  db: SupabaseClient, env: Record<string, string | undefined>, clock: () => Date = () => new Date(),
): KeyPool {
  let loading: Promise<ApiKeyRow[]> | undefined;
  const dropped = new Set<string>();
  const envKeys = (env.SERPAPI_API_KEYS || env.SERPAPI_API_KEY || "").split(",").map((k) => k.trim()).filter(Boolean);
  let remembers = true;
  return {
    get remembers() { return remembers; },
    async candidates(ids) {
      const rows = await (loading ??= loadKeys(db));
      if (!rows.length) {
        remembers = false;
        return envKeys.filter((k) => !dropped.has(k)).map((secret) => ({ id: null, secret }));
      }
      const now = clock();
      return rows
        .filter((k) => k.is_active && (!ids || ids.includes(k.id)))
        .map((k) => ({ k, left: currentUsage(k, now).left }))
        .filter((x) => x.left > 0)
        .sort((a, b) => b.left - a.left)
        .map(({ k }) => ({ id: k.id, secret: k.api_key }));
    },
    async record(key, { counted, status, error }) {
      if (!key.id) {
        if (status) dropped.add(key.secret);
        return;
      }
      const month = monthKey(clock());
      const row = (await loading)?.find((k) => k.id === key.id);
      if (row) {
        row.used_this_month = (row.month_key === month ? row.used_this_month : 0) + Number(counted);
        row.month_key = month;
        row.status = status ?? row.status;
      }
      await must(db.rpc("record_key_use", {
        p_id: key.id, p_month: month, p_counted: counted, p_status: status ?? null, p_error: error ?? null,
      }));
    },
  };
}
