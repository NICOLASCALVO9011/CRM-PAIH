-- Solo para pruebas locales en Postgres sin Supabase: imita el almacenamiento de archivos (storage.buckets y storage.objects).
create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id),
  name text not null, owner uuid default auth.uid(), creado_en timestamptz default now(), unique (bucket_id, name));
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated, anon;
grant select, insert, update, delete on storage.objects to authenticated;
grant select on storage.buckets to authenticated, anon;
create policy leer_publico on storage.objects for select to authenticated, anon
  using (exists (select 1 from storage.buckets b where b.id = bucket_id and b.public));
