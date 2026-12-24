-- Repeat notification count and interval per alert rule.
-- Run once in the Supabase SQL Editor, after 002.

alter table public.watch_rules
  add column if not exists repeat_count int not null default 1 check (repeat_count between 1 and 20),
  add column if not exists repeat_interval_minutes int not null default 2 check (repeat_interval_minutes between 1 and 60);

alter table public.notification_logs
  add column if not exists send_after timestamptz not null default now();

create index if not exists notification_logs_pending_send_after_idx
  on public.notification_logs (send_after)
  where status = 'pending';
