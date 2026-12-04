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
