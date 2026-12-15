-- Gestión completa de usuarios desde el CRM (Seguridad › Usuarios, solo administrador).
-- Ejecutar después de 20270310000000_resumenes_automaticos.sql.
--
-- El administrador crea (con invitación o con contraseña inicial), edita (nombre, cargo, correo, rol, acceso),
-- restablece la contraseña y elimina usuarios sin entrar al panel de Supabase.
--
-- Cómo está armado (para poder cambiar de proveedor de inicio de sesión más adelante):
--  * Las REGLAS viven aquí, en la base: autorizar_gestion_usuario() decide si se puede (solo administrador
--    activo, nunca sobre sí mismo, siempre queda un administrador, correo único, reasignación antes de
--    eliminar) y deja cada acción en la Bitácora. Es SQL estándar de PostgreSQL.
--  * Las CUENTAS (correo y contraseña) las guarda el servicio de autenticación. Hoy es Supabase Auth; el
--    único archivo que habla con él para administrar cuentas es servidor/identidad/supabase.ts, llamado por
--    /api/usuarios (Cloudflare). Ver docs/identidad.md.
--
--  1. perfiles.debe_cambiar_clave: quien entra con contraseña inicial o por invitación crea la suya al entrar.
--  2. crear_perfil(): las cuentas creadas por el administrador desde el CRM entran activas.
--  3. El correo de la cuenta se copia solo a perfiles cuando cambia en el servicio de autenticación.
--  4. autorizar_gestion_usuario() y datos_de_usuario().
--  5. Bitácora y Auditoría guardan el nombre de quien hizo el cambio, para no perderlo si su cuenta se elimina.
--  6. revision_seguridad(): las cuentas creadas desde el CRM no cuentan como «sin invitación».

-- ---------------------------------------------------------------------------
-- 1. Cambio de contraseña pendiente
-- ---------------------------------------------------------------------------
alter table public.perfiles add column if not exists debe_cambiar_clave boolean not null default false;

-- La persona avisa que ya creó su contraseña (solo puede apagar su propia marca).
create or replace function public.clave_cambiada()
returns void language sql security definer set search_path = public as $$
  update public.perfiles set debe_cambiar_clave = false where id = auth.uid() and debe_cambiar_clave
$$;
revoke execute on function public.clave_cambiada() from public, anon;
grant execute on function public.clave_cambiada() to authenticated;

-- Nadie más que el administrador (o el servidor) prende la marca.
create or replace function public.proteger_marca_clave()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and new.debe_cambiar_clave and not old.debe_cambiar_clave
     and coalesce(public.mi_rol() <> 'admin', true) then
    raise exception 'Solo un administrador pide cambiar la contraseña.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.proteger_marca_clave() from public, anon, authenticated;
drop trigger if exists perfil_marca_clave on public.perfiles;
create trigger perfil_marca_clave before update on public.perfiles for each row execute function public.proteger_marca_clave();

-- ---------------------------------------------------------------------------
-- 2. Cuentas nuevas
-- ---------------------------------------------------------------------------
create or replace function public.crear_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_fila jsonb := to_jsonb(new);
  v_invitado boolean := (v_fila ->> 'invited_at') is not null;
  -- Marca que solo puede poner la clave de servicio (app_metadata), nunca la persona.
  v_crm boolean := coalesce(v_fila -> 'raw_app_meta_data' ->> 'creado_en_crm', '') = 'true';
  v_primero boolean := not exists (select 1 from public.perfiles);
begin
  insert into public.perfiles (id, nombre, correo, rol, activo, debe_cambiar_clave)
  values (
    new.id,
    left(coalesce(trim(v_fila -> 'raw_user_meta_data' ->> 'nombre'), ''), 150),
    lower(coalesce(new.email, '')),
    case when v_primero and v_invitado then 'admin'::public.rol_usuario else 'comercial'::public.rol_usuario end,
    v_invitado or v_crm,
    v_invitado or v_crm
  );
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 3. El correo de la cuenta manda
-- ---------------------------------------------------------------------------
create or replace function public.sincronizar_correo()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Lo ejecuta el servicio de autenticación (sin sesión de usuario): proteger_perfil lo permite.
  update public.perfiles set correo = lower(coalesce(new.email, '')) where id = new.id;
  return new;
end $$;
revoke execute on function public.sincronizar_correo() from public, anon, authenticated;
drop trigger if exists al_cambiar_correo on auth.users;
create trigger al_cambiar_correo
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.sincronizar_correo();

-- ---------------------------------------------------------------------------
-- 4. Reglas de la gestión de usuarios
-- ---------------------------------------------------------------------------
create or replace function public.correo_valido(p text)
returns boolean language sql immutable as $$
  select coalesce(p, '') ~ '^[^@\s<>"]+@[^@\s<>"]+\.[a-z]{2,}$' and length(p) <= 254
$$;
revoke execute on function public.correo_valido(text) from public, anon;
grant execute on function public.correo_valido(text) to authenticated;

-- Qué tiene a su cargo una persona (para el aviso antes de eliminar).
create or replace function public.datos_de_usuario(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if public.mi_rol() is distinct from 'admin' or not public.es_miembro() then
    raise exception 'Solo el administrador gestiona usuarios.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'oportunidades', (select count(*) from public.oportunidades where responsable_id = p_id),
    'oportunidades_abiertas', (select count(*) from public.oportunidades where responsable_id = p_id and etapa not in ('ganada', 'perdida')),
    'entidades', (select count(*) from public.entidades where responsable_id = p_id),
    'tareas_pendientes', (select count(*) from public.tareas where responsable_id = p_id and not hecha),
    'propuestas', (select count(*) from public.propuestas where enviada_por = p_id or revisada_por = p_id)
  );
end $$;
revoke execute on function public.datos_de_usuario(uuid) from public, anon;
grant execute on function public.datos_de_usuario(uuid) to authenticated;

-- Punto único que llama el servidor (/api/usuarios) con la sesión del administrador ANTES de tocar la cuenta.
-- Acciones: crear, correo, clave, acceso, eliminar. Devuelve los datos que el servidor necesita.
create or replace function public.autorizar_gestion_usuario(p_accion text, p_id uuid, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_d jsonb := coalesce(p_datos, '{}');
  v_p public.perfiles;
  v_quien text;
  v_correo text;
  v_nombre text;
  v_rol text;
  v_modo text;
  v_destino uuid;
  v_datos jsonb;
begin
  if public.mi_rol() is distinct from 'admin' or not public.es_miembro() then
    raise exception 'Solo el administrador gestiona usuarios.' using errcode = '42501';
  end if;

  if p_accion = 'crear' then
    v_correo := lower(btrim(coalesce(v_d ->> 'correo', '')));
    v_nombre := regexp_replace(btrim(coalesce(v_d ->> 'nombre', '')), '\s+', ' ', 'g');
    v_rol := coalesce(v_d ->> 'rol', 'comercial');
    v_modo := coalesce(v_d ->> 'modo', 'invitacion');
    if not public.correo_valido(v_correo) then
      raise exception 'Escriba un correo válido.' using errcode = '22023';
    end if;
    if exists (select 1 from public.perfiles where lower(correo) = v_correo) then
      raise exception 'Ese correo ya tiene una cuenta en el CRM.' using errcode = '22023';
    end if;
    if v_nombre <> '' and (array_length(string_to_array(v_nombre, ' '), 1) < 2 or length(v_nombre) > 150) then
      raise exception 'Escriba el nombre completo: nombre y apellido.' using errcode = '22023';
    end if;
    if v_rol not in ('comercial', 'director', 'admin') then
      raise exception 'Rol no válido.' using errcode = '22023';
    end if;
    if v_modo not in ('invitacion', 'clave') then
      raise exception 'Elija invitación o contraseña inicial.' using errcode = '22023';
    end if;
    perform public.registrar_bitacora(case when v_modo = 'invitacion' then 'usuario_invitado' else 'usuario_creado' end,
      v_correo, jsonb_build_object('rol', v_rol, 'modo', v_modo));
    return jsonb_build_object('correo', v_correo, 'nombre', v_nombre, 'rol', v_rol, 'modo', v_modo);
  end if;

  select * into v_p from public.perfiles where id = p_id;
  if not found then
    raise exception 'Ese usuario no existe.' using errcode = '22023';
  end if;
  v_quien := coalesce(nullif(v_p.nombre, ''), v_p.correo);

  if p_accion = 'correo' then
    v_correo := lower(btrim(coalesce(v_d ->> 'correo', '')));
    if p_id = auth.uid() then
      raise exception 'No puede cambiar su propio correo desde aquí; pídaselo a otro administrador.' using errcode = '42501';
    end if;
    if not public.correo_valido(v_correo) then
      raise exception 'Escriba un correo válido.' using errcode = '22023';
    end if;
    if v_correo = lower(v_p.correo) then
      raise exception 'Es el mismo correo que ya tiene.' using errcode = '22023';
    end if;
    if exists (select 1 from public.perfiles where lower(correo) = v_correo and id <> p_id) then
      raise exception 'Ese correo ya tiene una cuenta en el CRM.' using errcode = '22023';
    end if;
    perform public.registrar_bitacora('usuario_correo', v_quien, jsonb_build_object('antes', v_p.correo, 'despues', v_correo));
    return jsonb_build_object('correo', v_correo, 'antes', v_p.correo);
  end if;

  if p_accion = 'clave' then
    v_modo := coalesce(v_d ->> 'modo', 'enlace');
    if v_modo not in ('enlace', 'temporal') then
      raise exception 'Elija enlace por correo o contraseña temporal.' using errcode = '22023';
    end if;
    if not v_p.activo then
      raise exception 'Active primero la cuenta para restablecer su contraseña.' using errcode = '22023';
    end if;
    if v_modo = 'temporal' then
      update public.perfiles set debe_cambiar_clave = true where id = p_id;
    end if;
    perform public.registrar_bitacora('usuario_clave', v_quien, jsonb_build_object('modo', v_modo));
    return jsonb_build_object('correo', v_p.correo, 'modo', v_modo);
  end if;

  -- El acceso se cambia primero en perfiles (con sus reglas); esto solo confirma el estado para
  -- bloquear o desbloquear también la cuenta en el servicio de autenticación.
  if p_accion = 'acceso' then
    if (v_d ->> 'activo') is null or (v_d ->> 'activo')::boolean is distinct from v_p.activo then
      raise exception 'El acceso no coincide con el perfil. Recargue la página.' using errcode = '22023';
    end if;
    return jsonb_build_object('correo', v_p.correo, 'activo', v_p.activo);
  end if;

  if p_accion = 'eliminar' then
    if p_id = auth.uid() then
      raise exception 'No puede eliminar su propia cuenta.' using errcode = '42501';
    end if;
    if v_p.rol = 'admin' and v_p.activo
       and not exists (select 1 from public.perfiles where rol = 'admin' and activo and id <> p_id) then
      raise exception 'Debe quedar al menos un administrador activo.' using errcode = '42501';
    end if;
    v_datos := public.datos_de_usuario(p_id);
    v_destino := nullif(v_d ->> 'reasignar_a', '')::uuid;
    if v_destino is null and ((v_datos ->> 'oportunidades')::int + (v_datos ->> 'entidades')::int + (v_datos ->> 'tareas_pendientes')::int) > 0 then
      raise exception 'Tiene oportunidades, entidades o tareas a su cargo: elija a quién pasarlas.' using errcode = '22023';
    end if;
    if v_destino is not null then
      if v_destino = p_id or not exists (select 1 from public.perfiles where id = v_destino and activo) then
        raise exception 'Elija una persona activa para recibir sus datos.' using errcode = '22023';
      end if;
      update public.oportunidades set responsable_id = v_destino where responsable_id = p_id;
      update public.entidades set responsable_id = v_destino where responsable_id = p_id;
      update public.tareas set responsable_id = v_destino where responsable_id = p_id and not hecha;
      update public.configuracion set responsable_solicitudes = v_destino where responsable_solicitudes = p_id;
    end if;
    -- Queda sin acceso de inmediato, aunque el servicio de autenticación tarde o falle al borrar la cuenta.
    update public.perfiles set activo = false where id = p_id and activo;
    perform public.registrar_bitacora('usuario_eliminado', v_quien, v_datos || jsonb_build_object(
      'correo', v_p.correo, 'rol', v_p.rol,
      'reasignado_a', case when v_destino is null then null else (select coalesce(nullif(nombre, ''), correo) from public.perfiles where id = v_destino) end));
    return jsonb_build_object('correo', v_p.correo);
  end if;

  raise exception 'Acción no válida.' using errcode = '22023';
end $$;
revoke execute on function public.autorizar_gestion_usuario(text, uuid, jsonb) from public, anon;
grant execute on function public.autorizar_gestion_usuario(text, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Nombre de quien hizo el cambio en Bitácora y Auditoría
-- ---------------------------------------------------------------------------
alter table public.bitacora_seguridad add column if not exists actor_nombre text not null default '';
alter table public.auditoria add column if not exists actor_nombre text not null default '';

create or replace function public.poner_actor_nombre()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.actor_id is not null and coalesce(new.actor_nombre, '') = '' then
    new.actor_nombre := coalesce((select coalesce(nullif(nombre, ''), correo) from public.perfiles where id = new.actor_id), '');
  end if;
  return new;
end $$;
revoke execute on function public.poner_actor_nombre() from public, anon, authenticated;
drop trigger if exists actor_nombre on public.bitacora_seguridad;
create trigger actor_nombre before insert on public.bitacora_seguridad for each row execute function public.poner_actor_nombre();
drop trigger if exists actor_nombre on public.auditoria;
create trigger actor_nombre before insert on public.auditoria for each row execute function public.poner_actor_nombre();

update public.bitacora_seguridad b set actor_nombre = coalesce(nullif(p.nombre, ''), p.correo)
from public.perfiles p where p.id = b.actor_id and b.actor_nombre = '';
update public.auditoria a set actor_nombre = coalesce(nullif(p.nombre, ''), p.correo)
from public.perfiles p where p.id = a.actor_id and a.actor_nombre = '';

-- ---------------------------------------------------------------------------
-- 6. Revisión: las cuentas creadas por el administrador desde el CRM son conocidas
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
  where p.activo and (to_jsonb(u) ->> 'invited_at') is null
    and coalesce(to_jsonb(u) -> 'raw_app_meta_data' ->> 'creado_en_crm', '') <> 'true';
  v_res := v_res || jsonb_build_object('id', 'invitacion', 'titulo', 'Cuentas activas sin invitación',
    'estado', case when cardinality(v_sin_invitacion) > 0 then 'aviso' else 'ok' end,
    'detalle', case when cardinality(v_sin_invitacion) > 0
      then 'Revise que las conozca: ' || array_to_string(v_sin_invitacion, ', ') || '.'
      else 'Todas las cuentas activas entraron por invitación o las creó el administrador desde el CRM.' end);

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