import { deleteRule, setRuleActive } from "@/app/actions";
import { RuleForm } from "@/components/rule-form";
import { syncCities, syncCity } from "@/lib/catalog";
import { getProvider } from "@/lib/providers";
import { currentUsage, loadKeys } from "@/lib/providers/keys";
import { checkAccount } from "@/lib/providers/serpapi";
import { adminClient, must } from "@/lib/supabase/admin";
import { requireUser } from "@/lib/supabase/server";
import { formatDate, localDate } from "@/lib/time";
import type { City, Movie, Theater, WatchRule } from "@/lib/types";

export default async function Watchlist() {
  const { supabase } = await requireUser();
  const provider = getProvider();
  const loadCities = () => must<City[]>(supabase.from("cities").select("*").eq("provider", provider.name).is("lat", null).order("name"));
  let cities = await loadCities();
  const needsSync = !cities.length || ((provider.isDemo || provider.freeform) && cities.length < (await provider.listCities()).length);
  if (needsSync) {
    await syncCities(adminClient(), provider).catch((e) => console.error(e));
    cities = await loadCities();
  }
  const now = new Date();
  const keys = provider.freeform ? await loadKeys(adminClient()) : [];
  const envSecrets = (process.env.SERPAPI_API_KEYS || process.env.SERPAPI_API_KEY || "")
    .split(",").map((k) => k.trim()).filter(Boolean);
  let envLeft = 0;
  if (provider.freeform && !keys.length && envSecrets.length) {
    const accounts = await Promise.all(envSecrets.map((s) => checkAccount(s).catch(() => null)));
    envLeft = accounts.reduce((n, a) => n + (a?.valid ? a.left : 0), 0);
  }
  const live = provider.freeform
    ? {
        keys: keys.filter((k) => k.is_active).map((k) => ({ id: k.id, label: k.label, left: currentUsage(k, now).left })),
        envLeft,
      }
    : undefined;
  const rules = await must<(WatchRule & { cities: City })[]>(
    supabase.from("watch_rules").select("*, cities(*)").order("created_at", { ascending: false }),
  );
  const names = new Map<string, string>();
  const lookup = async (table: "movies" | "theaters", column: "title" | "name", ids: string[]) => {
    if (!ids.length) return;
    const rows = await must<Record<string, string>[]>(supabase.from(table).select(`id, ${column}`).in("id", [...new Set(ids)]));
    for (const r of rows) names.set(r.id, r[column]);
  };
  await Promise.all([
    lookup("movies", "title", rules.flatMap((r) => r.movie_ids)),
    lookup("theaters", "name", rules.flatMap((r) => r.theater_ids)),
  ]);
  const list = (ids: string[]) => ids.map((id) => names.get(id) ?? "No longer listed").join(", ");
  const today = localDate(now);

  const defaultCity = cities.find((c) => c.external_id === "payyannur");
  let initialCatalog: { movies: Movie[]; theaters: Theater[] } | undefined;
  if (defaultCity) {
    await syncCity(adminClient(), provider, defaultCity.id).catch((e) => console.error(e));
    const [movies, theaters] = await Promise.all([
      must<Movie[]>(supabase.from("movies").select("*").eq("city_id", defaultCity.id).neq("status", "ended").order("title")),
      must<Theater[]>(supabase.from("theaters").select("*").eq("city_id", defaultCity.id).order("name")),
    ]);
    initialCatalog = { movies, theaters };
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
      <section className="card">
        <h1 className="mb-4 text-xl font-semibold">New alert</h1>
        {cities.length ? (
          <RuleForm
            cities={cities}
            today={today}
            live={live}
            defaultCityId={defaultCity?.id}
            initialCatalog={initialCatalog}
          />
        ) : (
          <p>No cities are available. The showtime source may be paused or misconfigured.</p>
        )}
      </section>
      <section>
        <h2 className="mb-3 text-xl font-semibold">Your alerts</h2>
        {!rules.length && <p className="text-muted">Nothing yet. Choose a movie and a date to start watching.</p>}
        <ul className="space-y-3">
          {rules.map((r) => {
            const expired = r.target_dates.length > 0 && r.target_dates.every((d) => d < today);
            const otherSource = r.cities.provider !== provider.name;
            const status = expired ? "Expired" : otherSource ? "Inactive: other source" : r.is_active ? "Watching" : "Paused";
            return (
              <li key={r.id} className="card !p-4">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-semibold">{list(r.movie_ids)}</h3>
                  <span className="shrink-0 text-sm text-muted">{status}</span>
                </div>
                <p className="mt-1 text-sm">
                  {r.target_dates.length ? r.target_dates.map(formatDate).join(" · ") : "Any upcoming date"}
                </p>
                <p className="text-sm text-muted">
                  {r.mode === "city_wide" ? `Any theater in ${r.cities.name}`
                    : r.mode === "nearest_theaters" ? `${r.cities.name}, within ${r.radius_km} km`
                      : `${[...(r.theater_ids.length ? [list(r.theater_ids)] : []), ...r.theater_queries.map((q) => `“${q}”`)].join(", ")}, ${r.cities.name}`}
                </p>
                <p className="text-sm text-muted">Every {r.poll_interval_minutes} min{r.api_key_id && `, using ${keys.find((k) => k.id === r.api_key_id)?.label ?? "one API key"} only`}</p>
                {(r.preferred_formats.length > 0 || r.preferred_time_slots.length > 0 || r.midnight_drop_mode) && (
                  <p className="text-sm text-muted">
                    {[...r.preferred_formats, ...r.preferred_time_slots, ...(r.midnight_drop_mode ? ["midnight drop"] : [])].join(", ")}
                  </p>
                )}
                <div className="mt-3 flex gap-2">
                  {!expired && !otherSource && (
                    <form action={setRuleActive.bind(null, r.id, !r.is_active)}>
                      <button className="btn-quiet">{r.is_active ? "Pause" : "Resume"}</button>
                    </form>
                  )}
                  <form action={deleteRule.bind(null, r.id)}><button className="btn-quiet">Delete</button></form>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
