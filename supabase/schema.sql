-- SOS flood map: schema already applied to the Supabase project.
-- Run this in the SQL editor to recreate it in a fresh project.

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  lat double precision not null,
  lng double precision not null,
  photo_url text,
  water_level text,
  urgency text not null default 'yellow' check (urgency in ('red', 'yellow', 'green')),
  description text,
  status text not null default 'new' check (status in ('new', 'in_progress', 'done'))
);

alter table public.reports enable row level security;

-- Demo access model: anyone with the map link can read reports and change status.
-- Inserts happen only on the server with the service key.
create policy "reports are readable by everyone"
  on public.reports for select to anon, authenticated using (true);
create policy "status can be changed by everyone"
  on public.reports for update to anon, authenticated using (true) with check (true);

revoke all on public.reports from anon, authenticated;
grant select on public.reports to anon, authenticated;
grant update (status) on public.reports to anon, authenticated;

alter publication supabase_realtime add table public.reports;

-- Half-finished reports: the bot stores a photo or a location here until the other part arrives.
create table public.pending_reports (
  chat_id bigint primary key,
  photo_url text,
  water_level text,
  urgency text,
  description text,
  lat double precision,
  lng double precision,
  updated_at timestamptz not null default now()
);

alter table public.pending_reports enable row level security;
revoke all on public.pending_reports from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- MVP additions: resident comments, report owners, read-only public access
-- ---------------------------------------------------------------------------

alter table public.reports
  add column comment text,
  add column source text not null default 'telegram' check (source in ('telegram', 'web', 'seed'));

alter table public.pending_reports add column comment text;

-- Who sent a report from Telegram. Kept apart from `reports` so chat ids never reach the browser.
create table public.report_owners (
  report_id uuid primary key references public.reports (id) on delete cascade,
  chat_id bigint not null,
  created_at timestamptz not null default now()
);
create index report_owners_chat_idx on public.report_owners (chat_id, created_at desc);
alter table public.report_owners enable row level security;
revoke all on public.report_owners from anon, authenticated;

-- Status is changed only through the server API (which also notifies the resident).
drop policy "status can be changed by everyone" on public.reports;
revoke all on public.reports from anon, authenticated;

-- Public map: everything except the resident's comment (it can hold a phone number).
grant select (id, created_at, lat, lng, photo_url, water_level, urgency, description, status, source)
  on public.reports to anon;
-- Signed-in dispatchers also see the comment.
grant select on public.reports to authenticated;

-- True when the report's location falls inside the satellite-derived flood extent.
alter table public.reports add column in_flood_zone boolean;
grant select (in_flood_zone) on public.reports to anon;

-- Anti-spam: one row per counted action (bot photo, web report, sign-up attempt). Server only.
create table public.rate_events (
  id bigint generated always as identity primary key,
  key text not null,
  created_at timestamptz not null default now()
);
create index rate_events_key_time_idx on public.rate_events (key, created_at desc);
alter table public.rate_events enable row level security;
revoke all on public.rate_events from anon, authenticated;
