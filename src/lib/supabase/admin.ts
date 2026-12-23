import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Server only. Bypasses row-level security. */
export function adminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    // While rendering, React answers a repeated identical GET from memory, even after a write. A signal opts out.
    global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? new AbortController().signal }) },
  });
}

type Result<T> = PromiseLike<{ data: T | null; error: { message: string } | null }>;

export async function must<T>(query: Result<T>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(`Database: ${error.message}`);
  return data as T;
}

/** Supabase returns at most 1000 rows per request; read every page. The query needs a stable order. */
export async function fetchAll<T>(page: (from: number, to: number) => Result<unknown[]>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const batch = (await must(page(rows.length, rows.length + 999))) as T[];
    rows.push(...batch);
    if (batch.length < 1000) return rows;
  }
}
