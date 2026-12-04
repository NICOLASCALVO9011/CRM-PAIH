-- Enriquecer entidades con el REPS (Registro Especial de Prestadores de Servicios de Salud).
--
-- El administrador descarga del portal del REPS los archivos de prestadores (y, si quiere,
-- capacidad instalada y servicios) y los carga en Entidades › REPS. El CRM guarda una copia
-- resumida por prestador en «reps_prestadores» y con ella:
--   * completa camas, sedes, tipo, complejidad, municipio, NIT y gerente de las entidades que ya tiene;
--   * muestra los prestadores que aún no están en el CRM, por departamento, municipio y tamaño,
--     para crearlos como prospectos sin digitar.
--
-- Permisos: ver el REPS y prospectar requiere «entidades»; cargar o reemplazar la copia requiere «importar».
-- Ejecutar después de 20270110000000_permisos_roles.sql.

create table if not exists public.reps_prestadores (
  codigo_habilitacion text primary key check (codigo_habilitacion ~ '^[0-9]{10,12}$'),
  nit_base text not null default '' check (nit_base = '' or nit_base ~ '^[0-9]{5,15}$'),
  nombre text not null check (length(trim(nombre)) between 1 and 300),
  razon_social text not null default '' check (length(razon_social) <= 300),
  clase text not null default '' check (length(clase) <= 100),
  naturaleza text not null default '' check (naturaleza in ('', 'publica', 'privada', 'mixta')),
  es_ese boolean not null default false,
  municipio_codigo text check (municipio_codigo is null or municipio_codigo ~ '^[0-9]{5}$'),
  departamento text not null default '' check (length(departamento) <= 100),
  municipio text not null default '' check (length(municipio) <= 100),
  direccion text not null default '' check (length(direccion) <= 300),
  telefono text not null default '' check (length(telefono) <= 60),
  correo text not null default '' check (length(correo) <= 254),
  gerente text not null default '' check (length(gerente) <= 200),
  nivel text not null default '' check (length(nivel) <= 20),
  sedes integer check (sedes between 1 and 500),
  camas integer check (camas between 0 and 100000),
  camas_uci integer check (camas_uci between 0 and 100000),
  servicios integer check (servicios between 0 and 100000),
  complejidad text not null default '' check (complejidad in ('', 'Baja', 'Mediana', 'Alta')),
  servicios_clave text[] not null default '{}' check (cardinality(servicios_clave) <= 20),
  corte date,
  carga uuid,
  cargado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  cargado_en timestamptz not null default now()
);
create index if not exists reps_nit_idx on public.reps_prestadores (nit_base) where nit_base <> '';
create index if not exists reps_municipio_idx on public.reps_prestadores (municipio_codigo);
create index if not exists reps_camas_idx on public.reps_prestadores (camas desc nulls last);

alter table public.reps_prestadores enable row level security;
drop policy if exists reps_leer on public.reps_prestadores;
create policy reps_leer on public.reps_prestadores for select to authenticated
  using ((select public.es_miembro()) and (select public.tiene_permiso('entidades')));
drop policy if exists reps_cargar on public.reps_prestadores;
create policy reps_cargar on public.reps_prestadores for insert to authenticated
  with check ((select public.tiene_permiso('importar')));
drop policy if exists reps_actualizar on public.reps_prestadores;
create policy reps_actualizar on public.reps_prestadores for update to authenticated
  using ((select public.tiene_permiso('importar'))) with check ((select public.tiene_permiso('importar')));
drop policy if exists reps_borrar on public.reps_prestadores;
create policy reps_borrar on public.reps_prestadores for delete to authenticated
  using ((select public.tiene_permiso('importar')));
revoke all on public.reps_prestadores from anon;
revoke truncate on public.reps_prestadores from authenticated;

-- Quién cargó la copia lo pone la base de datos, no el navegador.
create or replace function public.sellar_reps()
returns trigger language plpgsql set search_path = public as $$
begin
  new.cargado_por := auth.uid();
  new.cargado_en := now();
  return new;
end $$;
drop trigger if exists sellar_reps on public.reps_prestadores;
create trigger sellar_reps before insert or update on public.reps_prestadores
  for each row execute function public.sellar_reps();

-- Vínculo de cada entidad con su prestador del REPS (sirve también cuando la entidad no tiene NIT).
alter table public.entidades
  add column if not exists reps_codigo text,
  add column if not exists reps_revisado timestamptz;
do $$ begin
  alter table public.entidades add constraint entidades_reps_codigo_formato
    check (reps_codigo is null or reps_codigo ~ '^[0-9]{10,12}$');
exception when duplicate_object then null; end $$;
create index if not exists entidades_reps_idx on public.entidades (reps_codigo) where reps_codigo is not null;

-- ---------------------------------------------------------------------------
-- Entidades del CRM que aparecen en el REPS: por código vinculado o por NIT.
-- Si un NIT tiene varios códigos, se toma el de más camas.
-- Respeta las reglas de cada tabla (security invoker).
-- ---------------------------------------------------------------------------
create or replace function public.reps_coincidencias()
returns table (entidad_id uuid, reps jsonb)
language sql stable security invoker set search_path = public as $$
  select distinct on (e.id) e.id, to_jsonb(r)
  from public.entidades e
  join public.reps_prestadores r
    on r.codigo_habilitacion = e.reps_codigo
    or (e.reps_codigo is null and e.nit <> '' and r.nit_base <> '' and r.nit_base = split_part(e.nit, '-', 1))
  order by e.id, (r.codigo_habilitacion = e.reps_codigo) desc nulls last, r.camas desc nulls last, r.codigo_habilitacion
$$;
revoke execute on function public.reps_coincidencias() from public, anon;
grant execute on function public.reps_coincidencias() to authenticated;

-- ---------------------------------------------------------------------------
-- Prestadores que todavía no están en el CRM, para prospectar.
-- p_naturaleza: 'publica', 'privada' o 'mixta'. Máximo 500 por consulta, los de más camas primero.
-- ---------------------------------------------------------------------------
create or replace function public.reps_prospectos(
  p_departamento text default null,
  p_municipio text default null,
  p_min_camas integer default null,
  p_naturaleza text default null,
  p_complejidad text default null,
  p_buscar text default null,
  p_limite integer default 200
)
returns setof public.reps_prestadores
language sql stable security invoker set search_path = public as $$
  select r.*
  from public.reps_prestadores r
  where (nullif(p_departamento, '') is null or left(r.municipio_codigo, 2) = p_departamento)
    and (nullif(p_municipio, '') is null or r.municipio_codigo = p_municipio)
    and (p_min_camas is null or coalesce(r.camas, 0) >= p_min_camas)
    and (nullif(p_naturaleza, '') is null or r.naturaleza = p_naturaleza)
    and (nullif(p_complejidad, '') is null or r.complejidad = p_complejidad)
    and (nullif(trim(p_buscar), '') is null
         or r.nombre ilike '%' || trim(p_buscar) || '%'
         or r.razon_social ilike '%' || trim(p_buscar) || '%'
         or r.nit_base = regexp_replace(p_buscar, '[^0-9]', '', 'g'))
    and not exists (
      select 1 from public.entidades e
      where e.reps_codigo = r.codigo_habilitacion
         or (r.nit_base <> '' and e.nit <> '' and split_part(e.nit, '-', 1) = r.nit_base)
    )
  order by r.camas desc nulls last, r.nombre
  limit least(greatest(coalesce(p_limite, 200), 1), 500)
$$;
revoke execute on function public.reps_prospectos(text, text, integer, text, text, text, integer) from public, anon;
grant execute on function public.reps_prospectos(text, text, integer, text, text, text, integer) to authenticated;

-- Resumen de la copia cargada: cuántos prestadores, de qué fecha de corte y cuándo se cargó.
create or replace function public.reps_resumen()
returns jsonb language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'prestadores', count(*),
    'con_camas', count(*) filter (where coalesce(camas, 0) > 0),
    'corte', max(corte),
    'cargado_en', max(cargado_en)
  )
  from public.reps_prestadores
$$;
revoke execute on function public.reps_resumen() from public, anon;
grant execute on function public.reps_resumen() to authenticated;

-- Borra lo que no vino en la última carga (prestadores cerrados o inactivos).
-- p_carga es el identificador que el navegador pone a todas las filas de una misma carga.
create or replace function public.reps_quitar_antiguos(p_carga uuid)
returns integer language plpgsql security invoker set search_path = public as $$
declare n integer;
begin
  if not public.tiene_permiso('importar') then
    raise exception 'Su rol no puede cargar el REPS.' using errcode = '42501';
  end if;
  if p_carga is null or not exists (select 1 from public.reps_prestadores where carga = p_carga) then
    raise exception 'La carga no existe: no se borró nada.';
  end if;
  delete from public.reps_prestadores where carga is distinct from p_carga;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.reps_quitar_antiguos(uuid) from public, anon;
grant execute on function public.reps_quitar_antiguos(uuid) to authenticated;
