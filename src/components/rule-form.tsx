"use client";

import { useState, useTransition } from "react";
import { createRule, loadCity, type FormState, type RuleInput } from "@/app/actions";
import { addDays, formatDate } from "@/lib/time";
import { searchesPerDay } from "@/lib/engine/schedule";
import { CHANNELS, FORMATS, INTERVALS, RADII, TIME_SLOTS, type City, type Movie, type Theater } from "@/lib/types";
import { Message } from "./message";

const SLOT_LABEL = { morning: "Morning", matinee: "Matinee (12–4 PM)", evening: "Evening (4–8 PM)", night: "Night" };
const CHANNEL_LABEL = { push: "Push", telegram: "Telegram", email: "Email" };

const EMPTY = {
  mode: "specific_theaters", movie_ids: [], movie_titles: [], theater_ids: [], theater_queries: [], origin: null,
  radius_km: 15, poll_interval_minutes: 15, api_key_id: null, target_dates: [], preferred_time_slots: [],
  preferred_formats: [], notify_on_open: true, notify_on_new_show: true, notify_on_status_change: false,
  midnight_drop_mode: false, channels: { push: true, telegram: true, email: true },
} satisfies Omit<RuleInput, "city_id">;

const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

function Chip(props: { checked: boolean; onChange: () => void; children: React.ReactNode; type?: "radio"; name?: string }) {
  return (
    <label className="chip">
      <input className="sr-only" type={props.type ?? "checkbox"} name={props.name} checked={props.checked} onChange={props.onChange} />
      {props.children}
    </label>
  );
}

function Group({ legend, children }: { legend: string; children: React.ReactNode }) {
  return (
    <fieldset>
      <legend className="legend">{legend}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}

/** Type a name and add it as a removable chip. */
function AddNames({ label, placeholder, names, onChange }: { label: string; placeholder: string; names: string[]; onChange: (names: string[]) => void }) {
  const [text, setText] = useState("");
  function add() {
    const name = text.trim();
    if (name && !names.some((n) => n.toLowerCase() === name.toLowerCase())) onChange([...names, name]);
    setText("");
  }
  return (
    <>
      {names.map((n) => <Chip key={n} checked onChange={() => onChange(names.filter((x) => x !== n))}>{n} ✕</Chip>)}
      <span className="flex w-full gap-2">
        <input
          className="input" aria-label={label} placeholder={placeholder} maxLength={100} value={text}
          onChange={(e) => setText(e.target.value)} onBlur={add}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            add();
          }}
        />
        <button type="button" className="btn-quiet" onClick={add}>Add</button>
      </span>
    </>
  );
}

function parseLocation(name: string) {
  const parts = name.split(" — ");
  if (parts.length === 2) return { district: parts[0], town: parts[1] };
  return { district: "Other Cities", town: name };
}

/** Present when showtimes come from Google through SerpApi. */
export type Live = { keys: { id: string; label: string; left: number }[]; envLeft?: number };

export function RuleForm({
  cities, today, live, defaultCityId, initialCatalog,
}: {
  cities: City[];
  today: string;
  live?: Live;
  defaultCityId?: string;
  initialCatalog?: { movies: Movie[]; theaters: Theater[] };
}) {
  const defaultCity = defaultCityId ? cities.find((c) => c.id === defaultCityId) : undefined;
  const [district, setDistrict] = useState(() => (defaultCity ? parseLocation(defaultCity.name).district : ""));
  const [cityId, setCityId] = useState(() => defaultCity?.id ?? "");
  const [catalog, setCatalog] = useState<{ movies: Movie[]; theaters: Theater[] }>(
    () => initialCatalog ?? { movies: [], theaters: [] },
  );
  const [rule, setRule] = useState<Omit<RuleInput, "city_id">>(EMPTY);
  const [anyDate, setAnyDate] = useState(false);
  const [state, setState] = useState<FormState>({});
  const [pending, start] = useTransition();
  const set = (patch: Partial<RuleInput>) => setRule((r) => ({ ...r, ...patch }));

  const grouped = new Map<string, { city: City; town: string }[]>();
  for (const c of cities) {
    const { district: d, town } = parseLocation(c.name);
    const list = grouped.get(d) ?? [];
    list.push({ city: c, town });
    grouped.set(d, list);
  }
  const districts = [...grouped.keys()].sort((a, b) =>
    a === "Other Cities" ? 1 : b === "Other Cities" ? -1 : a.localeCompare(b),
  );
  const towns = district ? (grouped.get(district) ?? []).sort((a, b) => a.town.localeCompare(b.town)) : [];

  const quickDates = Array.from({ length: 10 }, (_, i) => addDays(today, i));
  const dates = [...new Set([...quickDates, ...rule.target_dates])].sort();

  function chooseDistrict(next: string) {
    setDistrict(next);
    chooseCity("");
  }

  function chooseCity(id: string) {
    setCityId(id);
    setState({});
    set({ movie_ids: [], theater_ids: [] });
    setCatalog({ movies: [], theaters: [] });
    if (!id) return;
    start(async () => {
      try {
        const result = await loadCity(id);
        setCatalog(result);
        if (result.error) setState({ error: result.error });
      } catch {
        setState({ error: "Could not load this city. Try again." });
      }
    });
  }

  function locate() {
    if (!navigator.geolocation) return setState({ error: "This browser can't share your location." });
    setState({});
    navigator.geolocation.getCurrentPosition(
      // Rounded to about 1 km before it leaves the device.
      ({ coords }) => set({ origin: { lat: Number(coords.latitude.toFixed(2)), lng: Number(coords.longitude.toFixed(2)) } }),
      () => setState({ error: "Couldn't get your location. Allow it in your browser's site settings, then try again." }),
      { timeout: 15_000, maximumAge: 600_000 },
    );
  }

  const movieCount = Math.max(1, rule.movie_ids.length + rule.movie_titles.length);
  const perDay = searchesPerDay(rule.poll_interval_minutes, rule.midnight_drop_mode) * movieCount;
  const dbLeft = live?.keys.filter((k) => !rule.api_key_id || k.id === rule.api_key_id).reduce((n, k) => n + k.left, 0) ?? 0;
  const left = live?.keys.length ? dbLeft : (live?.envLeft ?? 0);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!anyDate && !rule.target_dates.length) return setState({ error: "Choose at least one date, or any upcoming date." });
    start(async () => {
      try {
        const result = await createRule({ ...rule, city_id: cityId, target_dates: anyDate ? [] : rule.target_dates });
        setState(result);
        if (result.ok) {
          setRule(EMPTY);
          setAnyDate(false);
        }
      } catch {
        setState({ error: "Could not save the alert. Try again." });
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="legend block">District / Region</span>
          <select className="input" value={district} onChange={(e) => chooseDistrict(e.target.value)} disabled={pending} required>
            <option value="">Choose a district</option>
            {districts.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>

        <label className="block">
          <span className="legend block">City / Town</span>
          <select className="input" value={cityId} onChange={(e) => chooseCity(e.target.value)} disabled={pending || !district} required>
            <option value="">{district ? "Choose a city / town" : "Pick a district first"}</option>
            {towns.map(({ city, town }) => <option key={city.id} value={city.id}>{town}</option>)}
          </select>
        </label>
      </div>

      {cityId && (
        <>
          <Group legend="Movies">
            {catalog.movies.map((m) => (
              <Chip key={m.id} checked={rule.movie_ids.includes(m.id)} onChange={() => set({ movie_ids: toggle(rule.movie_ids, m.id) })}>
                {m.title}{m.status === "upcoming" && " · upcoming"}
              </Chip>
            ))}
            {!live && !catalog.movies.length && <p className="text-sm text-muted">{pending ? "Loading…" : "No movies listed."}</p>}
            {live && (
              <AddNames
                label="Movie name" placeholder="Type a movie name, spelled as on Google"
                names={rule.movie_titles} onChange={(movie_titles) => set({ movie_titles })}
              />
            )}
          </Group>

          <Group legend="Dates">
            <Chip checked={anyDate} onChange={() => setAnyDate(!anyDate)}>Any date in the next 7 days</Chip>
            {!anyDate && (
              <>
                {dates.map((d) => (
                  <Chip key={d} checked={rule.target_dates.includes(d)} onChange={() => set({ target_dates: toggle(rule.target_dates, d) })}>
                    {formatDate(d)}
                  </Chip>
                ))}
                <label className="flex items-center gap-2 text-sm">
                  Later date
                  <input
                    className="input !w-auto" type="date" min={today}
                    onChange={(e) => {
                      const d = e.target.value;
                      if (d >= today && !rule.target_dates.includes(d)) set({ target_dates: [...rule.target_dates, d] });
                    }}
                  />
                </label>
              </>
            )}
          </Group>

          <Group legend="Where">
            <Chip type="radio" name="mode" checked={rule.mode === "specific_theaters"} onChange={() => set({ mode: "specific_theaters" })}>
              Theaters I choose
            </Chip>
            <Chip type="radio" name="mode" checked={rule.mode === "city_wide"} onChange={() => set({ mode: "city_wide" })}>
              Any theater in the city
            </Chip>
            {live && (
              <Chip type="radio" name="mode" checked={rule.mode === "nearest_theaters"} onChange={() => set({ mode: "nearest_theaters" })}>
                Theaters near me
              </Chip>
            )}
          </Group>
          {rule.mode === "specific_theaters" && (
            <Group legend="Theaters">
              {catalog.theaters.map((t) => (
                <Chip key={t.id} checked={rule.theater_ids.includes(t.id)} onChange={() => set({ theater_ids: toggle(rule.theater_ids, t.id) })}>
                  {t.name}{t.area && ` · ${t.area}`}
                </Chip>
              ))}
              {!live && !catalog.theaters.length && <p className="text-sm text-muted">{pending ? "Loading…" : "No theaters listed."}</p>}
              {live && (
                <AddNames
                  label="Theater name" placeholder="Or type part of a name, like PVR or Ragam"
                  names={rule.theater_queries} onChange={(theater_queries) => set({ theater_queries })}
                />
              )}
            </Group>
          )}
          {rule.mode === "nearest_theaters" && (
            <Group legend="Within">
              {RADII.map((km) => (
                <Chip key={km} type="radio" name="radius" checked={rule.radius_km === km} onChange={() => set({ radius_km: km })}>{km} km</Chip>
              ))}
              <span className="flex w-full flex-wrap items-center gap-3">
                <button type="button" className="btn-quiet" onClick={locate}>Use my current location</button>
                <span className="text-sm text-muted">
                  {rule.origin ? `Around ${rule.origin.lat}, ${rule.origin.lng}` : "Saved rounded to about 1 km."}
                </span>
              </span>
            </Group>
          )}

          <Group legend="Alert me when">
            <Chip checked={rule.notify_on_open} onChange={() => set({ notify_on_open: !rule.notify_on_open })}>{live ? "Showtimes appear" : "Booking opens"}</Chip>
            <Chip checked={rule.notify_on_new_show} onChange={() => set({ notify_on_new_show: !rule.notify_on_new_show })}>A showtime is added</Chip>
            {!live && (
              <Chip checked={rule.notify_on_status_change} onChange={() => set({ notify_on_status_change: !rule.notify_on_status_change })}>Availability changes</Chip>
            )}
          </Group>

          <Group legend="Check every">
            {INTERVALS.map((m) => (
              <Chip key={m} type="radio" name="interval" checked={rule.poll_interval_minutes === m} onChange={() => set({ poll_interval_minutes: m })}>
                {m} min
              </Chip>
            ))}
            {live && (
              <p className="w-full text-sm text-muted">
                About {perDay} searches a day. {left > 0
                  ? `Your ${left} remaining searches would last ${left < perDay ? "less than a day" : `about ${Math.floor(left / perDay)} ${Math.floor(left / perDay) === 1 ? "day" : "days"}`}, if nothing else uses them.`
                  : "No API key with searches left. Add one in Settings."}{" "}
                Checks slow to hourly once everything you chose has appeared.
              </p>
            )}
          </Group>
          {live && live.keys.length > 0 && (
            <label className="block">
              <span className="legend block">API key</span>
              <select className="input" value={rule.api_key_id ?? ""} onChange={(e) => set({ api_key_id: e.target.value || null })}>
                <option value="">Any active key</option>
                {live.keys.map((k) => <option key={k.id} value={k.id}>Only {k.label} ({k.left} left)</option>)}
              </select>
            </label>
          )}

          <Group legend="Send to">
            {CHANNELS.map((c) => (
              <Chip key={c} checked={rule.channels[c]} onChange={() => set({ channels: { ...rule.channels, [c]: !rule.channels[c] } })}>
                {CHANNEL_LABEL[c]}
              </Chip>
            ))}
          </Group>

          <details>
            <summary className="cursor-pointer font-medium">Time, format and overnight options</summary>
            <div className="mt-4 space-y-6">
              <Group legend="Show time (none means any)">
                {TIME_SLOTS.map((s) => (
                  <Chip key={s} checked={rule.preferred_time_slots.includes(s)} onChange={() => set({ preferred_time_slots: toggle(rule.preferred_time_slots, s) })}>
                    {SLOT_LABEL[s]}
                  </Chip>
                ))}
              </Group>
              <Group legend="Format (none means any)">
                {FORMATS.map((f) => (
                  <Chip key={f} checked={rule.preferred_formats.includes(f)} onChange={() => set({ preferred_formats: toggle(rule.preferred_formats, f) })}>
                    {f}
                  </Chip>
                ))}
              </Group>
              <Group legend="Overnight">
                <Chip checked={rule.midnight_drop_mode} onChange={() => set({ midnight_drop_mode: !rule.midnight_drop_mode })}>
                  Midnight drop: keep this pace from 1:30 to 6:30 AM
                </Chip>
              </Group>
            </div>
          </details>
        </>
      )}
      <Message state={state} />
      <button className="btn w-full" disabled={pending || !cityId}>{pending ? "Working…" : "Save alert"}</button>
    </form>
  );
}
