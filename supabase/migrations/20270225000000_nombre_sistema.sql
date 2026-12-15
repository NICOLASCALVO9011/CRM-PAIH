-- Nombre del sistema editable y estado de las actualizaciones de la base.
--
-- 1. configuracion.nombre_sistema: el nombre que se ve en el menú, en el ingreso, en la pestaña del navegador
--    y en los correos de aviso. Por defecto «CRM PAIH». Solo el administrador lo cambia; el cambio queda en
--    Seguridad › Auditoría (valor antes y después) y en la Bitácora, porque configuracion ya está auditada.
-- 2. Los avisos por correo que los procesos ya escriben con «CRM PAIH» salen con el nombre configurado
--    (un solo disparador en la cola de avisos, sin tocar cada proceso).
-- 3. estado_migraciones(): solo el administrador ve qué actualizaciones de la base ya quedaron registradas,
--    para la pestaña Configuración › Sistema.

-- ---------------------------------------------------------------------------
-- 1. Nombre del sistema
-- ---------------------------------------------------------------------------
alter table public.configuracion
  add column if not exists nombre_sistema text not null default 'CRM PAIH';
alter table public.configuracion drop constraint if exists configuracion_nombre_sistema;
-- Sin < > " ni saltos de línea: el nombre va en el remitente de los correos y en la página.
alter table public.configuracion
  add constraint configuracion_nombre_sistema check (nombre_sistema ~ '^[^<>"\r\n]{2,60}$' and nombre_sistema = btrim(nombre_sistema));

create or replace function public.proteger_nombre_sistema()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.nombre_sistema := btrim(regexp_replace(coalesce(new.nombre_sistema, ''), '\s+', ' ', 'g'));
  if new.nombre_sistema is distinct from old.nombre_sistema then
    -- auth.uid() nulo = SQL Editor o proceso del servidor, que ya tienen acceso total.
    if auth.uid() is not null and public.mi_rol() is distinct from 'admin' then
      raise exception 'Solo el administrador cambia el nombre del sistema' using errcode = '42501';
    end if;
    -- Si el remitente de los avisos usaba el nombre anterior («CRM PAIH <correo>»), se actualiza con él.
    if new.remitente_avisos = old.remitente_avisos and old.remitente_avisos like old.nombre_sistema || ' <%' then
      new.remitente_avisos := new.nombre_sistema || substr(old.remitente_avisos, length(old.nombre_sistema) + 1);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists proteger_nombre_sistema on public.configuracion;
create trigger proteger_nombre_sistema before update on public.configuracion
  for each row execute function public.proteger_nombre_sistema();

-- Para la interfaz (menú y título). Solo usuarios con sesión; la pantalla de ingreso usa el último nombre guardado en el equipo.
create or replace function public.nombre_sistema()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select nombre_sistema from public.configuracion where id = 1), 'CRM PAIH')
$$;

-- ---------------------------------------------------------------------------
-- 2. Correos de aviso con el nombre configurado
-- ---------------------------------------------------------------------------
create or replace function public.avisos_con_nombre_sistema()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_nombre text := public.nombre_sistema();
begin
  if v_nombre <> 'CRM PAIH' then
    new.asunto := left(replace(new.asunto, 'CRM PAIH', v_nombre), 200);
    new.texto := left(replace(new.texto, 'CRM PAIH', v_nombre), 6000);
  end if;
  return new;
end $$;
drop trigger if exists avisos_con_nombre_sistema on public.avisos;
create trigger avisos_con_nombre_sistema before insert on public.avisos
  for each row execute function public.avisos_con_nombre_sistema();

-- ---------------------------------------------------------------------------
-- 3. Actualizaciones de la base registradas (las escribe la publicación automática de GitHub)
-- ---------------------------------------------------------------------------
create or replace function public.estado_migraciones()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v text[];
begin
  if public.mi_rol() is distinct from 'admin' then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is null then
    return jsonb_build_object('registro', false, 'versiones', '[]'::jsonb);
  end if;
  select coalesce(array_agg(version order by version), '{}') into v from supabase_migrations.schema_migrations;
  return jsonb_build_object('registro', true, 'versiones', to_jsonb(v));
end $$;

-- Permisos: nadie de afuera (anon) ejecuta estas funciones; los disparadores no se llaman por la API.
revoke execute on function public.proteger_nombre_sistema() from public, anon, authenticated;
revoke execute on function public.avisos_con_nombre_sistema() from public, anon, authenticated;
revoke execute on function public.nombre_sistema() from public, anon;
revoke execute on function public.estado_migraciones() from public, anon;
grant execute on function public.nombre_sistema() to authenticated;
grant execute on function public.estado_migraciones() to authenticated;
