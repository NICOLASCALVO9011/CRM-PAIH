-- Aceptación en línea de la propuesta.
--
-- El comercial crea un enlace privado de la propuesta aprobada y se lo envía al gerente. Con ese enlace,
-- sin usuario ni contraseña, el gerente:
--   * ve la propuesta tal como sale en Word y la puede descargar o imprimir;
--   * la acepta escribiendo su nombre y cargo (la oportunidad pasa sola a Ganada);
--   * o deja una pregunta, que le llega al comercial como tarea y aviso.
-- Cada vez que la abre queda en el historial y el comercial recibe un aviso (uno por día), para llamar
-- justo cuando el cliente la está mirando.
--
-- El enlace lleva un código aleatorio de 64 caracteres: no se puede adivinar. Se puede cambiar por uno
-- nuevo (el anterior deja de servir). Los visitantes solo usan las tres funciones públicas de abajo.
-- Ejecutar después de 20270115000000_reps.sql.

-- ---------------------------------------------------------------------------
-- 1. Avisos nuevos
-- ---------------------------------------------------------------------------
alter table public.avisos drop constraint if exists avisos_tipo_check;
alter table public.avisos add constraint avisos_tipo_check check (tipo in (
  'solicitud_contacto', 'prueba', 'resumen_diario', 'propuesta_por_aprobar', 'propuesta_revisada',
  'oportunidad_quieta', 'propuesta_sin_respuesta', 'propuesta_por_vencer', 'renovacion', 'respuesta_contacto',
  'propuesta_vista', 'propuesta_aceptada', 'propuesta_pregunta'));

-- ---------------------------------------------------------------------------
-- 2. Enlaces
-- ---------------------------------------------------------------------------
create table if not exists public.propuesta_enlaces (
  token text primary key check (token ~ '^[a-f0-9]{64}$'),
  propuesta_id uuid not null references public.propuestas (id) on delete cascade,
  activo boolean not null default true,
  creado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_en timestamptz not null default now(),
  vistas integer not null default 0,
  primera_vista timestamptz,
  ultima_vista timestamptz,
  aceptada_en timestamptz,
  aceptada_nombre text not null default '' check (length(aceptada_nombre) <= 150),
  aceptada_cargo text not null default '' check (length(aceptada_cargo) <= 150),
  preguntas_dia date,
  preguntas_hoy integer not null default 0
);
create unique index if not exists propuesta_enlace_activo on public.propuesta_enlaces (propuesta_id) where activo;

alter table public.propuesta_enlaces enable row level security;
drop policy if exists enlaces_leer on public.propuesta_enlaces;
create policy enlaces_leer on public.propuesta_enlaces for select to authenticated
  using (exists (select 1 from public.propuestas p where p.id = propuesta_id and public.puede_ver_oportunidad(p.oportunidad_id)));
-- Nadie escribe directo: solo con las funciones de abajo.
revoke all on public.propuesta_enlaces from anon;
revoke insert, update, delete, truncate on public.propuesta_enlaces from authenticated;

-- ---------------------------------------------------------------------------
-- 3. Crear (o cambiar) el enlace de una propuesta aprobada. Equipo con permiso «propuestas».
-- ---------------------------------------------------------------------------
create or replace function public.enlace_propuesta(p_propuesta uuid, p_nuevo boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_prop public.propuestas;
  v_token text;
begin
  if not public.es_miembro() or not public.tiene_permiso('propuestas') then
    raise exception 'Su rol no tiene acceso a Propuestas.' using errcode = '42501';
  end if;
  select * into v_prop from public.propuestas where id = p_propuesta;
  if not found or not public.puede_ver_oportunidad(v_prop.oportunidad_id) then
    raise exception 'La propuesta no existe' using errcode = '42501';
  end if;
  if v_prop.estado <> 'aprobada' then
    raise exception 'Solo una propuesta aprobada se puede compartir con el cliente.';
  end if;
  if p_nuevo then
    update public.propuesta_enlaces set activo = false where propuesta_id = p_propuesta and activo;
  end if;
  select token into v_token from public.propuesta_enlaces where propuesta_id = p_propuesta and activo;
  if v_token is null then
    v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into public.propuesta_enlaces (token, propuesta_id, creado_por) values (v_token, p_propuesta, auth.uid());
    insert into public.eventos (oportunidad_id, tipo, detalle)
    values (v_prop.oportunidad_id, 'propuesta', 'Propuesta ' || v_prop.numero || ': ' ||
      case when p_nuevo then 'se cambió el enlace para el cliente (el anterior ya no sirve)' else 'se creó el enlace para el cliente' end);
  end if;
  return v_token;
end $$;
revoke execute on function public.enlace_propuesta(uuid, boolean) from public, anon;
grant execute on function public.enlace_propuesta(uuid, boolean) to authenticated;

-- Enlace activo vigente o null. Uso interno.
create or replace function public.enlace_valido(p_token text)
returns public.propuesta_enlaces language sql stable security definer set search_path = public as $$
  select e.* from public.propuesta_enlaces e
  where e.token = lower(trim(coalesce(p_token, ''))) and e.activo
$$;
revoke execute on function public.enlace_valido(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Lo que ve el cliente (y registro de la visita)
-- p_registrar = false cuando quien abre es alguien del equipo con sesión iniciada.
-- ---------------------------------------------------------------------------
create or replace function public.propuesta_publica(p_token text, p_registrar boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_enl public.propuesta_enlaces;
  v_prop public.propuestas;
  v_op public.oportunidades;
  v_ent public.entidades;
  v_ger public.contactos;
  v_firma public.perfiles;
  v_autor public.perfiles;
  v_resp public.perfiles;
  v_cfg public.configuracion;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_vencida boolean;
  v_primera boolean;
begin
  v_enl := public.enlace_valido(p_token);
  if v_enl.token is null then
    return jsonb_build_object('existe', false);
  end if;
  select * into v_prop from public.propuestas where id = v_enl.propuesta_id;
  select * into v_op from public.oportunidades where id = v_prop.oportunidad_id;
  select * into v_ent from public.entidades where id = v_op.entidad_id;
  select * into v_ger from public.contactos where entidad_id = v_ent.id and es_gerente limit 1;
  select * into v_cfg from public.configuracion where id = 1;
  select * into v_resp from public.perfiles where id = v_op.responsable_id;
  select * into v_autor from public.perfiles where id = v_prop.enviada_por;
  -- Firma: quien aprobó o, si fue automática, el gerente comercial del equipo (igual que en el cotizador).
  select * into v_firma from public.perfiles where id = v_prop.revisada_por;
  if v_firma.id is null then
    select * into v_firma from public.perfiles where activo and rol = 'director' order by creado_en limit 1;
  end if;
  if v_firma.id is null then
    select * into v_firma from public.perfiles where activo and rol = 'admin' order by creado_en limit 1;
  end if;
  v_vencida := v_prop.vigente_hasta is not null and v_prop.vigente_hasta < v_hoy;

  if p_registrar and v_prop.estado = 'aprobada' then
    v_primera := v_enl.primera_vista is null;
    -- Un registro en el historial y un aviso por día, aunque la abra muchas veces.
    if v_enl.ultima_vista is null or (v_enl.ultima_vista at time zone 'America/Bogota')::date < v_hoy then
      insert into public.eventos (oportunidad_id, tipo, detalle)
      values (v_op.id, 'propuesta', 'Propuesta ' || v_prop.numero || ': el cliente la abrió en línea' ||
        case when v_primera then ' por primera vez' else ' (vez ' || (v_enl.vistas + 1) || ')' end);
      if v_op.responsable_id is not null and v_prop.estado_cliente not in ('aceptada', 'no_aceptada') then
        perform public.encolar_aviso_unico(v_op.responsable_id, 'propuesta_vista', 'vista:' || v_enl.token || ':' || v_hoy,
          v_ent.nombre || ' está mirando la propuesta ' || v_prop.numero,
          coalesce(nullif(v_ger.nombre, ''), 'El cliente') || ' de ' || v_ent.nombre || ' abrió la propuesta ' || v_prop.numero ||
          case when v_primera then ' por primera vez.' else ' otra vez (' || (v_enl.vistas + 1) || ' veces en total).' end ||
          E'\n\nEs buen momento para llamar y resolver dudas.');
      end if;
    end if;
    update public.propuesta_enlaces set
      vistas = vistas + 1,
      primera_vista = coalesce(primera_vista, now()),
      ultima_vista = now()
    where token = v_enl.token;
  end if;

  return jsonb_build_object(
    'existe', true,
    'numero', v_prop.numero,
    'version', v_prop.version,
    'estado', v_prop.estado,
    'estado_cliente', v_prop.estado_cliente,
    'vigente_hasta', v_prop.vigente_hasta,
    'vencida', v_vencida,
    'fecha', coalesce(v_prop.revisada_en, v_prop.enviada_en),
    'paquete', v_prop.paquete,
    'valor_implementacion', v_prop.valor_implementacion,
    'valor_mensual', v_prop.valor_mensual,
    'valor_primer_anio', v_prop.valor_primer_anio,
    'con_iva', v_prop.con_iva,
    -- El contenido solo se entrega si la versión actual está aprobada.
    'cotizacion', case when v_prop.estado = 'aprobada' then v_prop.cotizacion end,
    'entidad', v_ent.nombre,
    'nit', v_ent.nit,
    'ciudad', v_ent.ciudad,
    'tipo', v_ent.tipo,
    'complejidad', v_ent.complejidad,
    'sedes', v_ent.sedes,
    'gerente', coalesce(v_ger.nombre, ''),
    'gerente_cargo', coalesce(nullif(v_ger.cargo, ''), 'Gerente general'),
    'firma', coalesce(nullif(trim(v_firma.nombre), ''), 'Director comercial PAIH'),
    'firma_cargo', coalesce(nullif(trim(v_firma.cargo), ''), v_cfg.cargo_director, 'Director comercial'),
    'elaborada_por', concat_ws(' · ', nullif(trim(coalesce(v_autor.nombre, '')), ''), nullif(trim(coalesce(v_autor.cargo, '')), '')),
    'comercial', coalesce(nullif(trim(v_resp.nombre), ''), 'Equipo comercial PAIH'),
    'comercial_cargo', coalesce(v_resp.cargo, ''),
    'comercial_correo', coalesce(v_resp.correo, ''),
    'aceptada_en', v_enl.aceptada_en,
    'aceptada_nombre', v_enl.aceptada_nombre,
    'aceptada_cargo', v_enl.aceptada_cargo
  );
end $$;
revoke execute on function public.propuesta_publica(text, boolean) from public;
grant execute on function public.propuesta_publica(text, boolean) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. El cliente acepta
-- ---------------------------------------------------------------------------
create or replace function public.propuesta_aceptar(p_token text, p_nombre text, p_cargo text, p_acepto boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_enl public.propuesta_enlaces;
  v_prop public.propuestas;
  v_op public.oportunidades;
  v_ent public.entidades;
  v_nombre text := left(regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), 150);
  v_cargo text := left(regexp_replace(trim(coalesce(p_cargo, '')), '\s+', ' ', 'g'), 150);
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_ganada boolean := true;
  v_error text;
begin
  v_enl := public.enlace_valido(p_token);
  if v_enl.token is null then raise exception 'El enlace no es válido o ya no está activo.' using errcode = '22023'; end if;
  if not coalesce(p_acepto, false) then raise exception 'Marque la casilla para confirmar la aceptación.' using errcode = '22023'; end if;
  if length(v_nombre) < 3 then raise exception 'Escriba su nombre completo.' using errcode = '22023'; end if;
  if v_cargo = '' then raise exception 'Escriba su cargo.' using errcode = '22023'; end if;

  select * into v_prop from public.propuestas where id = v_enl.propuesta_id for update;
  if v_prop.estado_cliente = 'aceptada' then
    return jsonb_build_object('ok', true, 'ya', true);
  end if;
  if v_prop.estado <> 'aprobada' then raise exception 'Esta propuesta se está actualizando. Pida la versión nueva a su asesor.' using errcode = '22023'; end if;
  if v_prop.estado_cliente = 'no_aceptada' then raise exception 'Esta propuesta quedó cerrada. Comuníquese con su asesor.' using errcode = '22023'; end if;
  if v_prop.vigente_hasta is not null and v_prop.vigente_hasta < v_hoy then
    raise exception 'Esta propuesta venció el %. Pida a su asesor una propuesta actualizada.', to_char(v_prop.vigente_hasta, 'DD/MM/YYYY') using errcode = '22023';
  end if;
  select * into v_op from public.oportunidades where id = v_prop.oportunidad_id;
  select * into v_ent from public.entidades where id = v_op.entidad_id;

  update public.propuesta_enlaces set aceptada_en = now(), aceptada_nombre = v_nombre, aceptada_cargo = v_cargo
    where token = v_enl.token;
  update public.propuestas set estado_cliente = 'aceptada', actualizado_en = now() where id = v_prop.id;
  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (v_op.id, 'propuesta', 'Propuesta ' || v_prop.numero || ': aceptada en línea por ' || v_nombre || ' (' || v_cargo || ')');

  -- La oportunidad pasa a Ganada (con su postventa). Si una regla lo impide, la aceptación queda
  -- registrada igual y el comercial recibe una tarea para terminar el paso.
  begin
    if v_op.etapa <> 'ganada' then
      update public.oportunidades set etapa = 'ganada' where id = v_op.id;
    end if;
    update public.tareas set hecha = true where propuesta_id = v_prop.id and automatica and not hecha;
  exception when others then
    v_ganada := false;
    v_error := sqlerrm;
  end;
  if not v_ganada then
    insert into public.eventos (oportunidad_id, tipo, detalle)
    values (v_op.id, 'propuesta', left('No se pudo pasar a Ganada automáticamente: ' || v_error, 6000));
    insert into public.tareas (oportunidad_id, propuesta_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
    values (v_op.id, v_prop.id, left('Pasar a Ganada: el cliente aceptó en línea la propuesta ' || v_prop.numero, 300),
            'otro', v_hoy, v_op.responsable_id, null, false);
  end if;

  if v_op.responsable_id is not null then
    perform public.encolar_aviso_unico(v_op.responsable_id, 'propuesta_aceptada', 'aceptada:' || v_prop.id,
      v_ent.nombre || ' aceptó la propuesta ' || v_prop.numero,
      v_nombre || ' (' || v_cargo || ') aceptó en línea la propuesta ' || v_prop.numero || ' de ' || v_ent.nombre || '.' ||
      case when v_ganada then E'\n\nLa oportunidad ya está en Ganada y se agendaron las tareas de implementación.'
           else E'\n\nNo se pudo pasar a Ganada sola: revise la oportunidad (' || v_error || ').' end);
  end if;
  return jsonb_build_object('ok', true, 'ya', false);
end $$;
revoke execute on function public.propuesta_aceptar(text, text, text, boolean) from public;
grant execute on function public.propuesta_aceptar(text, text, text, boolean) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. El cliente deja una pregunta (máximo 5 por día por enlace)
-- ---------------------------------------------------------------------------
create or replace function public.propuesta_preguntar(p_token text, p_texto text, p_contacto text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_enl public.propuesta_enlaces;
  v_prop public.propuestas;
  v_op public.oportunidades;
  v_ent public.entidades;
  v_texto text := left(trim(coalesce(p_texto, '')), 2000);
  v_contacto text := left(regexp_replace(trim(coalesce(p_contacto, '')), '[<>]', '', 'g'), 200);
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  v_enl := public.enlace_valido(p_token);
  if v_enl.token is null then raise exception 'El enlace no es válido o ya no está activo.' using errcode = '22023'; end if;
  if length(v_texto) < 3 then raise exception 'Escriba su pregunta.' using errcode = '22023'; end if;
  if v_enl.preguntas_dia = v_hoy and v_enl.preguntas_hoy >= 5 then
    raise exception 'Ya recibimos varias preguntas hoy. Su asesor le va a contactar.' using errcode = '22023';
  end if;
  update public.propuesta_enlaces set
    preguntas_hoy = case when preguntas_dia = v_hoy then preguntas_hoy + 1 else 1 end,
    preguntas_dia = v_hoy
  where token = v_enl.token;

  select * into v_prop from public.propuestas where id = v_enl.propuesta_id;
  select * into v_op from public.oportunidades where id = v_prop.oportunidad_id;
  select * into v_ent from public.entidades where id = v_op.entidad_id;

  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (v_op.id, 'propuesta', left('Propuesta ' || v_prop.numero || ': pregunta del cliente en línea' ||
    case when v_contacto <> '' then ' (' || v_contacto || ')' else '' end || ': «' || v_texto || '»', 6000));
  insert into public.tareas (oportunidad_id, propuesta_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
  values (v_op.id, v_prop.id, left('Responder la pregunta sobre la propuesta ' || v_prop.numero || ': ' || v_texto, 300),
          'llamada', v_hoy, v_op.responsable_id, null, false);
  if v_op.responsable_id is not null then
    perform public.encolar_aviso(v_op.responsable_id, 'propuesta_pregunta',
      'Pregunta de ' || v_ent.nombre || ' sobre la propuesta ' || v_prop.numero,
      'El cliente dejó esta pregunta en la propuesta ' || v_prop.numero || ':' || E'\n\n«' || v_texto || '»' ||
      case when v_contacto <> '' then E'\n\nDatos de contacto que dejó: ' || v_contacto else '' end ||
      E'\n\nQuedó una tarea para hoy en el CRM.');
  end if;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.propuesta_preguntar(text, text, text) from public;
grant execute on function public.propuesta_preguntar(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. La plantilla «Envío de propuesta» incluye el enlace (solo si nadie la ha cambiado).
-- ---------------------------------------------------------------------------
update public.plantillas_correo
set cuerpo = E'Hola, {{gerente}}:\n\nLe comparto la propuesta {{propuesta}} para {{entidad}}. En este enlace la puede ver y descargar y, si está de acuerdo, aceptarla en línea:\n{{enlace_propuesta}}\n\nLa suscripción es de {{valor_mensual}} al mes y la propuesta está vigente hasta el {{vigencia}}.\n\nQuedo atento a sus comentarios. Con gusto la revisamos juntos en una llamada corta.\n\nCordialmente,\n{{comercial}}\n{{comercial_cargo}}'
where nombre = 'Envío de propuesta'
  and cuerpo = E'Hola, {{gerente}}:\n\nAdjunto la propuesta {{propuesta}} para {{entidad}}. La suscripción es de {{valor_mensual}} al mes y la propuesta está vigente hasta el {{vigencia}}.\n\nQuedo atento a sus comentarios. Con gusto la revisamos juntos en una llamada corta.\n\nCordialmente,\n{{comercial}}\n{{comercial_cargo}}';
