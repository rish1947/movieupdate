"use client";

import { useState, useTransition } from "react";
import { createRule, loadCity, type FormState, type RuleInput } from "@/app/actions";
import { addDays, formatDate } from "@/lib/time";
import { CHANNELS, FORMATS, INTERVALS, RADII, TIME_SLOTS, type City, type Movie, type Theater } from "@/lib/types";
import { Message } from "./message";

const SLOT_LABEL = { morning: "Morning", matinee: "Matinee (12–4 PM)", evening: "Evening (4–8 PM)", night: "Night" };
const CHANNEL_LABEL = { push: "Push", telegram: "Telegram", email: "Email" };
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

type Catalog = { movies: Movie[]; theaters: Theater[]; openedDates: Record<string, string[]> };

function makeEmpty(today: string): Omit<RuleInput, "city_id"> {
  return {
    mode: "specific_theaters",
    movie_ids: [],
    movie_titles: [],
    theater_ids: [],
    theater_queries: [],
    origin: null,
    radius_km: 15,
    poll_interval_minutes: 15,
    repeat_count: 1,
    repeat_interval_minutes: 2,
    api_key_id: null,
    target_dates: [today],
    preferred_time_slots: [],
    preferred_formats: [],
    notify_on_open: true,
    notify_on_new_show: true,
    notify_on_status_change: false,
    midnight_drop_mode: false,
    channels: { push: true, telegram: true, email: true },
  };
}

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

function parseLocation(name: string) {
  const parts = name.split(" — ");
  if (parts.length === 2) return { district: parts[0], town: parts[1] };
  return { district: "Other Cities", town: name };
}

function suggestedDate(today: string, movieIds: string[], openedDates: Record<string, string[]>): string {
  if (!movieIds.length) return today;
  for (let i = 0; i < 14; i++) {
    const d = addDays(today, i);
    if (!movieIds.every((id) => (openedDates[id] ?? []).includes(d))) return d;
  }
  return addDays(today, 1);
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function CalendarPicker({
  today,
  selected,
  openedSet,
  viewMonth,
  onViewMonthChange,
  onToggleDate,
}: {
  today: string;
  selected: string[];
  openedSet: Set<string>;
  viewMonth: { year: number; month: number };
  onViewMonthChange: (next: { year: number; month: number }) => void;
  onToggleDate: (iso: string) => void;
}) {
  const { year, month } = viewMonth;
  const todayYear = Number(today.slice(0, 4));
  const todayMonth = Number(today.slice(5, 7)) - 1;
  const canPrev = year > todayYear || (year === todayYear && month > todayMonth);

  const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => `${year}-${pad2(month + 1)}-${pad2(i + 1)}`),
  ];

  function shiftMonth(delta: number) {
    const d = new Date(Date.UTC(year, month + delta, 1));
    onViewMonthChange({ year: d.getUTCFullYear(), month: d.getUTCMonth() });
  }

  return (
    <div className="w-full max-w-xs rounded-xl border border-line bg-bg p-3">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          className="btn-quiet !min-h-8 !px-2.5"
          disabled={!canPrev}
          onClick={() => shiftMonth(-1)}
          aria-label="Previous month"
        >
          ‹
        </button>
        <span className="text-sm font-semibold">{MONTH_NAMES[month]} {year}</span>
        <button
          type="button"
          className="btn-quiet !min-h-8 !px-2.5"
          onClick={() => shiftMonth(1)}
          aria-label="Next month"
        >
          ›
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted">
        {WEEKDAYS.map((w) => <div key={w} className="py-1 font-medium">{w}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {cells.map((iso, idx) => {
          if (!iso) return <div key={`e-${idx}`} />;
          const dayNum = Number(iso.slice(8, 10));
          const past = iso < today;
          const isSelected = selected.includes(iso);
          const isToday = iso === today;
          const isOpened = openedSet.has(iso);
          return (
            <button
              key={iso}
              type="button"
              disabled={past}
              title={isOpened ? "Already open" : undefined}
              onClick={() => onToggleDate(iso)}
              className={[
                "relative flex h-9 w-full flex-col items-center justify-center rounded-lg text-sm transition-colors",
                past
                  ? "cursor-default text-muted/40"
                  : isSelected
                    ? "cursor-pointer bg-accent font-semibold text-accent-ink"
                    : isToday
                      ? "cursor-pointer border border-accent bg-soft/40 font-medium hover:bg-soft"
                      : "cursor-pointer hover:bg-soft/60",
              ].join(" ")}
            >
              <span>{dayNum}</span>
              {isOpened && !past && (
                <span className={`h-1 w-1 rounded-full ${isSelected ? "bg-accent-ink" : "bg-accent"}`} />
              )}
            </button>
          );
        })}
      </div>
      {selected.length > 0 && (
        <p className="mt-2.5 text-xs text-muted">
          Selected: {[...selected].sort().map(formatDate).join(" · ")}
        </p>
      )}
    </div>
  );
}

export function RuleForm({
  cities, today, isLive, defaultCityId, initialCatalog,
}: {
  cities: City[];
  today: string;
  isLive?: boolean;
  defaultCityId?: string;
  initialCatalog?: Catalog;
}) {
  const defaultCity = defaultCityId ? cities.find((c) => c.id === defaultCityId) : undefined;
  const [district, setDistrict] = useState(() => (defaultCity ? parseLocation(defaultCity.name).district : ""));
  const [cityId, setCityId] = useState(() => defaultCity?.id ?? "");
  const [catalog, setCatalog] = useState<Catalog>(
    () => initialCatalog ?? { movies: [], theaters: [], openedDates: {} },
  );
  const [rule, setRule] = useState<Omit<RuleInput, "city_id">>(() => makeEmpty(today));
  const [dateTouched, setDateTouched] = useState(false);
  const [viewMonth, setViewMonth] = useState(() => ({
    year: Number(today.slice(0, 4)),
    month: Number(today.slice(5, 7)) - 1,
  }));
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

  const openedSet = new Set(rule.movie_ids.flatMap((id) => catalog.openedDates[id] ?? []));

  function chooseDistrict(next: string) {
    setDistrict(next);
    chooseCity("");
  }

  function chooseCity(id: string) {
    setCityId(id);
    setState({});
    setDateTouched(false);
    set({ movie_ids: [], theater_ids: [], target_dates: [today] });
    setCatalog({ movies: [], theaters: [], openedDates: {} });
    if (!id) return;
    start(async () => {
      try {
        const result = await loadCity(id);
        setCatalog({ movies: result.movies, theaters: result.theaters, openedDates: result.openedDates });
        if (result.error) setState({ error: result.error });
      } catch {
        setState({ error: "Could not load this city. Try again." });
      }
    });
  }

  function toggleMovie(movieId: string) {
    const nextMovieIds = toggle(rule.movie_ids, movieId);
    if (!dateTouched) {
      const nextDate = suggestedDate(today, nextMovieIds, catalog.openedDates);
      set({ movie_ids: nextMovieIds, target_dates: [nextDate] });
      setViewMonth({ year: Number(nextDate.slice(0, 4)), month: Number(nextDate.slice(5, 7)) - 1 });
    } else {
      set({ movie_ids: nextMovieIds });
    }
  }

  function toggleDate(iso: string) {
    setDateTouched(true);
    set({ target_dates: toggle(rule.target_dates, iso) });
  }

  function locate() {
    if (!navigator.geolocation) return setState({ error: "This browser can't share your location." });
    setState({});
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => set({ origin: { lat: Number(coords.latitude.toFixed(2)), lng: Number(coords.longitude.toFixed(2)) } }),
      () => setState({ error: "Couldn't get your location. Allow it in your browser's site settings, then try again." }),
      { timeout: 15_000, maximumAge: 600_000 },
    );
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!rule.target_dates.length) return setState({ error: "Choose at least one date on the calendar." });
    start(async () => {
      try {
        const result = await createRule({ ...rule, city_id: cityId, target_dates: rule.target_dates });
        setState(result);
        if (result.ok) {
          setRule(makeEmpty(today));
          setDateTouched(false);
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
              <Chip key={m.id} checked={rule.movie_ids.includes(m.id)} onChange={() => toggleMovie(m.id)}>
                {m.title}{m.status === "upcoming" && " · upcoming"}
              </Chip>
            ))}
            {!catalog.movies.length && (
              <p className="text-sm text-muted">{pending ? "Loading movies…" : "No movies found for this town right now."}</p>
            )}
          </Group>

          <fieldset>
            <legend className="legend">Date</legend>
            <CalendarPicker
              today={today}
              selected={rule.target_dates}
              openedSet={openedSet}
              viewMonth={viewMonth}
              onViewMonthChange={setViewMonth}
              onToggleDate={toggleDate}
            />
          </fieldset>

          <Group legend="Where">
            <Chip type="radio" name="mode" checked={rule.mode === "specific_theaters"} onChange={() => set({ mode: "specific_theaters" })}>
              Theaters I choose
            </Chip>
            <Chip type="radio" name="mode" checked={rule.mode === "city_wide"} onChange={() => set({ mode: "city_wide" })}>
              Any theater in the city
            </Chip>
            {isLive && (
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
              {!catalog.theaters.length && (
                <p className="text-sm text-muted">{pending ? "Loading theaters…" : "No theaters found for this town right now."}</p>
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
            <Chip checked={rule.notify_on_open} onChange={() => set({ notify_on_open: !rule.notify_on_open })}>{isLive ? "Showtimes appear" : "Booking opens"}</Chip>
            <Chip checked={rule.notify_on_new_show} onChange={() => set({ notify_on_new_show: !rule.notify_on_new_show })}>A showtime is added</Chip>
            {!isLive && (
              <Chip checked={rule.notify_on_status_change} onChange={() => set({ notify_on_status_change: !rule.notify_on_status_change })}>Availability changes</Chip>
            )}
          </Group>

          <Group legend="Check every">
            {INTERVALS.map((m) => (
              <Chip key={m} type="radio" name="interval" checked={rule.poll_interval_minutes === m} onChange={() => set({ poll_interval_minutes: m })}>
                {m} min
              </Chip>
            ))}
          </Group>

          <Group legend="Send to">
            {CHANNELS.map((c) => (
              <Chip key={c} checked={rule.channels[c]} onChange={() => set({ channels: { ...rule.channels, [c]: !rule.channels[c] } })}>
                {CHANNEL_LABEL[c]}
              </Chip>
            ))}
          </Group>

          <fieldset className="space-y-3">
            <legend className="legend">Repeat notification</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <span className="block text-sm text-muted">How many times</span>
                <div className="flex flex-wrap items-center gap-2">
                  {[1, 3, 5, 10].map((n) => (
                    <Chip key={n} type="radio" name="repeat_count" checked={rule.repeat_count === n} onChange={() => set({ repeat_count: n })}>
                      {n === 1 ? "1× (Once)" : `${n}×`}
                    </Chip>
                  ))}
                  <input
                    className="input !w-20"
                    type="number"
                    min={1}
                    max={20}
                    aria-label="Custom repeat count"
                    value={rule.repeat_count}
                    onChange={(e) => {
                      const v = Math.max(1, Math.min(20, Number(e.target.value) || 1));
                      set({ repeat_count: v });
                    }}
                  />
                </div>
              </div>

              {rule.repeat_count > 1 && (
                <div className="space-y-2">
                  <span className="block text-sm text-muted">Repeat interval (minutes)</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {[2, 5, 10, 15].map((m) => (
                      <Chip key={m} type="radio" name="repeat_interval" checked={rule.repeat_interval_minutes === m} onChange={() => set({ repeat_interval_minutes: m })}>
                        {m} min
                      </Chip>
                    ))}
                    <input
                      className="input !w-20"
                      type="number"
                      min={1}
                      max={60}
                      aria-label="Custom repeat interval in minutes"
                      value={rule.repeat_interval_minutes}
                      onChange={(e) => {
                        const v = Math.max(1, Math.min(60, Number(e.target.value) || 1));
                        set({ repeat_interval_minutes: v });
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
            {rule.repeat_count > 1 && (
              <p className="text-xs text-muted">
                When booking opens, you&apos;ll get {rule.repeat_count} notifications, every {rule.repeat_interval_minutes} min (pausing or deleting the alert stops remaining notifications).
              </p>
            )}
          </fieldset>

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
