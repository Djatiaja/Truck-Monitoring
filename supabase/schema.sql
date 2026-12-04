-- Jalankan script ini di Supabase Dashboard -> SQL Editor

-- 1. Tabel status frame terbaru per truk
create table if not exists public.trucks (
  truck_id text primary key,
  image_url text not null,
  image_path text not null,
  archive_url text,
  is_archived_frame boolean not null default false,
  updated_at bigint not null,
  captured_at bigint not null,
  seq integer not null default 1,
  size_bytes integer not null,
  content_type text not null,
  rssi double precision,
  battery double precision
);

-- 2. Tabel histori arsip frame (opsional bila archive=true)
create table if not exists public.truck_history (
  id text primary key,
  truck_id text not null references public.trucks(truck_id) on delete cascade,
  image_url text not null,
  image_path text not null,
  updated_at bigint not null,
  captured_at bigint not null,
  size_bytes integer not null,
  content_type text not null,
  rssi double precision,
  battery double precision
);

create index if not exists idx_truck_history_truck_updated
  on public.truck_history (truck_id, updated_at desc);

-- 3. Hak akses schema & tabel untuk anon, authenticated, dan service_role
grant usage on schema public to anon, authenticated, service_role;
grant select on public.trucks, public.truck_history to anon, authenticated;
grant all privileges on public.trucks, public.truck_history to service_role;

-- 4. Fungsi atomik untuk update frame + increment seq + ambil path lama
create or replace function public.upsert_truck_frame(
  p_truck_id text,
  p_image_url text,
  p_image_path text,
  p_archive_url text,
  p_is_archived_frame boolean,
  p_updated_at bigint,
  p_captured_at bigint,
  p_size_bytes integer,
  p_content_type text,
  p_rssi double precision,
  p_battery double precision
)
returns table (
  truck_id text,
  image_url text,
  image_path text,
  archive_url text,
  is_archived_frame boolean,
  updated_at bigint,
  captured_at bigint,
  seq integer,
  size_bytes integer,
  content_type text,
  rssi double precision,
  battery double precision,
  previous_image_path text,
  previous_is_archived_frame boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_prev_path text;
  v_prev_archived boolean;
begin
  select t.image_path, t.is_archived_frame
    into v_prev_path, v_prev_archived
    from public.trucks t
    where t.truck_id = p_truck_id
    for update;

  return query
  insert into public.trucks as t (
    truck_id, image_url, image_path, archive_url, is_archived_frame,
    updated_at, captured_at, seq, size_bytes, content_type, rssi, battery
  )
  values (
    p_truck_id, p_image_url, p_image_path, p_archive_url, p_is_archived_frame,
    p_updated_at, p_captured_at, 1, p_size_bytes, p_content_type, p_rssi, p_battery
  )
  on conflict on constraint trucks_pkey do update set
    image_url = excluded.image_url,
    image_path = excluded.image_path,
    archive_url = excluded.archive_url,
    is_archived_frame = excluded.is_archived_frame,
    updated_at = excluded.updated_at,
    captured_at = excluded.captured_at,
    seq = t.seq + 1,
    size_bytes = excluded.size_bytes,
    content_type = excluded.content_type,
    rssi = excluded.rssi,
    battery = excluded.battery
  returning
    t.truck_id,
    t.image_url,
    t.image_path,
    t.archive_url,
    t.is_archived_frame,
    t.updated_at,
    t.captured_at,
    t.seq,
    t.size_bytes,
    t.content_type,
    t.rssi,
    t.battery,
    v_prev_path,
    v_prev_archived;
end;
$$;

revoke all on function public.upsert_truck_frame(
  text, text, text, text, boolean, bigint, bigint, integer, text, double precision, double precision
) from public, anon, authenticated;

grant execute on function public.upsert_truck_frame(
  text, text, text, text, boolean, bigint, bigint, integer, text, double precision, double precision
) to service_role;

-- 5. Row Level Security (publik hanya read, write khusus service_role)
alter table public.trucks enable row level security;
alter table public.truck_history enable row level security;

drop policy if exists "Allow public read trucks" on public.trucks;
create policy "Allow public read trucks"
  on public.trucks for select
  to anon, authenticated
  using (true);

drop policy if exists "Allow public read truck_history" on public.truck_history;
create policy "Allow public read truck_history"
  on public.truck_history for select
  to anon, authenticated
  using (true);

-- 6. Aktifkan Supabase Realtime pada tabel trucks
do $$
begin
  alter publication supabase_realtime add table public.trucks;
exception
  when duplicate_object then null;
end $$;

-- 7. Bucket Supabase Storage (public read, write khusus service_role)
insert into storage.buckets (id, name, public)
values ('truck-frames', 'truck-frames', true)
on conflict (id) do update set public = true;

drop policy if exists "Public read truck-frames" on storage.objects;
create policy "Public read truck-frames"
  on storage.objects for select
  to public
  using (bucket_id = 'truck-frames');
