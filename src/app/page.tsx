import { deleteRule, setRuleActive } from "@/app/actions";
import { RuleForm } from "@/components/rule-form";
import { syncCities } from "@/lib/catalog";
import { getProvider } from "@/lib/providers";
import { adminClient, must } from "@/lib/supabase/admin";
import { requireUser } from "@/lib/supabase/server";
import { formatDate, localDate } from "@/lib/time";
import type { City, WatchRule } from "@/lib/types";

export default async function Watchlist() {
  const { supabase } = await requireUser();
  const provider = getProvider();
  const loadCities = () => must<City[]>(supabase.from("cities").select("*").eq("provider", provider.name).order("name"));
  let cities = await loadCities();
  const needsSync = !cities.length || (provider.isDemo && cities.length < (await provider.listCities()).length);
  if (needsSync) {
    await syncCities(adminClient(), provider).catch((e) => console.error(e));
    cities = await loadCities();
  }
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
  const today = localDate(new Date());

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
      <section className="card">
        <h1 className="mb-4 text-xl font-semibold">New alert</h1>
        {cities.length ? <RuleForm cities={cities} today={today} /> : (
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
                  {r.mode === "city_wide" ? `Any theater in ${r.cities.name}` : `${list(r.theater_ids)}, ${r.cities.name}`}
                </p>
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
