-- Movie & theater booking alerts: initial schema.
-- Catalog and tracker data are written only by the server (service role).
-- Users can read them, and can read/write only their own rules and settings.

create type public.availability as enum ('available', 'filling_fast', 'almost_full', 'sold_out');
create type public.booking_event as enum ('booking_opened', 'new_show', 'status_change');

-- ---------------------------------------------------------------- catalog
create table public.cities (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  external_id text not null,
  name text not null,
  slug text not null,
  catalog_synced_at timestamptz,
  unique (provider, external_id)
);

create table public.movies (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null references public.cities on delete cascade,
  external_id text not null,
  title text not null,
  slug text not null,
  status text not null default 'now_showing' check (status in ('now_showing', 'upcoming', 'ended')),
  poster_url text,
  updated_at timestamptz not null default now(),
  unique (city_id, external_id)
);

create table public.theaters (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null references public.cities on delete cascade,
  external_id text not null,
  name text not null,
  area text,
  unique (city_id, external_id)
);

-- ---------------------------------------------------------------- user data
create table public.watch_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  city_id uuid not null references public.cities on delete cascade,
  mode text not null check (mode in ('specific_theaters', 'city_wide')),
  movie_ids uuid[] not null check (cardinality(movie_ids) between 1 and 20),
  theater_ids uuid[] not null default '{}' check (cardinality(theater_ids) <= 50),
  target_dates date[] not null default '{}' check (cardinality(target_dates) <= 31),
  preferred_time_slots text[] not null default '{}'
    check (preferred_time_slots <@ array['morning', 'matinee', 'evening', 'night']),
  preferred_formats text[] not null default '{}'
    check (preferred_formats <@ array['2D', '3D', 'IMAX', '4DX']),
  notify_on_open boolean not null default true,
  notify_on_new_show boolean not null default true,
  notify_on_status_change boolean not null default false,
  midnight_drop_mode boolean not null default false,
  channels jsonb not null default '{"push": true, "telegram": true, "email": true}',
  is_active boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  check (mode = 'city_wide' or cardinality(theater_ids) > 0),
  check (notify_on_open or notify_on_new_show or notify_on_status_change)
);
create index on public.watch_rules (user_id);
create index on public.watch_rules (is_active) where is_active;

-- A rule expires at the end (India time) of its last target date.
create function public.set_rule_expiry() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.expires_at := (
    select (max(d) + 1)::timestamp at time zone 'Asia/Kolkata' from unnest(new.target_dates) d
  );
  return new;
end $$;
create trigger watch_rules_expiry before insert or update of target_dates, expires_at
  on public.watch_rules for each row execute function public.set_rule_expiry();

create table public.notification_settings (
  user_id uuid primary key references auth.users on delete cascade,
  email text,
  email_enabled boolean not null default true,
  push_enabled boolean not null default true,
  telegram_enabled boolean not null default true,
  telegram_chat_id text,
  telegram_link_code text not null default replace(gen_random_uuid()::text, '-', '')
);

create function public.create_notification_settings() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notification_settings (user_id, email) values (new.id, new.email)
  on conflict do nothing;
  return new;
end $$;
create trigger create_notification_settings after insert on auth.users
  for each row execute function public.create_notification_settings();
insert into public.notification_settings (user_id, email)
  select id, email from auth.users on conflict do nothing;

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (user_id);

-- ---------------------------------------------------------------- tracker
create table public.showtime_snapshots (
  id uuid primary key default gen_random_uuid(),
  movie_id uuid not null references public.movies on delete cascade,
  theater_id uuid not null references public.theaters on delete cascade,
  external_id text not null,
  show_date date not null,
  show_time time not null,
  format text not null default '',
  language text,
  availability_status public.availability not null,
  booking_url text,
  is_listed boolean not null default true,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  unique (movie_id, theater_id, show_date, external_id)
);
create index on public.showtime_snapshots (movie_id, show_date);

create table public.opening_events (
  id uuid primary key default gen_random_uuid(),
  movie_id uuid not null references public.movies on delete cascade,
  theater_id uuid not null references public.theaters on delete cascade,
  showtime_id uuid references public.showtime_snapshots on delete cascade,
  event_type public.booking_event not null,
  show_date date not null,
  show_time time,
  previous_status public.availability,
  new_status public.availability,
  -- true when bookings were already open the first time this movie/date was checked,
  -- so detected_at is an upper bound and not the real opening time.
  is_baseline boolean not null default false,
  detected_at timestamptz not null
);
create index on public.opening_events (movie_id, show_date, detected_at desc);
create unique index one_opening_per_theater_date on public.opening_events (movie_id, theater_id, show_date)
  where event_type = 'booking_opened';

create table public.poll_targets (
  movie_id uuid not null references public.movies on delete cascade,
  show_date date not null,
  last_polled_at timestamptz not null,
  primary key (movie_id, show_date)
);

create table public.provider_state (
  provider text primary key,
  locked_until timestamptz not null default '-infinity',
  cooldown_until timestamptz,
  consecutive_failures int not null default 0,
  last_error text,
  last_run_at timestamptz
);

-- ---------------------------------------------------------------- alert outbox
create table public.alert_claims (
  key text primary key,
  user_id uuid not null references auth.users on delete cascade,
  watch_rule_id uuid references public.watch_rules on delete cascade,
  created_at timestamptz not null default now()
);
create index on public.alert_claims (watch_rule_id);

create table public.notification_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  watch_rule_id uuid references public.watch_rules on delete set null,
  event_id uuid references public.opening_events on delete set null,
  channel text not null check (channel in ('push', 'telegram', 'email')),
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts int not null default 0,
  error_message text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index on public.notification_logs (created_at) where status = 'pending';
create index on public.notification_logs (user_id, created_at desc);

-- ---------------------------------------------------------------- server functions
-- One poller at a time, even if scheduled runs overlap.
create function public.acquire_poll_lock(p_provider text, p_seconds int) returns boolean
language plpgsql set search_path = '' as $$
begin
  insert into public.provider_state (provider) values (p_provider) on conflict do nothing;
  update public.provider_state
    set locked_until = now() + make_interval(secs => p_seconds), last_run_at = now()
    where provider = p_provider and locked_until < now();
  return found;
end $$;

-- Store one fetch atomically, so an event can never be lost between two writes.
-- p_shows: [{id, theater_id, external_id, show_time, format, language, status, booking_url}]
-- p_events: [{theater_id, showtime_id, event_type, show_time, previous_status, new_status, is_baseline}]
create function public.record_poll(
  p_movie_id uuid, p_show_date date, p_now timestamptz, p_shows jsonb, p_events jsonb
) returns void
language plpgsql set search_path = '' as $$
begin
  update public.showtime_snapshots set is_listed = false
    where movie_id = p_movie_id and show_date = p_show_date and is_listed;

  insert into public.showtime_snapshots as s
    (id, movie_id, theater_id, external_id, show_date, show_time, format, language,
     availability_status, booking_url, first_seen_at, last_seen_at)
  select x.id, p_movie_id, x.theater_id, x.external_id, p_show_date, x.show_time,
         coalesce(x.format, ''), x.language, x.status, x.booking_url, p_now, p_now
  from jsonb_to_recordset(p_shows) as x(
    id uuid, theater_id uuid, external_id text, show_time time, format text,
    language text, status public.availability, booking_url text)
  on conflict (movie_id, theater_id, show_date, external_id) do update set
    show_time = excluded.show_time, format = excluded.format, language = excluded.language,
    availability_status = excluded.availability_status, booking_url = excluded.booking_url,
    is_listed = true, last_seen_at = excluded.last_seen_at;

  insert into public.opening_events
    (movie_id, theater_id, showtime_id, event_type, show_date, show_time,
     previous_status, new_status, is_baseline, detected_at)
  select p_movie_id, e.theater_id, e.showtime_id, e.event_type, p_show_date, e.show_time,
         e.previous_status, e.new_status, coalesce(e.is_baseline, false), p_now
  from jsonb_to_recordset(p_events) as e(
    theater_id uuid, showtime_id uuid, event_type public.booking_event, show_time time,
    previous_status public.availability, new_status public.availability, is_baseline boolean)
  on conflict do nothing;

  insert into public.poll_targets (movie_id, show_date, last_polled_at)
  values (p_movie_id, p_show_date, p_now)
  on conflict (movie_id, show_date) do update set last_polled_at = excluded.last_polled_at;
end $$;

-- Claim an alert's dedupe keys and queue its deliveries together. Returns false,
-- queueing nothing, if any key was already claimed.
create function public.enqueue_alert(
  p_user_id uuid, p_rule_id uuid, p_event_id uuid, p_keys text[], p_channels text[], p_payload jsonb
) returns boolean
language plpgsql set search_path = '' as $$
begin
  begin
    insert into public.alert_claims (key, user_id, watch_rule_id)
      select distinct k, p_user_id, p_rule_id from unnest(p_keys) k;
  exception when unique_violation then
    return false;
  end;
  insert into public.notification_logs (user_id, watch_rule_id, event_id, channel, payload)
    select p_user_id, p_rule_id, p_event_id, c, p_payload from unnest(p_channels) c;
  return true;
end $$;

-- ---------------------------------------------------------------- access control
revoke execute on function public.acquire_poll_lock(text, int) from public, anon, authenticated;
revoke execute on function public.record_poll(uuid, date, timestamptz, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.enqueue_alert(uuid, uuid, uuid, text[], text[], jsonb) from public, anon, authenticated;
revoke execute on function public.create_notification_settings() from public, anon, authenticated;
grant execute on function public.acquire_poll_lock(text, int) to service_role;
grant execute on function public.record_poll(uuid, date, timestamptz, jsonb, jsonb) to service_role;
grant execute on function public.enqueue_alert(uuid, uuid, uuid, text[], text[], jsonb) to service_role;

alter table public.cities enable row level security;
alter table public.movies enable row level security;
alter table public.theaters enable row level security;
alter table public.watch_rules enable row level security;
alter table public.notification_settings enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.showtime_snapshots enable row level security;
alter table public.opening_events enable row level security;
alter table public.poll_targets enable row level security;
alter table public.provider_state enable row level security;
alter table public.alert_claims enable row level security;
alter table public.notification_logs enable row level security;

revoke all on
  public.cities, public.movies, public.theaters, public.watch_rules, public.notification_settings,
  public.push_subscriptions, public.showtime_snapshots, public.opening_events, public.poll_targets,
  public.provider_state, public.alert_claims, public.notification_logs
from anon, authenticated;

grant all on
  public.cities, public.movies, public.theaters, public.watch_rules, public.notification_settings,
  public.push_subscriptions, public.showtime_snapshots, public.opening_events, public.poll_targets,
  public.provider_state, public.alert_claims, public.notification_logs
to service_role;

grant select on
  public.cities, public.movies, public.theaters, public.showtime_snapshots, public.opening_events,
  public.poll_targets, public.provider_state, public.watch_rules, public.notification_settings,
  public.notification_logs
to authenticated;
grant insert, delete on public.watch_rules to authenticated;
grant update (is_active) on public.watch_rules to authenticated;
grant update (email, email_enabled, push_enabled, telegram_enabled)
  on public.notification_settings to authenticated;

create policy "read catalog" on public.cities for select to authenticated using (true);
create policy "read catalog" on public.movies for select to authenticated using (true);
create policy "read catalog" on public.theaters for select to authenticated using (true);
create policy "read tracker" on public.showtime_snapshots for select to authenticated using (true);
create policy "read tracker" on public.opening_events for select to authenticated using (true);
create policy "read tracker" on public.poll_targets for select to authenticated using (true);
create policy "read tracker" on public.provider_state for select to authenticated using (true);
create policy "own rules" on public.watch_rules for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own settings" on public.notification_settings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own logs" on public.notification_logs for select to authenticated
  using (user_id = (select auth.uid()));
