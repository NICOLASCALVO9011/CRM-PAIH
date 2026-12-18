-- Registro de descargas y consultas, con alerta por descargas masivas (Seguridad › Acceso › Descargas y consultas;
-- el registro se ve en Seguridad › Auditoría › Descargas y consultas).
--
-- 1. registro_accesos: quién descargó un archivo (CSV de cualquier lista o informe, con cuántas filas) y quién abrió
--    la ficha de una entidad u oportunidad. Solo lo lee el administrador; nadie lo edita ni lo borra desde el CRM.
-- 2. registrar_acceso(): la pantalla lo llama al descargar o abrir una ficha. Si una persona supera el umbral en la
--    ventana de tiempo, queda una alerta en la Bitácora y llega un correo a los administradores (una vez por ventana).
-- 3. configuracion: opciones nuevas, solo las cambia el administrador (proteger_acceso), auditadas.
--      registro_accesos_activo  registrar descargas y consultas (encendido)
--      alerta_filas             filas descargadas en la ventana que disparan la alerta (por defecto 500)
--      alerta_consultas         fichas abiertas en la ventana que disparan la alerta (por defecto 100)
--      alerta_minutos           ventana de tiempo (por defecto 60)
--      alerta_correo            avisar por correo a los administradores (encendido)
--
-- Portabilidad: PostgreSQL estándar. Las descargas ocurren en el navegador, así que el registro es la huella de la
-- pantalla; los datos que alguien pueda leer siguen protegidos por las reglas de acceso de cada tabla.

alter table public.configuracion
  add column if not exists registro_accesos_activo boolean not null default true,
  add column if not exists alerta_filas integer not null default 500,
  add column if not exists alerta_consultas integer not null default 100,
  add column if not exists alerta_minutos integer not null default 60,
  add column if not exists alerta_correo boolean not null default true;
alter table public.configuracion drop constraint if exists configuracion_alertas_descarga;
alter table public.configuracion
  add constraint configuracion_alertas_descarga check (
    alerta_filas between 10 and 1000000 and alerta_consultas between 5 and 100000 and alerta_minutos between 5 and 1440
  );

create table if not exists public.registro_accesos (
  id bigint generated always as identity primary key,
  creado_en timestamptz not null default now(),
  usuario_id uuid references public.perfiles (id) on delete set null,
  usuario_nombre text not null default '',
  tipo text not null check (tipo in ('exportar', 'consultar')),
  objeto text not null check (length(objeto) between 1 and 60),
  registro_id text not null default '' check (length(registro_id) <= 60),
  etiqueta text not null default '' check (length(etiqueta) <= 200),
  filas integer not null default 0 check (filas between 0 and 10000000)
);
create index if not exists registro_accesos_fecha_idx on public.registro_accesos (creado_en desc);
create index if not exists registro_accesos_usuario_idx on public.registro_accesos (usuario_id, tipo, creado_en desc);

alter table public.registro_accesos enable row level security;
drop policy if exists registro_accesos_leer on public.registro_accesos;
create policy registro_accesos_leer on public.registro_accesos for select to authenticated
  using ((select public.mi_rol()) = 'admin');
revoke all on public.registro_accesos from anon;
revoke insert, update, delete, truncate on public.registro_accesos from authenticated;

-- Tipo de aviso nuevo «alerta_descarga» (se suma a los que ya existan).
do $$
declare
  v_def text;
  v_tipos text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = 'avisos_tipo_check' and conrelid = 'public.avisos'::regclass;
  select coalesce(array_agg(distinct m[1]), '{}') into v_tipos
  from regexp_matches(coalesce(v_def, ''), '([a-z_]+)', 'g') m where m[1] not in ('tipo', 'text', 'any', 'array');
  if not 'alerta_descarga' = any (v_tipos) then v_tipos := array_append(v_tipos, 'alerta_descarga'); end if;
  alter table public.avisos drop constraint if exists avisos_tipo_check;
  execute format('alter table public.avisos add constraint avisos_tipo_check check (tipo = any (%L::text[]))', v_tipos::text);
end $$;

-- ---------------------------------------------------------------------------
-- Registrar una descarga o una consulta
-- ---------------------------------------------------------------------------
create or replace function public.registrar_acceso(p_tipo text, p_objeto text, p_registro text default '', p_etiqueta text default '', p_filas integer default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.configuracion;
  v_nombre text;
  v_total integer;
  v_umbral integer;
  v_desde timestamptz;
  v_texto text;
  a record;
begin
  if not public.es_miembro() then
    raise exception 'Sin acceso' using errcode = '42501';
  end if;
  if p_tipo not in ('exportar', 'consultar') then
    raise exception 'Tipo no válido' using errcode = '22023';
  end if;
  select * into c from public.configuracion where id = 1;
  if not coalesce(c.registro_accesos_activo, true) then
    return jsonb_build_object('registrado', false);
  end if;
  select coalesce(nullif(btrim(nombre), ''), correo) into v_nombre from public.perfiles where id = auth.uid();
  -- Abrir varias veces la misma ficha en 10 minutos cuenta una sola vez.
  if p_tipo = 'consultar' and exists (
    select 1 from public.registro_accesos where usuario_id = auth.uid() and tipo = 'consultar' and objeto = left(btrim(coalesce(p_objeto, '')), 60)
      and registro_id = left(coalesce(p_registro, ''), 60) and creado_en > now() - interval '10 minutes') then
    return jsonb_build_object('registrado', false);
  end if;
  insert into public.registro_accesos (usuario_id, usuario_nombre, tipo, objeto, registro_id, etiqueta, filas)
  values (auth.uid(), coalesce(v_nombre, ''), p_tipo, left(btrim(coalesce(p_objeto, '')), 60), left(coalesce(p_registro, ''), 60),
          left(regexp_replace(coalesce(p_etiqueta, ''), '[\r\n<>]+', ' ', 'g'), 200), greatest(0, least(coalesce(p_filas, 0), 10000000)));

  -- ¿Pasó el umbral en la ventana?
  v_desde := now() - make_interval(mins => c.alerta_minutos);
  if p_tipo = 'exportar' then
    select coalesce(sum(filas), 0) into v_total from public.registro_accesos
    where usuario_id = auth.uid() and tipo = 'exportar' and creado_en > v_desde;
    v_umbral := c.alerta_filas;
  else
    select count(*) into v_total from public.registro_accesos
    where usuario_id = auth.uid() and tipo = 'consultar' and creado_en > v_desde;
    v_umbral := c.alerta_consultas;
  end if;
  if v_total <= v_umbral or exists (
    select 1 from public.bitacora_seguridad where accion = 'alerta_descarga' and actor_id = auth.uid()
      and detalle ->> 'tipo' = p_tipo and creado_en > v_desde) then
    return jsonb_build_object('registrado', true);
  end if;

  perform public.registrar_bitacora('alerta_descarga', coalesce(v_nombre, ''),
    jsonb_build_object('tipo', p_tipo, 'total', v_total, 'umbral', v_umbral, 'minutos', c.alerta_minutos));
  if coalesce(c.alerta_correo, true) then
    v_texto := coalesce(v_nombre, 'Una persona') || case when p_tipo = 'exportar'
      then ' descargó ' || v_total || ' filas en archivos en los últimos ' || c.alerta_minutos || ' minutos (el umbral es ' || v_umbral || ').'
      else ' abrió ' || v_total || ' fichas de entidades u oportunidades en los últimos ' || c.alerta_minutos || ' minutos (el umbral es ' || v_umbral || ').' end
      || E'\n\nRevise el detalle en Seguridad › Auditoría › Descargas y consultas. Si no lo reconoce, puede desactivar la cuenta o cerrar sus sesiones.';
    for a in select id from public.perfiles where rol = 'admin' and activo loop
      perform public.encolar_aviso(a.id, 'alerta_descarga', 'Alerta de seguridad: descarga masiva en el CRM PAIH', v_texto);
    end loop;
  end if;
  return jsonb_build_object('registrado', true, 'alerta', true);
end $$;

-- ---------------------------------------------------------------------------
-- Guardián de las opciones de acceso (redefinido con las opciones de descargas)
-- ---------------------------------------------------------------------------
create or replace function public.proteger_acceso()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- auth.uid() nulo = SQL Editor o proceso del servidor, que ya tienen acceso total.
  if auth.uid() is null then
    return new;
  end if;
  if public.mi_rol() is distinct from 'admin' then
    if (new.inactividad_activa, new.inactividad_minutos, new.inactividad_aviso, new.codigo_roles,
        new.registro_accesos_activo, new.alerta_filas, new.alerta_consultas, new.alerta_minutos, new.alerta_correo)
       is distinct from (old.inactividad_activa, old.inactividad_minutos, old.inactividad_aviso, old.codigo_roles,
        old.registro_accesos_activo, old.alerta_filas, old.alerta_consultas, old.alerta_minutos, old.alerta_correo) then
      raise exception 'Solo el administrador cambia las opciones de acceso' using errcode = '42501';
    end if;
    return new;
  end if;
  new.codigo_roles := array(select distinct r from unnest(new.codigo_roles) r order by r);
  -- No quedar por fuera: para exigirlo a su propio rol, el administrador primero activa su código.
  if 'admin' = any (new.codigo_roles) and not ('admin' = any (old.codigo_roles))
     and public.codigos_activos(auth.uid()) = 0 then
    raise exception 'Primero active su propio código del celular (botón «Activar mi código») y luego exíjalo al administrador.'
      using errcode = '22023';
  end if;
  return new;
end $$;

revoke execute on function public.registrar_acceso(text, text, text, text, integer) from public, anon;
grant execute on function public.registrar_acceso(text, text, text, text, integer) to authenticated;
revoke execute on function public.proteger_acceso() from public, anon, authenticated;
