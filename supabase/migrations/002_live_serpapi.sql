-- Live showtimes through SerpApi: API keys, per-alert intervals, nearest-theater alerts, daily heartbeat.
-- Run once in the Supabase SQL Editor, after 001.

-- Google lists showtimes without saying whether seats are left.
alter type public.availability add value if not exists 'listed';

-- ---------------------------------------------------------------- API keys (server only)
create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  label text not null check (length(label) between 1 and 60),
  provider text not null default 'serpapi' check (provider = 'serpapi'),
  api_key text not null,
  monthly_limit int not null default 250 check (monthly_limit between 1 and 1000000),
  used_this_month int not null default 0,
  month_key text not null default '',
  status text not null default 'ok' check (status in ('ok', 'exhausted', 'invalid')),
  is_active boolean not null default true,
  last_used_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (provider, api_key)
);
alter table public.api_keys enable row level security;
revoke all on public.api_keys from anon, authenticated;
grant all on public.api_keys to service_role;

-- Record one request. The count restarts, and an exhausted key recovers, when the month changes.
create function public.record_key_use(
  p_id uuid, p_month text, p_counted boolean, p_status text, p_error text
) returns void
language sql set search_path = '' as $$
  update public.api_keys set
    used_this_month = (case when month_key = p_month then used_this_month else 0 end) + p_counted::int,
    status = coalesce(p_status, case when month_key <> p_month and status = 'exhausted' then 'ok' else status end),
    month_key = p_month, last_used_at = now(), last_error = p_error
  where id = p_id;
$$;
revoke execute on function public.record_key_use(uuid, text, boolean, text, text) from public, anon, authenticated;
grant execute on function public.record_key_use(uuid, text, boolean, text, text) to service_role;

-- ---------------------------------------------------------------- catalog
-- Set only on "near me" places, which are searched by coordinates (rounded to about 1 km).
alter table public.cities add column lat double precision, add column lng double precision;
-- Distance from the "near me" place, as reported by Google. Google gives no theater coordinates.
alter table public.theaters add column distance_km double precision;
-- Why the last check found nothing, when the source can tell us.
alter table public.poll_targets add column note text;

-- ---------------------------------------------------------------- watch rules
alter table public.watch_rules
  add column poll_interval_minutes int not null default 15 check (poll_interval_minutes in (5, 15, 30, 60)),
  add column api_key_id uuid references public.api_keys on delete set null,
  add column radius_km int not null default 15 check (radius_km between 1 and 100),
  add column theater_queries text[] not null default '{}' check (cardinality(theater_queries) <= 10);
create index on public.watch_rules (api_key_id);

alter table public.watch_rules drop constraint watch_rules_mode_check;
alter table public.watch_rules add constraint watch_rules_mode_check
  check (mode in ('specific_theaters', 'city_wide', 'nearest_theaters'));
alter table public.watch_rules drop constraint watch_rules_check;
alter table public.watch_rules add constraint watch_rules_theaters_check
  check (mode <> 'specific_theaters' or cardinality(theater_ids) + cardinality(theater_queries) > 0);

-- ---------------------------------------------------------------- daily heartbeat
create table public.system_heartbeats (
  id uuid primary key default gen_random_uuid(),
  beat_date date not null unique,
  active_rules int not null,
  active_keys int not null,
  note text,
  created_at timestamptz not null default now()
);
alter table public.system_heartbeats enable row level security;
revoke all on public.system_heartbeats from anon, authenticated;
grant all on public.system_heartbeats to service_role;
