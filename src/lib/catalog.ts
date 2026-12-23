import type { SupabaseClient } from "@supabase/supabase-js";
import { ProviderBlockedError, type ProviderTheater, type ShowtimeProvider } from "./providers/types";
import { cooldownMinutes } from "./engine/schedule";
import { must } from "./supabase/admin";

const STALE_MS = 6 * 3_600_000;

export const slugify = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "item";

export async function isCoolingDown(db: SupabaseClient, provider: string, now: Date) {
  const state = await must<{ cooldown_until: string | null } | null>(
    db.from("provider_state").select("cooldown_until").eq("provider", provider).maybeSingle(),
  );
  return Boolean(state?.cooldown_until && new Date(state.cooldown_until) > now);
}

/** Pause all requests to the source. Returns the resume time and whether this starts a new pause. */
export async function startCooldown(db: SupabaseClient, provider: string, error: Error, now: Date) {
  const state = await must<{ consecutive_failures: number } | null>(
    db.from("provider_state").select("consecutive_failures").eq("provider", provider).maybeSingle(),
  );
  const failures = (state?.consecutive_failures ?? 0) + 1;
  const retryAfter = error instanceof ProviderBlockedError ? error.retryAfterSeconds : 0;
  const until = new Date(now.getTime() + cooldownMinutes(failures, retryAfter) * 60_000);
  await must(db.from("provider_state").upsert({
    provider, consecutive_failures: failures, cooldown_until: until.toISOString(), last_error: error.message,
  }));
  return { until, isNew: failures === 1 };
}

export async function upsertTheaters(db: SupabaseClient, cityId: string, theaters: ProviderTheater[]) {
  const unique = [...new Map(theaters.map((t) => [t.id, t])).values()];
  if (!unique.length) return new Map<string, string>();
  const rows = await must<{ id: string; external_id: string }[]>(
    db.from("theaters").upsert(
      unique.map((t) => ({
        city_id: cityId, external_id: t.id, name: t.name, area: t.area ?? null,
        ...(t.distanceKm === undefined ? {} : { distance_km: t.distanceKm }),
      })),
      { onConflict: "city_id,external_id" },
    ).select("id, external_id"),
  );
  return new Map(rows.map((r) => [r.external_id, r.id]));
}

async function guarded(db: SupabaseClient, provider: ShowtimeProvider, sync: () => Promise<void>) {
  if (await isCoolingDown(db, provider.name, new Date())) return;
  try {
    await sync();
  } catch (e) {
    if (e instanceof ProviderBlockedError) await startCooldown(db, provider.name, e, new Date());
    throw e;
  }
}

export async function syncCities(db: SupabaseClient, provider: ShowtimeProvider) {
  await guarded(db, provider, async () => {
    const cities = await provider.listCities();
    if (!cities.length) return;
    await must(db.from("cities").upsert(
      cities.map((c) => ({ provider: provider.name, external_id: c.id, name: c.name, slug: slugify(c.name) })),
      { onConflict: "provider,external_id" },
    ));
  });
}

/** Refresh a city's movies and theaters, at most once every six hours (unless still empty). */
export async function syncCity(db: SupabaseClient, provider: ShowtimeProvider, cityId: string) {
  const city = await must<{ external_id: string; catalog_synced_at: string | null }>(
    db.from("cities").select("external_id, catalog_synced_at").eq("id", cityId).eq("provider", provider.name).single(),
  );
  if (city.catalog_synced_at && Date.now() - Date.parse(city.catalog_synced_at) < STALE_MS) {
    const [m, t] = await Promise.all([
      must<{ id: string }[]>(db.from("movies").select("id").eq("city_id", cityId).neq("status", "ended").limit(1)),
      must<{ id: string }[]>(db.from("theaters").select("id").eq("city_id", cityId).limit(1)),
    ]);
    if (m.length || t.length) return;
  }
  await guarded(db, provider, async () => {
    const [movies, theaters] = await Promise.all([
      provider.listMovies(city.external_id), provider.listTheaters(city.external_id),
    ]);
    const now = new Date().toISOString();
    if (movies.length) {
      await must(db.from("movies").upsert(
        movies.map((m) => ({
          city_id: cityId, external_id: m.id, title: m.title, slug: slugify(m.title),
          status: m.status, poster_url: m.posterUrl ?? null, updated_at: now,
        })),
        { onConflict: "city_id,external_id" },
      ));
      await must(db.from("movies").update({ status: "ended" }).eq("city_id", cityId).lt("updated_at", now));
    }
    await upsertTheaters(db, cityId, theaters);
    await must(db.from("cities").update({ catalog_synced_at: now }).eq("id", cityId));
  });
}
