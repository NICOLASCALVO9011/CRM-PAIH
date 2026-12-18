-- Sesiones abiertas y cierre a distancia (Seguridad › Acceso › Sesiones abiertas).
--
-- 1. sesiones_abiertas(): el administrador ve las sesiones abiertas de cada persona (desde cuándo, última actividad,
--    navegador, si verificó el código del celular).
-- 2. cerrar_sesion_remota() y cerrar_sesiones_usuario(): el administrador cierra una sesión o todas las de una persona.
--    El cierre es inmediato EN LA BASE: la sesión queda en sesiones_cerradas y sesion_verificada() (la puerta de
--    mi_rol, es_miembro y tiene_permiso) la rechaza aunque su token siga vigente. Además se borra del servicio de
--    inicio de sesión, para que no pueda renovarse. La pantalla de esa persona lo nota en menos de un minuto y vuelve
--    al ingreso. Queda en la Bitácora.
-- 3. configuracion.sesiones_max: cuántas sesiones abiertas puede tener cada persona a la vez (0 = sin límite). Al
--    ingresar en un equipo más, se cierra la sesión más antigua. Solo lo cambia el administrador (proteger_acceso).
--
-- Portabilidad: lo propio del proveedor de identidad está en sesion_actual() (claim «session_id» del token) y en
-- sesiones_proveedor() / borrar_sesion_proveedor() (tabla auth.sessions de Supabase Auth). El resto es PostgreSQL estándar.

alter table public.configuracion
  add column if not exists sesiones_max integer not null default 0;
alter table public.configuracion drop constraint if exists configuracion_sesiones_max;
alter table public.configuracion add constraint configuracion_sesiones_max check (sesiones_max between 0 and 10);

create table if not exists public.sesiones_cerradas (
  id uuid primary key,
  usuario_id uuid,
  cerrada_en timestamptz not null default now(),
  cerrada_por uuid,
  motivo text not null default 'administrador' check (motivo in ('administrador', 'limite'))
);
create index if not exists sesiones_cerradas_usuario_idx on public.sesiones_cerradas (usuario_id);
alter table public.sesiones_cerradas enable row level security;
-- Sin políticas: nadie la lee ni la escribe por la API; solo las funciones de abajo.
revoke all on public.sesiones_cerradas from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Lo propio del proveedor de identidad
-- ---------------------------------------------------------------------------
create or replace function public.sesion_actual()
returns uuid language plpgsql stable as $$
declare
  v text := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id';
begin
  return case when v ~* '^[0-9a-f-]{36}$' then v::uuid end;
end $$;

-- Sesiones del proveedor (todas o de una persona), sin las ya vencidas.
create or replace function public.sesiones_proveedor(p_usuario uuid default null)
returns table (id uuid, usuario_id uuid, creada timestamptz, actividad timestamptz, nivel text, ip text, navegador text)
language plpgsql stable security definer set search_path = public as $$
begin
  if to_regclass('auth.sessions') is null then
    return;
  end if;
  return query
    select s.id, s.user_id, s.created_at, coalesce(s.refreshed_at::timestamptz, s.updated_at, s.created_at), coalesce(s.aal::text, 'aal1'),
           coalesce(host(s.ip), ''), left(coalesce(s.user_agent, ''), 300)
    from auth.sessions s
    where (p_usuario is null or s.user_id = p_usuario) and (s.not_after is null or s.not_after > now());
end $$;

-- Borra la sesión en el proveedor para que no pueda renovarse. Si el proveedor no lo permite, basta sesiones_cerradas.
create or replace function public.borrar_sesion_proveedor(p_sesion uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if to_regclass('auth.sessions') is null then
    return;
  end if;
  begin
    delete from auth.sessions where id = p_sesion;
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- La puerta de todas las reglas: también rechaza las sesiones cerradas a distancia
-- ---------------------------------------------------------------------------
create or replace function public.sesion_verificada()
returns boolean language sql stable security definer set search_path = public as $$
  select (public.nivel_sesion() = 'aal2' or not public.codigo_exigido(auth.uid()))
     and not exists (select 1 from public.sesiones_cerradas c where c.id = public.sesion_actual())
$$;

-- ¿Mi sesión sigue vigente? La pantalla lo pregunta cada minuto para volver al ingreso si la cerraron.
create or replace function public.mi_sesion_vigente()
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.sesiones_cerradas c where c.id = public.sesion_actual())
$$;

-- ---------------------------------------------------------------------------
-- Para el administrador
-- ---------------------------------------------------------------------------
create or replace function public.sesiones_abiertas()
returns table (id uuid, usuario_id uuid, creada timestamptz, actividad timestamptz, nivel text, ip text, navegador text, actual boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if public.mi_rol() is distinct from 'admin' then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  return query
    select s.id, s.usuario_id, s.creada, s.actividad, s.nivel, s.ip, s.navegador, s.id = public.sesion_actual()
    from public.sesiones_proveedor() s
    join public.perfiles p on p.id = s.usuario_id
    where not exists (select 1 from public.sesiones_cerradas c where c.id = s.id)
    order by s.actividad desc;
end $$;

-- Cierra una sesión (uso interno). Devuelve true si la cerró.
create or replace function public.cerrar_sesion(p_sesion uuid, p_usuario uuid, p_motivo text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  insert into public.sesiones_cerradas (id, usuario_id, cerrada_por, motivo)
  values (p_sesion, p_usuario, auth.uid(), p_motivo)
  on conflict (id) do nothing;
  if not found then return false; end if;
  perform public.borrar_sesion_proveedor(p_sesion);
  return true;
end $$;

create or replace function public.cerrar_sesion_remota(p_sesion uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_usuario uuid;
  v_nombre text;
  v_nav text;
begin
  if public.mi_rol() is distinct from 'admin' then
    raise exception 'Solo el administrador cierra sesiones' using errcode = '42501';
  end if;
  if p_sesion = public.sesion_actual() then
    raise exception 'Esta es su sesión actual: para cerrarla use «Salir».' using errcode = '22023';
  end if;
  select s.usuario_id, s.navegador into v_usuario, v_nav from public.sesiones_proveedor() s where s.id = p_sesion;
  if v_usuario is null then
    raise exception 'Esa sesión ya no está abierta.' using errcode = '22023';
  end if;
  select coalesce(nullif(btrim(nombre), ''), correo) into v_nombre from public.perfiles where id = v_usuario;
  if public.cerrar_sesion(p_sesion, v_usuario, 'administrador') then
    perform public.registrar_bitacora('sesion_cerrada', coalesce(v_nombre, ''), jsonb_build_object('sesiones', 1, 'navegador', left(v_nav, 120)));
  end if;
end $$;

-- Cierra todas las sesiones de una persona (menos la actual de quien lo pide). Devuelve cuántas cerró.
create or replace function public.cerrar_sesiones_usuario(p_usuario uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_nombre text;
  n integer := 0;
  s record;
begin
  if public.mi_rol() is distinct from 'admin' then
    raise exception 'Solo el administrador cierra sesiones' using errcode = '42501';
  end if;
  select coalesce(nullif(btrim(nombre), ''), correo) into v_nombre from public.perfiles where id = p_usuario;
  if v_nombre is null then
    raise exception 'Ese usuario no existe.' using errcode = '22023';
  end if;
  for s in select x.id from public.sesiones_proveedor(p_usuario) x where x.id is distinct from public.sesion_actual() loop
    if public.cerrar_sesion(s.id, p_usuario, 'administrador') then n := n + 1; end if;
  end loop;
  if n > 0 then
    perform public.registrar_bitacora('sesion_cerrada', v_nombre, jsonb_build_object('sesiones', n));
  end if;
  return n;
end $$;

-- Límite de sesiones por persona: la pantalla lo llama al ingresar; cierra las más antiguas que sobren.
create or replace function public.aplicar_limite_sesiones()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_max integer;
  n integer := 0;
  s record;
begin
  if not public.es_miembro() then return 0; end if;
  select sesiones_max into v_max from public.configuracion where id = 1;
  if coalesce(v_max, 0) = 0 then return 0; end if;
  for s in
    select x.id from public.sesiones_proveedor(auth.uid()) x
    where x.id is distinct from public.sesion_actual()
      and not exists (select 1 from public.sesiones_cerradas c where c.id = x.id)
    order by x.actividad desc
    offset greatest(v_max - 1, 0)
  loop
    if public.cerrar_sesion(s.id, auth.uid(), 'limite') then n := n + 1; end if;
  end loop;
  if n > 0 then
    perform public.registrar_bitacora('sesion_limite', coalesce((select coalesce(nullif(btrim(nombre), ''), correo) from public.perfiles where id = auth.uid()), ''),
      jsonb_build_object('sesiones', n, 'maximo', v_max));
  end if;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Guardián de las opciones de acceso (redefinido con el límite de sesiones)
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
        new.registro_accesos_activo, new.alerta_filas, new.alerta_consultas, new.alerta_minutos, new.alerta_correo, new.sesiones_max)
       is distinct from (old.inactividad_activa, old.inactividad_minutos, old.inactividad_aviso, old.codigo_roles,
        old.registro_accesos_activo, old.alerta_filas, old.alerta_consultas, old.alerta_minutos, old.alerta_correo, old.sesiones_max) then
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

revoke execute on function public.sesion_actual() from public, anon;
revoke execute on function public.sesiones_proveedor(uuid) from public, anon, authenticated;
revoke execute on function public.borrar_sesion_proveedor(uuid) from public, anon, authenticated;
revoke execute on function public.cerrar_sesion(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.sesion_verificada() from public, anon;
revoke execute on function public.mi_sesion_vigente() from public, anon;
revoke execute on function public.sesiones_abiertas() from public, anon;
revoke execute on function public.cerrar_sesion_remota(uuid) from public, anon;
revoke execute on function public.cerrar_sesiones_usuario(uuid) from public, anon;
revoke execute on function public.aplicar_limite_sesiones() from public, anon;
revoke execute on function public.proteger_acceso() from public, anon, authenticated;
grant execute on function public.sesion_actual(), public.sesion_verificada(), public.mi_sesion_vigente(), public.sesiones_abiertas(),
  public.cerrar_sesion_remota(uuid), public.cerrar_sesiones_usuario(uuid), public.aplicar_limite_sesiones() to authenticated;
