"use client";

import { useState, useTransition } from "react";
import { createRule, loadCity, type FormState, type RuleInput } from "@/app/actions";
import { addDays, formatDate } from "@/lib/time";
import { CHANNELS, FORMATS, TIME_SLOTS, type City, type Movie, type Theater } from "@/lib/types";
import { Message } from "./message";

const SLOT_LABEL = { morning: "Morning", matinee: "Matinee (12–4 PM)", evening: "Evening (4–8 PM)", night: "Night" };
const CHANNEL_LABEL = { push: "Push", telegram: "Telegram", email: "Email" };

const EMPTY = {
  mode: "specific_theaters", movie_ids: [], theater_ids: [], target_dates: [], preferred_time_slots: [],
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

function parseLocation(name: string) {
  const parts = name.split(" — ");
  if (parts.length === 2) return { district: parts[0], town: parts[1] };
  return { district: "Other Cities", town: name };
}

export function RuleForm({ cities, today }: { cities: City[]; today: string }) {
  const [district, setDistrict] = useState("");
  const [cityId, setCityId] = useState("");
  const [catalog, setCatalog] = useState<{ movies: Movie[]; theaters: Theater[] }>({ movies: [], theaters: [] });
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
            {!catalog.movies.length && <p className="text-sm text-muted">{pending ? "Loading…" : "No movies listed."}</p>}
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
          </Group>
          {rule.mode === "specific_theaters" && (
            <Group legend="Theaters">
              {catalog.theaters.map((t) => (
                <Chip key={t.id} checked={rule.theater_ids.includes(t.id)} onChange={() => set({ theater_ids: toggle(rule.theater_ids, t.id) })}>
                  {t.name}{t.area && ` · ${t.area}`}
                </Chip>
              ))}
              {!catalog.theaters.length && <p className="text-sm text-muted">{pending ? "Loading…" : "No theaters listed."}</p>}
            </Group>
          )}

          <Group legend="Alert me when">
            <Chip checked={rule.notify_on_open} onChange={() => set({ notify_on_open: !rule.notify_on_open })}>Booking opens</Chip>
            <Chip checked={rule.notify_on_new_show} onChange={() => set({ notify_on_new_show: !rule.notify_on_new_show })}>A showtime is added</Chip>
            <Chip checked={rule.notify_on_status_change} onChange={() => set({ notify_on_status_change: !rule.notify_on_status_change })}>Availability changes</Chip>
          </Group>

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
                  Midnight drop: keep checking fast from 1:30 to 6:30 AM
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
