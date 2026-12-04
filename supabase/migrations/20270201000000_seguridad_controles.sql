-- Seguridad: controles más estrictos, bitácora de cambios y revisión automática.
-- Ejecutar después de 20270125000000_reparto_solicitudes.sql.
--
--  1. Permiso nuevo «reasignar» (antes era parte de gerencia).
--  2. Usuarios: nadie se desactiva ni se cambia el rol a sí mismo, siempre queda un administrador activo
--     y el correo de una cuenta no se cambia desde el CRM.
--  3. Bitácora de seguridad (solo la lee el administrador; nadie la edita ni la borra).
--  4. revision_seguridad(): lista de chequeos para la pestaña Seguridad › Revisión.

-- ---------------------------------------------------------------------------
-- 1. Permiso «reasignar»
-- ---------------------------------------------------------------------------
create or replace function public.permisos_validos()
returns text[] language sql immutable as $$
  select array[
    'embudo', 'entidades', 'visitas', 'propuestas', 'tareas', 'pronostico', 'informes', 'comisiones', 'configuracion',
    'ver_todo', 'gerencia', 'reasignar', 'eliminar', 'importar', 'exportar'
  ]
$$;

insert into public.permisos_rol (rol, permiso, permitido)
values ('director', 'reasignar', true), ('comercial', 'reasignar', false)
on conflict (rol, permiso) do nothing;

create or replace function public.validar_responsable_oportunidad()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null or public.tiene_permiso('reasignar') then
    if tg_op = 'INSERT' and new.responsable_id is null then
      new.responsable_id := auth.uid();
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.responsable_id := auth.uid();
  elsif new.responsable_id is distinct from old.responsable_id then
    raise exception 'Su rol no puede reasignar oportunidades a otra persona.' using errcode = '42501';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Protección de usuarios
-- ---------------------------------------------------------------------------
create or replace function public.proteger_perfil()
returns trigger language plpgsql set search_path = public as $$
begin
  -- auth.uid() nulo = editor SQL de Supabase o clave de servicio: se permite.
  if auth.uid() is null then
    return new;
  end if;
  if coalesce(public.mi_rol() <> 'admin', true) and (new.rol is distinct from old.rol or new.activo is distinct from old.activo) then
    raise exception 'Solo un administrador cambia roles' using errcode = '42501';
  end if;
  if new.id is distinct from old.id or new.correo is distinct from old.correo then
    raise exception 'El correo de una cuenta no se cambia desde el CRM.' using errcode = '42501';
  end if;
  if new.id = auth.uid() and (new.rol is distinct from old.rol or new.activo is distinct from old.activo) then
    raise exception 'No puede cambiar su propio rol ni desactivarse; pídaselo a otro administrador.' using errcode = '42501';
  end if;
  if old.rol = 'admin' and old.activo and (new.rol <> 'admin' or not new.activo)
     and not exists (select 1 from public.perfiles where rol = 'admin' and activo and id <> new.id) then
    raise exception 'Debe quedar al menos un administrador activo.' using errcode = '42501';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Bitácora de seguridad
-- ---------------------------------------------------------------------------
create table if not exists public.bitacora_seguridad (
  id bigint generated always as identity primary key,
  creado_en timestamptz not null default now(),
  actor_id uuid references public.perfiles (id) on delete set null default auth.uid(),
  accion text not null,
  objetivo text not null default '',
  detalle jsonb not null default '{}'
);
create index if not exists bitacora_fecha_idx on public.bitacora_seguridad (creado_en desc);

alter table public.bitacora_seguridad enable row level security;
drop policy if exists bitacora_leer on public.bitacora_seguridad;
create policy bitacora_leer on public.bitacora_seguridad for select to authenticated
  using ((select public.mi_rol()) = 'admin');
revoke all on public.bitacora_seguridad from anon;
revoke insert, update, delete, truncate on public.bitacora_seguridad from authenticated;

create or replace function public.registrar_bitacora(p_accion text, p_objetivo text, p_detalle jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.bitacora_seguridad (actor_id, accion, objetivo, detalle)
  values (auth.uid(), p_accion, coalesce(p_objetivo, ''), coalesce(p_detalle, '{}'))
$$;
revoke execute on function public.registrar_bitacora(text, text, jsonb) from public, anon, authenticated;

-- Usuarios
create or replace function public.bitacora_perfiles()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_quien text := coalesce(nullif(new.nombre, ''), new.correo);
begin
  if tg_op = 'INSERT' then
    perform public.registrar_bitacora('usuario_nuevo', v_quien, jsonb_build_object('rol', new.rol, 'activo', new.activo));
    return new;
  end if;
  if new.rol is distinct from old.rol then
    perform public.registrar_bitacora('usuario_rol', v_quien, jsonb_build_object('antes', old.rol, 'despues', new.rol));
  end if;
  if new.activo is distinct from old.activo then
    perform public.registrar_bitacora(case when new.activo then 'usuario_activado' else 'usuario_desactivado' end, v_quien, '{}');
  end if;
  if (new.nombre is distinct from old.nombre or new.cargo is distinct from old.cargo) and new.id is distinct from auth.uid() then
    perform public.registrar_bitacora('usuario_datos', v_quien,
      jsonb_build_object('nombre', old.nombre, 'cargo', old.cargo, 'nuevo_nombre', new.nombre, 'nuevo_cargo', new.cargo));
  end if;
  return new;
end $$;
drop trigger if exists bitacora_perfiles on public.perfiles;
create trigger bitacora_perfiles after insert or update on public.perfiles
  for each row execute function public.bitacora_perfiles();

-- Permisos
create or replace function public.bitacora_permisos()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.permitido is distinct from old.permitido then
    perform public.registrar_bitacora(case when new.permitido then 'permiso_dado' else 'permiso_quitado' end,
      new.rol::text, jsonb_build_object('permiso', new.permiso));
  end if;
  return new;
end $$;
drop trigger if exists bitacora_permisos on public.permisos_rol;
create trigger bitacora_permisos after update on public.permisos_rol
  for each row execute function public.bitacora_permisos();

-- Eliminaciones
create or replace function public.bitacora_eliminar()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'entidades' then
    perform public.registrar_bitacora('eliminar_entidad', old.nombre, jsonb_build_object('id', old.id, 'nit', old.nit));
  else
    perform public.registrar_bitacora('eliminar_oportunidad', old.titulo,
      jsonb_build_object('id', old.id, 'etapa', old.etapa, 'valor_mensual', old.valor_mensual));
  end if;
  return old;
end $$;
drop trigger if exists bitacora_eliminar on public.entidades;
create trigger bitacora_eliminar after delete on public.entidades for each row execute function public.bitacora_eliminar();
drop trigger if exists bitacora_eliminar on public.oportunidades;
create trigger bitacora_eliminar after delete on public.oportunidades for each row execute function public.bitacora_eliminar();

-- Configuración del negocio: qué secciones cambiaron
create or replace function public.bitacora_configuracion()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_campos text[];
begin
  select coalesce(array_agg(k order by k), '{}') into v_campos
  from jsonb_object_keys(to_jsonb(new)) k
  where to_jsonb(new) -> k is distinct from to_jsonb(old) -> k and k not in ('actualizado_en', 'actualizado_por');
  if cardinality(v_campos) > 0 then
    perform public.registrar_bitacora('configuracion', array_to_string(v_campos, ', '), jsonb_build_object('campos', v_campos));
  end if;
  return new;
end $$;
drop trigger if exists bitacora_configuracion on public.configuracion;
create trigger bitacora_configuracion after update on public.configuracion
  for each row execute function public.bitacora_configuracion();

-- Liquidaciones de comisiones
create or replace function public.bitacora_liquidaciones()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.registrar_bitacora('liquidacion_cerrada', to_char(new.mes, 'YYYY-MM'), '{}');
    return new;
  end if;
  perform public.registrar_bitacora('liquidacion_reabierta', to_char(old.mes, 'YYYY-MM'), '{}');
  return old;
end $$;
drop trigger if exists bitacora_liquidaciones on public.liquidaciones;
create trigger bitacora_liquidaciones after insert or delete on public.liquidaciones
  for each row execute function public.bitacora_liquidaciones();

-- ---------------------------------------------------------------------------
-- 4. Revisión automática (solo administrador)
-- ---------------------------------------------------------------------------
create or replace function public.revision_seguridad()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_admins int;
  v_sin_invitacion text[];
  v_sin_rls text[];
  v_sin_path text[];
  v_vendedor text[];
  v_dormidos text[];
  v_inactivos int;
  v_res jsonb := '[]';
  c record;
begin
  if coalesce(public.mi_rol() <> 'admin', true) then
    raise exception 'Solo el administrador ve la revisión de seguridad.' using errcode = '42501';
  end if;

  select count(*) into v_admins from public.perfiles where rol = 'admin' and activo;
  v_res := v_res || jsonb_build_object('id', 'admins', 'titulo', 'Administradores activos',
    'estado', case when v_admins = 0 then 'riesgo' when v_admins > 2 then 'aviso' else 'ok' end,
    'detalle', case when v_admins > 2 then v_admins || ' administradores: cuantos menos, más seguro. Lo ideal son 1 o 2.'
                    else v_admins || ' administrador(es). Lo ideal son 1 o 2, uno de respaldo.' end);

  select coalesce(array_agg(coalesce(nullif(p.nombre, ''), p.correo) order by p.nombre), '{}') into v_sin_invitacion
  from public.perfiles p join auth.users u on u.id = p.id
  where p.activo and (to_jsonb(u) ->> 'invited_at') is null;
  v_res := v_res || jsonb_build_object('id', 'invitacion', 'titulo', 'Cuentas activas sin invitación',
    'estado', case when cardinality(v_sin_invitacion) > 0 then 'aviso' else 'ok' end,
    'detalle', case when cardinality(v_sin_invitacion) > 0
      then 'Revise que las conozca: ' || array_to_string(v_sin_invitacion, ', ') || '.'
      else 'Todas las cuentas activas entraron por invitación.' end);

  select coalesce(array_agg(coalesce(nullif(p.nombre, ''), p.correo) order by p.nombre), '{}') into v_dormidos
  from public.perfiles p join auth.users u on u.id = p.id
  where p.activo and p.rol <> 'admin'
    and coalesce((to_jsonb(u) ->> 'last_sign_in_at')::timestamptz, p.creado_en) < now() - interval '60 days';
  v_res := v_res || jsonb_build_object('id', 'dormidos', 'titulo', 'Cuentas sin uso en 60 días',
    'estado', case when cardinality(v_dormidos) > 0 then 'aviso' else 'ok' end,
    'detalle', case when cardinality(v_dormidos) > 0
      then 'Si ya no trabajan con PAIH, desactívelas: ' || array_to_string(v_dormidos, ', ') || '.'
      else 'Todas las cuentas activas se han usado en los últimos 60 días.' end);

  select count(*) into v_inactivos from public.perfiles where not activo;
  v_res := v_res || jsonb_build_object('id', 'inactivos', 'titulo', 'Cuentas desactivadas', 'estado', 'ok',
    'detalle', v_inactivos || ' cuenta(s) desactivada(s): conservan su historial pero no pueden entrar.');

  select coalesce(array_agg(pr.permiso order by pr.permiso), '{}') into v_vendedor
  from public.permisos_rol pr
  where pr.rol = 'comercial' and pr.permitido and pr.permiso in ('comisiones', 'gerencia', 'eliminar', 'reasignar', 'ver_todo', 'exportar', 'importar');
  v_res := v_res || jsonb_build_object('id', 'vendedor', 'titulo', 'Permisos sensibles del vendedor',
    'estado', case when cardinality(v_vendedor) > 0 then 'aviso' else 'ok' end,
    'detalle', case when cardinality(v_vendedor) > 0
      then 'El vendedor tiene: ' || array_to_string(v_vendedor, ', ') || '. Confirme que es a propósito.'
      else 'El vendedor no tiene permisos sensibles (comisiones, gerencia, eliminar, reasignar, ver todo, importar ni exportar).' end);

  select coalesce(array_agg(c2.relname::text order by c2.relname), '{}') into v_sin_rls
  from pg_class c2 join pg_namespace n on n.oid = c2.relnamespace
  where n.nspname = 'public' and c2.relkind = 'r' and not c2.relrowsecurity;
  v_res := v_res || jsonb_build_object('id', 'rls', 'titulo', 'Reglas de acceso en todas las tablas',
    'estado', case when cardinality(v_sin_rls) > 0 then 'riesgo' else 'ok' end,
    'detalle', case when cardinality(v_sin_rls) > 0
      then 'Tablas sin reglas de acceso (RLS): ' || array_to_string(v_sin_rls, ', ') || '.'
      else 'Todas las tablas tienen reglas de acceso activas (RLS).' end);

  select coalesce(array_agg(p.proname::text order by p.proname), '{}') into v_sin_path
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'privado') and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%');
  v_res := v_res || jsonb_build_object('id', 'funciones', 'titulo', 'Funciones protegidas',
    'estado', case when cardinality(v_sin_path) > 0 then 'riesgo' else 'ok' end,
    'detalle', case when cardinality(v_sin_path) > 0
      then 'Funciones con privilegios sin ruta fija: ' || array_to_string(v_sin_path, ', ') || '.'
      else 'Todas las funciones con privilegios tienen ruta fija (search_path).' end);

  return v_res;
end $$;
revoke execute on function public.revision_seguridad() from public, anon;
grant execute on function public.revision_seguridad() to authenticated;
