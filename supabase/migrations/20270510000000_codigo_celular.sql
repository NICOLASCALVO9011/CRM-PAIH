-- Código del celular al ingresar (segundo paso con una app autenticadora: Google Authenticator, Microsoft
-- Authenticator, Authy…). Seguridad › Acceso › Código del celular.
--
-- 1. configuracion.codigo_roles: roles que deben ingresar con el código (por defecto administrador y gerente
--    comercial). Solo el administrador lo cambia (proteger_acceso), y no puede exigírselo a su propio rol sin
--    haber activado antes su código, para no quedar por fuera.
-- 2. La regla se cumple EN LA BASE, no solo en la pantalla: si el rol de la persona exige el código y su sesión
--    no lo verificó (nivel «aal2» del token), mi_rol(), es_miembro() y tiene_permiso() responden como si no
--    tuviera cuenta, así que ninguna regla de acceso le deja ver ni cambiar datos.
-- 3. estado_codigo(): la pantalla pregunta si debe pedir el código (funciona antes de verificarlo).
--    usuarios_codigo(): el administrador ve quién ya lo activó.
--    autorizar_quitar_codigo(): el administrador quita el código de alguien que perdió el celular (lo borra
--    /api/usuarios con la clave del servidor) y queda en la Bitácora.
--
-- Portabilidad: el nivel de la sesión se lee en un solo lugar, nivel_sesion() (claim «aal» del token de
-- Supabase Auth), y los códigos activos en codigos_activos() (tabla auth.mfa_factors). En otro proveedor de
-- identidad se cambian esas dos funciones y src/lib/codigo.ts.

alter table public.configuracion
  add column if not exists codigo_roles text[] not null default '{admin,director}';
alter table public.configuracion drop constraint if exists configuracion_codigo_roles;
alter table public.configuracion
  add constraint configuracion_codigo_roles check (codigo_roles <@ array['admin', 'director', 'comercial']::text[]);

-- ---------------------------------------------------------------------------
-- Nivel de la sesión y códigos activos (lo único propio del proveedor de identidad)
-- ---------------------------------------------------------------------------
create or replace function public.nivel_sesion()
returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', 'aal1')
$$;

create or replace function public.codigos_activos(p_usuario uuid)
returns integer language plpgsql stable security definer set search_path = public as $$
begin
  -- Fuera de Supabase (pruebas locales) la tabla puede no existir: entonces nadie tiene código.
  if to_regclass('auth.mfa_factors') is null then
    return 0;
  end if;
  return (select count(*) from auth.mfa_factors f
          where f.user_id = p_usuario and f.status::text = 'verified' and f.factor_type::text = 'totp');
end $$;

-- ¿El rol de esta persona debe ingresar con el código?
create or replace function public.codigo_exigido(p_usuario uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select pf.rol::text = any (c.codigo_roles)
    from public.perfiles pf, public.configuracion c
    where pf.id = p_usuario and c.id = 1
  ), false)
$$;

-- La sesión cumple la regla del código (o su rol no la exige).
create or replace function public.sesion_verificada()
returns boolean language sql stable security definer set search_path = public as $$
  select public.nivel_sesion() = 'aal2' or not public.codigo_exigido(auth.uid())
$$;

-- ---------------------------------------------------------------------------
-- Las tres puertas de todas las reglas de acceso exigen la sesión verificada
-- ---------------------------------------------------------------------------
create or replace function public.mi_rol()
returns public.rol_usuario language sql stable security definer set search_path = public as $$
  select rol from public.perfiles where id = auth.uid() and activo and public.sesion_verificada()
$$;

create or replace function public.es_miembro()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and activo) and public.sesion_verificada()
$$;

create or replace function public.tiene_permiso(p_permiso text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when pf.rol = 'admin' then true
                else coalesce((select pr.permitido from public.permisos_rol pr where pr.rol = pf.rol and pr.permiso = p_permiso), false) end
    from public.perfiles pf
    where pf.id = auth.uid() and pf.activo
  ), false) and public.sesion_verificada()
$$;

-- ---------------------------------------------------------------------------
-- Guardián de las opciones de acceso (redefinido con el código del celular)
-- ---------------------------------------------------------------------------
create or replace function public.proteger_acceso()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- auth.uid() nulo = SQL Editor o proceso del servidor, que ya tienen acceso total.
  if auth.uid() is null then
    return new;
  end if;
  if public.mi_rol() is distinct from 'admin' then
    if (new.inactividad_activa, new.inactividad_minutos, new.inactividad_aviso, new.codigo_roles)
       is distinct from (old.inactividad_activa, old.inactividad_minutos, old.inactividad_aviso, old.codigo_roles) then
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

-- ---------------------------------------------------------------------------
-- Para la pantalla
-- ---------------------------------------------------------------------------
-- Funciona antes de verificar el código: solo dice si debe pedirlo y si la persona ya lo tiene activo.
create or replace function public.estado_codigo()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'exigido', public.codigo_exigido(auth.uid()),
    'activo', public.codigos_activos(auth.uid()) > 0,
    'nivel', public.nivel_sesion()
  )
  where auth.uid() is not null and exists (select 1 from public.perfiles where id = auth.uid() and activo)
$$;

-- Quién tiene el código activo (solo el administrador).
create or replace function public.usuarios_codigo()
returns table (id uuid, activo boolean, exigido boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if public.mi_rol() is distinct from 'admin' then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  return query select p.id, public.codigos_activos(p.id) > 0, public.codigo_exigido(p.id) from public.perfiles p;
end $$;

-- Bitácora: la persona activó su código (lo llama la pantalla al terminar de activarlo).
create or replace function public.registrar_codigo_activado()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_nombre text;
begin
  select coalesce(nullif(btrim(nombre), ''), correo) into v_nombre from public.perfiles where id = auth.uid() and activo;
  if v_nombre is null or public.codigos_activos(auth.uid()) = 0 then return; end if;
  if exists (select 1 from public.bitacora_seguridad where accion = 'codigo_activado' and actor_id = auth.uid()
             and creado_en > now() - interval '1 minute') then
    return;
  end if;
  perform public.registrar_bitacora('codigo_activado', v_nombre, '{}');
end $$;

-- El administrador quita el código de alguien (perdió o cambió el celular). Devuelve el correo para el aviso.
create or replace function public.autorizar_quitar_codigo(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_p public.perfiles;
begin
  if public.mi_rol() is distinct from 'admin' or not public.es_miembro() then
    raise exception 'Solo el administrador quita el código del celular.' using errcode = '42501';
  end if;
  select * into v_p from public.perfiles where id = p_id;
  if not found then
    raise exception 'Ese usuario no existe.' using errcode = '22023';
  end if;
  if p_id = auth.uid() then
    raise exception 'No puede quitar su propio código; pídaselo a otro administrador.' using errcode = '42501';
  end if;
  perform public.registrar_bitacora('codigo_quitado', coalesce(nullif(v_p.nombre, ''), v_p.correo), '{}');
  return jsonb_build_object('correo', v_p.correo);
end $$;

revoke execute on function public.nivel_sesion() from public, anon;
revoke execute on function public.codigos_activos(uuid) from public, anon, authenticated;
revoke execute on function public.codigo_exigido(uuid) from public, anon, authenticated;
revoke execute on function public.sesion_verificada() from public, anon;
revoke execute on function public.mi_rol() from public, anon;
revoke execute on function public.es_miembro() from public, anon;
revoke execute on function public.tiene_permiso(text) from public, anon;
revoke execute on function public.proteger_acceso() from public, anon, authenticated;
revoke execute on function public.estado_codigo() from public, anon;
revoke execute on function public.usuarios_codigo() from public, anon;
revoke execute on function public.registrar_codigo_activado() from public, anon;
revoke execute on function public.autorizar_quitar_codigo(uuid) from public, anon;
grant execute on function public.nivel_sesion(), public.sesion_verificada(), public.mi_rol(), public.es_miembro(),
  public.tiene_permiso(text), public.estado_codigo(), public.usuarios_codigo(), public.registrar_codigo_activado(),
  public.autorizar_quitar_codigo(uuid) to authenticated;
