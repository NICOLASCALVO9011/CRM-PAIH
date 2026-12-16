-- Depuración del REPS antes de crear entidades (pedido de Nicolas, 2026-12-16).
--
-- La copia del REPS nunca entra directo al CRM; esta migración cierra lo que todavía se podía colar:
--   1. Un mismo NIT con varios códigos de habilitación sale una sola vez (el de más camas) y muestra los demás.
--   2. Aviso de entidad parecida: el CRM ya tiene una entidad del mismo municipio con el mismo nombre clave
--      (sin tildes, mayúsculas, «S.A.S.», «ESE», «Clínica»…), aunque no tenga NIT.
--   3. Lista de excluidos: lo que alguien descarta no vuelve a salir en Entidades › REPS ni en el agente,
--      aunque se cargue el REPS otra vez. Restaurar exige «importar». Todo queda en la auditoría.
--   4. Informe de calidad de cada carga (lo calcula el navegador al leer los archivos; aquí se guarda).
--
-- Ejecutar después de 20270420000000_agente_comercial.sql. Lógica en SQL simple (sin extensiones), portable.

-- ---------------------------------------------------------------------------
-- Nombre clave: el mismo criterio de src/lib/similares.ts (palabrasClave).
-- ---------------------------------------------------------------------------
create or replace function public.nombre_clave(p text)
returns text language plpgsql immutable set search_path = public as $$
declare
  t text;
  todas text[];
  utiles text[];
begin
  t := lower(coalesce(p, ''));
  t := translate(t, 'áàäâãéèëêíìïîóòöôõúùüûç', 'aaaaaeeeeiiiiooooouuuuc');
  t := regexp_replace(t, '\m([a-z])\.(?=[a-z]\.)', '\1', 'g');      -- S.A.S. → sas
  t := regexp_replace(t, '[^a-z0-9ñ ]+', ' ', 'g');
  todas := array_remove(regexp_split_to_array(trim(t), '\s+'), '');
  select coalesce(array_agg(x), '{}') into utiles from unnest(todas) x
  where x <> all (array['clinica', 'hospital', 'ese', 'ips', 'sas', 'sa', 'ltda', 'limitada', 'de', 'del', 'la', 'las', 'el', 'los',
                        'y', 'e', 'nivel', 'empresa', 'social', 'estado', 'centro', 'medico', 'medica', 'salud', 'institucion',
                        'prestadora', 'servicios', 'fundacion', 'corporacion', 'unidad', 'sede', 'nit']);
  return array_to_string(case when cardinality(utiles) > 0 then utiles else todas end, ' ');
end $$;
revoke execute on function public.nombre_clave(text) from public, anon;
grant execute on function public.nombre_clave(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Excluidos
-- ---------------------------------------------------------------------------
create table if not exists public.reps_excluidos (
  codigo_habilitacion text primary key check (codigo_habilitacion ~ '^[0-9]{10,12}$'),
  nit_base text not null default '' check (nit_base = '' or nit_base ~ '^[0-9]{5,15}$'),
  nombre text not null default '' check (length(nombre) <= 300),
  motivo text not null check (length(trim(motivo)) between 3 and 300),
  excluido_por uuid references public.perfiles (id) on delete set null,
  excluido_en timestamptz not null default now()
);
create index if not exists reps_excluidos_nit_idx on public.reps_excluidos (nit_base) where nit_base <> '';
alter table public.reps_excluidos enable row level security;
drop policy if exists reps_excluidos_ver on public.reps_excluidos;
create policy reps_excluidos_ver on public.reps_excluidos for select to authenticated
  using ((select public.es_miembro()) and (select public.tiene_permiso('entidades')));
revoke all on public.reps_excluidos from anon;
revoke insert, update, delete on public.reps_excluidos from authenticated;
grant select on public.reps_excluidos to authenticated;

-- ¿Está excluido este prestador (por su código o por su NIT)?
create or replace function public.reps_esta_excluido(p_codigo text, p_nit text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.reps_excluidos x
                 where x.codigo_habilitacion = p_codigo or (coalesce(p_nit, '') <> '' and x.nit_base = p_nit))
$$;
revoke execute on function public.reps_esta_excluido(text, text) from public, anon, authenticated;

create or replace function public.reps_excluir(p_codigos text[], p_motivo text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  if not (public.es_miembro() and public.tiene_permiso('entidades')) then
    raise exception 'Sin permiso para excluir prestadores.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_motivo, ''))) not between 3 and 300 then
    raise exception 'Escriba el motivo (3 a 300 letras).' using errcode = '22023';
  end if;
  if cardinality(coalesce(p_codigos, '{}')) not between 1 and 500 then
    raise exception 'Elija entre 1 y 500 prestadores.' using errcode = '22023';
  end if;
  with nuevos as (
    insert into public.reps_excluidos (codigo_habilitacion, nit_base, nombre, motivo, excluido_por)
    select r.codigo_habilitacion, r.nit_base, r.nombre, trim(p_motivo), auth.uid()
    from public.reps_prestadores r where r.codigo_habilitacion = any (p_codigos)
    on conflict (codigo_habilitacion) do nothing
    returning codigo_habilitacion, nombre
  ), aud as (
    insert into public.auditoria (actor_id, tabla, registro_id, etiqueta, operacion, cambios)
    select auth.uid(), 'reps_excluidos', codigo_habilitacion, left('REPS · excluido · ' || nombre, 200), 'crear',
           jsonb_build_object('motivo', jsonb_build_array(null, trim(p_motivo)))
    from nuevos returning 1
  )
  select count(*) into n from aud;
  return n;
end $$;

create or replace function public.reps_restaurar(p_codigo text)
returns void language plpgsql security definer set search_path = public as $$
declare
  x public.reps_excluidos;
begin
  if not (public.es_miembro() and public.tiene_permiso('importar')) then
    raise exception 'Solo quien carga el REPS puede restaurar excluidos.' using errcode = '42501';
  end if;
  delete from public.reps_excluidos where codigo_habilitacion = p_codigo returning * into x;
  if x.codigo_habilitacion is null then raise exception 'Ese prestador no está excluido.' using errcode = '22023'; end if;
  insert into public.auditoria (actor_id, tabla, registro_id, etiqueta, operacion, cambios)
  values (auth.uid(), 'reps_excluidos', x.codigo_habilitacion, left('REPS · restaurado · ' || x.nombre, 200), 'eliminar',
          jsonb_build_object('motivo', jsonb_build_array(x.motivo, null)));
end $$;

-- ---------------------------------------------------------------------------
-- Prospectos depurados: uno por NIT, sin excluidos ni descartados por el agente, con aviso de parecida.
-- Devuelve cada prestador como JSON con tres datos más: otros_codigos, camas_total y parecida.
-- ---------------------------------------------------------------------------
create or replace function public.reps_prospectos_depurados(
  p_departamento text default null,
  p_municipio text default null,
  p_min_camas integer default null,
  p_naturaleza text default null,
  p_complejidad text default null,
  p_buscar text default null,
  p_limite integer default 200
)
returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.es_miembro() and public.tiene_permiso('entidades')) then
    raise exception 'Sin permiso para ver el REPS.' using errcode = '42501';
  end if;
  return query
  with base as (
    select r.*
    from public.reps_prestadores r
    where (nullif(p_departamento, '') is null or left(r.municipio_codigo, 2) = p_departamento)
      and (nullif(p_municipio, '') is null or r.municipio_codigo = p_municipio)
      and (nullif(p_naturaleza, '') is null or r.naturaleza = p_naturaleza)
      and (nullif(p_complejidad, '') is null or r.complejidad = p_complejidad)
      and (nullif(trim(p_buscar), '') is null
           or r.nombre ilike '%' || trim(p_buscar) || '%'
           or r.razon_social ilike '%' || trim(p_buscar) || '%'
           or r.nit_base = regexp_replace(p_buscar, '[^0-9]', '', 'g'))
      and not exists (
        select 1 from public.entidades e
        where e.reps_codigo = r.codigo_habilitacion
           or (r.nit_base <> '' and e.nit <> '' and split_part(e.nit, '-', 1) = r.nit_base))
      and not public.reps_esta_excluido(r.codigo_habilitacion, r.nit_base)
      and not exists (select 1 from public.agente_prospectos a
                      where a.codigo_habilitacion = r.codigo_habilitacion and a.estado = 'descartado')
  ), grupos as (
    -- Todos los códigos del mismo NIT en la copia (aunque no pasen los filtros), para mostrarlos juntos.
    select b.codigo_habilitacion,
           (select coalesce(jsonb_agg(jsonb_build_object('codigo', o.codigo_habilitacion, 'nombre', o.nombre,
                                                         'municipio', o.municipio, 'camas', o.camas)
                                      order by o.camas desc nulls last), '[]')
            from public.reps_prestadores o
            where b.nit_base <> '' and o.nit_base = b.nit_base and o.codigo_habilitacion <> b.codigo_habilitacion) as otros,
           (select sum(o.camas) from public.reps_prestadores o
            where o.codigo_habilitacion = b.codigo_habilitacion or (b.nit_base <> '' and o.nit_base = b.nit_base)) as camas_total,
           row_number() over (partition by case when b.nit_base <> '' then b.nit_base else b.codigo_habilitacion end
                              order by b.camas desc nulls last, b.codigo_habilitacion) as orden
    from base b
  )
  select to_jsonb(b) - 'carga' - 'cargado_por'
         || jsonb_build_object(
              'otros_codigos', g.otros,
              'camas_total', g.camas_total,
              'parecida', (select jsonb_build_object('id', e.id, 'nombre', e.nombre)
                           from public.entidades e
                           where e.municipio_codigo = b.municipio_codigo
                             and public.nombre_clave(e.nombre) = public.nombre_clave(b.nombre)
                           limit 1))
  from base b join grupos g using (codigo_habilitacion)
  where g.orden = 1
    and (p_min_camas is null or coalesce(g.camas_total, 0) >= p_min_camas)
  order by g.camas_total desc nulls last, b.nombre
  limit least(greatest(coalesce(p_limite, 200), 1), 500);
end $$;

create or replace function public.reps_excluidos_lista()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.es_miembro() and public.tiene_permiso('entidades')) then
    raise exception 'Sin permiso para ver el REPS.' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
            'codigo', x.codigo_habilitacion, 'nit_base', x.nit_base, 'nombre', x.nombre, 'motivo', x.motivo,
            'excluido_en', x.excluido_en, 'excluido_por', coalesce(p.nombre, '')) order by x.excluido_en desc), '[]')
          from public.reps_excluidos x left join public.perfiles p on p.id = x.excluido_por);
end $$;

-- ---------------------------------------------------------------------------
-- Informe de calidad de cada carga
-- ---------------------------------------------------------------------------
create table if not exists public.reps_cargas (
  id bigint generated always as identity primary key,
  cargado_por uuid references public.perfiles (id) on delete set null,
  cargado_en timestamptz not null default now(),
  informe jsonb not null check (jsonb_typeof(informe) = 'object' and length(informe::text) <= 20000)
);
alter table public.reps_cargas enable row level security;
drop policy if exists reps_cargas_ver on public.reps_cargas;
create policy reps_cargas_ver on public.reps_cargas for select to authenticated
  using ((select public.es_miembro()) and (select public.tiene_permiso('entidades')));
revoke all on public.reps_cargas from anon;
revoke insert, update, delete on public.reps_cargas from authenticated;
grant select on public.reps_cargas to authenticated;

create or replace function public.reps_registrar_carga(p_informe jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  k text;
begin
  if not (public.es_miembro() and public.tiene_permiso('importar')) then
    raise exception 'Sin permiso para cargar el REPS.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_informe) <> 'object' or length(p_informe::text) > 20000 then
    raise exception 'Informe inválido.' using errcode = '22023';
  end if;
  -- Solo números: el informe es un conteo, no datos de prestadores.
  for k in select jsonb_object_keys(p_informe) loop
    if jsonb_typeof(p_informe -> k) <> 'number' then raise exception 'Informe inválido.' using errcode = '22023'; end if;
  end loop;
  insert into public.reps_cargas (cargado_por, informe) values (auth.uid(), p_informe) returning id into v_id;
  delete from public.reps_cargas where id not in (select id from public.reps_cargas order by id desc limit 50);
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- El agente comercial respeta los excluidos y las entidades con nombre clave igual en el mismo municipio.
-- (Misma función de 20270420 con dos condiciones más.)
-- ---------------------------------------------------------------------------
create or replace function public.agente_candidatos_internos(p_limite integer)
returns table (prestador public.reps_prestadores, puntaje integer, razones text[])
language sql stable security definer set search_path = public as $$
  select r, s.puntaje, s.razones
  from public.agente_config c
  cross join public.reps_prestadores r
  cross join lateral public.agente_puntaje(r, c) s
  where c.id = 1
    and (cardinality(c.departamentos) = 0 or left(r.municipio_codigo, 2) = any (c.departamentos))
    and coalesce(r.camas, 0) >= c.min_camas
    and (cardinality(c.naturalezas) = 0 or r.naturaleza = any (c.naturalezas))
    and (cardinality(c.complejidades) = 0 or r.complejidad = any (c.complejidades))
    and r.clase !~* 'independiente'
    and not exists (
      select 1 from public.entidades e
      where e.reps_codigo = r.codigo_habilitacion
         or (r.nit_base <> '' and e.nit <> '' and split_part(e.nit, '-', 1) = r.nit_base)
         or (e.municipio_codigo = r.municipio_codigo and public.nombre_clave(e.nombre) = public.nombre_clave(r.nombre)))
    and not public.reps_esta_excluido(r.codigo_habilitacion, r.nit_base)
    and not exists (
      select 1 from public.agente_prospectos a
      where a.codigo_habilitacion = r.codigo_habilitacion
        and not (a.estado = 'reintentar' or (a.estado = 'error' and a.intentos < 3)))
    -- Un prestador por NIT: el de más camas.
    and not exists (
      select 1 from public.reps_prestadores r2
      where r.nit_base <> '' and r2.nit_base = r.nit_base and r2.codigo_habilitacion <> r.codigo_habilitacion
        and (coalesce(r2.camas, 0), r2.codigo_habilitacion) > (coalesce(r.camas, 0), r.codigo_habilitacion))
  order by s.puntaje desc, r.camas desc nulls last, r.nombre
  limit least(greatest(coalesce(p_limite, 10), 1), 200)
$$;
revoke execute on function public.agente_candidatos_internos(integer) from public, anon, authenticated;

revoke execute on function public.reps_excluir(text[], text), public.reps_restaurar(text),
  public.reps_prospectos_depurados(text, text, integer, text, text, text, integer), public.reps_excluidos_lista(),
  public.reps_registrar_carga(jsonb) from public, anon;
grant execute on function public.reps_excluir(text[], text), public.reps_restaurar(text),
  public.reps_prospectos_depurados(text, text, integer, text, text, text, integer), public.reps_excluidos_lista(),
  public.reps_registrar_carga(jsonb) to authenticated;
