-- Cierre de sesión por inactividad (Seguridad › Acceso › Inactividad).
--
-- 1. configuracion: tres opciones nuevas, solo las cambia el administrador.
--      inactividad_activa   encendida por defecto
--      inactividad_minutos  minutos sin uso antes de cerrar la sesión (5 a 480; por defecto 30)
--      inactividad_aviso    minutos de aviso previo, con cuenta regresiva (1 a 10; por defecto 2)
--    El cambio queda en Seguridad › Auditoría (valor antes y después) y en la Bitácora, porque configuracion
--    ya está auditada.
-- 2. proteger_acceso(): un solo guardián para las opciones de acceso. Las partes siguientes (código del
--    celular, descargas, sesiones, visibilidad) lo redefinen con sus columnas.
-- 3. registrar_cierre_inactividad(): la pantalla la llama justo antes de cerrar la sesión, para que el
--    administrador vea en la Bitácora a quién se le cerró la sesión por inactividad.
--
-- Portabilidad: el conteo del tiempo vive en el navegador (src/components/CierreInactividad.tsx); la base
-- solo guarda las opciones y la bitácora. No depende de nada propio de Supabase salvo auth.uid().

alter table public.configuracion
  add column if not exists inactividad_activa boolean not null default true,
  add column if not exists inactividad_minutos integer not null default 30,
  add column if not exists inactividad_aviso integer not null default 2;
alter table public.configuracion drop constraint if exists configuracion_inactividad;
alter table public.configuracion
  add constraint configuracion_inactividad check (
    inactividad_minutos between 5 and 480 and inactividad_aviso between 1 and 10 and inactividad_aviso < inactividad_minutos
  );

-- Guardián de las opciones de acceso: solo el administrador las cambia.
create or replace function public.proteger_acceso()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- auth.uid() nulo = SQL Editor o proceso del servidor, que ya tienen acceso total.
  if auth.uid() is null or public.mi_rol() = 'admin' then
    return new;
  end if;
  if (new.inactividad_activa, new.inactividad_minutos, new.inactividad_aviso)
     is distinct from (old.inactividad_activa, old.inactividad_minutos, old.inactividad_aviso) then
    raise exception 'Solo el administrador cambia las opciones de acceso' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists proteger_acceso on public.configuracion;
create trigger proteger_acceso before update on public.configuracion
  for each row execute function public.proteger_acceso();

-- Bitácora: «Se cerró la sesión de X por inactividad». Una vez por minuto como máximo por persona
-- (varias pestañas abiertas cierran a la vez).
create or replace function public.registrar_cierre_inactividad()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_nombre text;
  v_minutos integer;
begin
  if auth.uid() is null then return; end if;
  if exists (select 1 from public.bitacora_seguridad
             where accion = 'sesion_inactividad' and actor_id = auth.uid() and creado_en > now() - interval '1 minute') then
    return;
  end if;
  select coalesce(nullif(btrim(nombre), ''), correo) into v_nombre from public.perfiles where id = auth.uid();
  if v_nombre is null then return; end if;
  select inactividad_minutos into v_minutos from public.configuracion where id = 1;
  perform public.registrar_bitacora('sesion_inactividad', v_nombre, jsonb_build_object('minutos', v_minutos));
end $$;

revoke execute on function public.proteger_acceso() from public, anon, authenticated;
revoke execute on function public.registrar_cierre_inactividad() from public, anon;
grant execute on function public.registrar_cierre_inactividad() to authenticated;
