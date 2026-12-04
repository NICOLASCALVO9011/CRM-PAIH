-- Seguimiento de propuestas y datos obligatorios para proponer (mejoras «Seguimiento de propuesta»
-- y «Etapas del embudo» del documento de mejoras).
-- 1. Segundo seguimiento automático a los N días de enviada (10 por defecto); se cancela si el cliente responde.
-- 2. Aviso y tarea cuando una propuesta enviada está por vencer (5 días antes por defecto), en la revisión diaria.
-- 3. Para llegar a Propuesta, Negociación o Ganada la entidad debe tener gerente con correo y número de camas
--    (cada exigencia se puede apagar en Configuración).
-- Correr después de 20261215000000_plan_visitas.sql.

alter table public.configuracion
  add column if not exists dias_segundo_seguimiento integer not null default 10
    check (dias_segundo_seguimiento between 0 and 90),
  add column if not exists aviso_vigencia boolean not null default true,
  add column if not exists dias_aviso_vigencia integer not null default 5
    check (dias_aviso_vigencia between 1 and 30),
  add column if not exists exigir_gerente_correo boolean not null default true,
  add column if not exists exigir_camas boolean not null default true;

alter table public.avisos drop constraint if exists avisos_tipo_check;
alter table public.avisos add constraint avisos_tipo_check check (tipo in (
  'solicitud_contacto', 'prueba', 'resumen_diario', 'propuesta_por_aprobar', 'propuesta_revisada',
  'oportunidad_quieta', 'propuesta_sin_respuesta', 'propuesta_por_vencer'));

-- ---------------------------------------------------------------------------
-- 1. Envío al cliente con segundo seguimiento; «no aceptada» cierra los seguimientos.
-- ---------------------------------------------------------------------------
create or replace function public.estado_cliente_propuesta(p_propuesta uuid, p_estado text)
returns public.propuestas
language plpgsql security definer set search_path = public as $$
declare
  v_prop public.propuestas;
  v_dias integer;
  v_dias2 integer;
begin
  if not public.es_miembro() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_estado not in ('sin_enviar', 'enviada', 'aceptada', 'no_aceptada') then raise exception 'Estado no válido'; end if;
  select * into v_prop from public.propuestas where id = p_propuesta for update;
  if not found then raise exception 'La propuesta no existe'; end if;
  if v_prop.estado <> 'aprobada' and p_estado <> 'sin_enviar' then
    raise exception 'Solo una propuesta aprobada se puede enviar al cliente';
  end if;

  update public.propuestas set
    estado_cliente = p_estado,
    enviada_cliente_en = case when p_estado = 'enviada' then now() when p_estado = 'sin_enviar' then null else enviada_cliente_en end,
    actualizado_en = now()
  where id = v_prop.id returning * into v_prop;

  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (v_prop.oportunidad_id, 'propuesta', 'Propuesta ' || v_prop.numero || ': ' ||
    case p_estado when 'enviada' then 'enviada al cliente' when 'aceptada' then 'aceptada por el cliente'
                  when 'no_aceptada' then 'no aceptada por el cliente' else 'marcada sin enviar' end);

  if p_estado = 'enviada' then
    -- Cierra la tarea "Enviar la propuesta" y agenda el seguimiento.
    update public.tareas set hecha = true
      where propuesta_id = v_prop.id and automatica and not hecha and titulo like 'Enviar la propuesta%';
    select dias_seguimiento into v_dias from public.configuracion where id = 1;
    insert into public.tareas (oportunidad_id, propuesta_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
    select v_prop.oportunidad_id, v_prop.id, 'Hacer seguimiento a la propuesta ' || v_prop.numero, 'llamada',
           (now() at time zone 'America/Bogota')::date + coalesce(v_dias, 3),
           coalesce(o.responsable_id, auth.uid()), auth.uid(), true
    from public.oportunidades o where o.id = v_prop.oportunidad_id;
    -- Segundo seguimiento (0 = desactivado). Se cancela solo cuando el cliente responde.
    select dias_segundo_seguimiento into v_dias2 from public.configuracion where id = 1;
    if coalesce(v_dias2, 0) > coalesce(v_dias, 3) then
      insert into public.tareas (oportunidad_id, propuesta_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
      select v_prop.oportunidad_id, v_prop.id, 'Segundo seguimiento a la propuesta ' || v_prop.numero, 'llamada',
             (now() at time zone 'America/Bogota')::date + v_dias2,
             coalesce(o.responsable_id, auth.uid()), auth.uid(), true
      from public.oportunidades o where o.id = v_prop.oportunidad_id;
    end if;
    update public.oportunidades set etapa = 'propuesta'
      where id = v_prop.oportunidad_id and etapa in ('prospecto', 'contacto', 'demo');
  elsif p_estado = 'aceptada' then
    update public.oportunidades set etapa = 'ganada' where id = v_prop.oportunidad_id;
    update public.tareas set hecha = true where propuesta_id = v_prop.id and automatica and not hecha;
  elsif p_estado = 'no_aceptada' then
    -- El cliente respondió: los seguimientos automáticos de esta propuesta ya no aplican.
    update public.tareas set hecha = true where propuesta_id = v_prop.id and automatica and not hecha;
  end if;
  return v_prop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Propuestas por vencer: aviso al responsable y tarea para renovarla o cerrarla. Una vez por vigencia.
-- ---------------------------------------------------------------------------
create or replace function public.revisar_vigencia_propuestas()
returns integer language plpgsql security definer set search_path = public as $$
declare
  c public.configuracion;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_n integer := 0;
  r record;
begin
  select * into c from public.configuracion where id = 1;
  if not c.aviso_vigencia then return 0; end if;
  for r in
    select p.id, p.numero, p.vigente_hasta, o.id as op_id, o.titulo, o.responsable_id, e.nombre as entidad,
           (p.vigente_hasta - v_hoy) as dias
    from public.propuestas p
    join public.oportunidades o on o.id = p.oportunidad_id
    join public.entidades e on e.id = o.entidad_id
    where p.estado = 'aprobada' and p.estado_cliente = 'enviada'
      and o.etapa not in ('ganada', 'perdida')
      and p.vigente_hasta between v_hoy and v_hoy + c.dias_aviso_vigencia
      -- Solo la versión vigente de cada número (las anteriores quedan reemplazadas).
      and not exists (select 1 from public.propuestas p2 where p2.oportunidad_id = p.oportunidad_id
                        and p2.estado = 'aprobada' and p2.enviada_en > p.enviada_en)
  loop
    if not exists (select 1 from public.tareas t where t.propuesta_id = r.id and t.automatica
                     and t.titulo like 'Renovar o cerrar la propuesta%') then
      insert into public.tareas (oportunidad_id, propuesta_id, titulo, tipo, vence, responsable_id, automatica)
      values (r.op_id, r.id, 'Renovar o cerrar la propuesta ' || r.numero || ' (vence el ' || to_char(r.vigente_hasta, 'DD/MM') || ')',
              'llamada', greatest(v_hoy, r.vigente_hasta - 1), r.responsable_id, true);
    end if;
    if r.responsable_id is not null and public.encolar_aviso_unico(r.responsable_id, 'propuesta_por_vencer',
         'vigencia:' || r.id || ':' || r.vigente_hasta,
         'Propuesta por vencer · ' || r.numero || ' · ' || r.entidad,
         'La propuesta ' || r.numero || ' de ' || r.entidad || ' vence '
           || case r.dias when 0 then 'hoy' when 1 then 'mañana' else 'en ' || r.dias || ' días' end
           || ' (' || to_char(r.vigente_hasta, 'DD/MM/YYYY') || ') y el cliente aún no la acepta.'
           || E'\n\nLlame al gerente para cerrarla o envíe una versión nueva con vigencia actualizada.') then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

revoke execute on function public.revisar_vigencia_propuestas() from public, anon, authenticated;

-- La revisión diaria (pg_cron, 7 a. m.) ahora también revisa las vigencias.
create or replace function public.revision_diaria()
returns integer language plpgsql security definer set search_path = public as $$
declare
  c public.configuracion;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_n integer := 0;
  r record;
  v_dir record;
  v_texto text;
  v_lineas text;
begin
  select * into c from public.configuracion where id = 1;
  perform public.crear_tareas_inactividad();
  v_n := v_n + public.revisar_vigencia_propuestas();

  -- b. Oportunidades quietas: una vez por cada periodo sin movimiento (la clave lleva la fecha del último).
  if c.aviso_quieta then
    for r in
      select o.id, o.titulo, o.etapa, o.responsable_id, e.nombre as entidad, x.ultimo,
             (v_hoy - (x.ultimo at time zone 'America/Bogota')::date) as dias
      from public.oportunidades o
      join public.entidades e on e.id = o.entidad_id
      cross join lateral (
        select greatest(o.actualizado_en, o.etapa_desde,
          coalesce((select max(ev.creado_en) from public.eventos ev where ev.oportunidad_id = o.id), o.creado_en),
          coalesce((select max(t.hecha_en) from public.tareas t where t.oportunidad_id = o.id), o.creado_en)) as ultimo
      ) x
      where o.etapa not in ('ganada', 'perdida')
        and x.ultimo < now() - make_interval(days => c.dias_sin_actividad)
    loop
      v_texto := 'La oportunidad «' || r.titulo || '» de ' || r.entidad || ' (' || public.etiqueta_etapa(r.etapa)
        || ') lleva ' || r.dias || ' días sin movimiento: ni actividades, ni tareas cumplidas, ni cambio de etapa.'
        || E'\n\nRegistre la última conversación o llame al gerente para reactivarla.';
      if r.responsable_id is not null and public.encolar_aviso_unico(r.responsable_id, 'oportunidad_quieta',
           'quieta:' || r.id || ':' || to_char(r.ultimo, 'YYYYMMDDHH24MISS'),
           'Oportunidad quieta ' || r.dias || ' días · ' || r.entidad, v_texto) then
        v_n := v_n + 1;
      end if;
      for v_dir in select id from public.perfiles where activo and rol in ('director', 'admin') and id is distinct from r.responsable_id loop
        if public.encolar_aviso_unico(v_dir.id, 'oportunidad_quieta',
             'quieta:' || r.id || ':' || to_char(r.ultimo, 'YYYYMMDDHH24MISS'),
             'Oportunidad quieta ' || r.dias || ' días · ' || r.entidad,
             v_texto || E'\nResponsable: ' || coalesce((select coalesce(nullif(nombre, ''), correo) from public.perfiles where id = r.responsable_id), 'sin asignar') || '.') then
          v_n := v_n + 1;
        end if;
      end loop;
    end loop;
  end if;

  -- c. Propuestas enviadas al cliente sin respuesta.
  if c.aviso_sin_respuesta then
    for r in
      select p.id, p.numero, p.enviada_cliente_en, o.id as op_id, o.responsable_id, e.nombre as entidad,
             (v_hoy - (p.enviada_cliente_en at time zone 'America/Bogota')::date) as dias,
             (select ct.nombre from public.contactos ct where ct.entidad_id = e.id and ct.es_gerente limit 1) as gerente
      from public.propuestas p
      join public.oportunidades o on o.id = p.oportunidad_id
      join public.entidades e on e.id = o.entidad_id
      where p.estado = 'aprobada' and p.estado_cliente = 'enviada'
        and o.etapa not in ('ganada', 'perdida')
        and p.enviada_cliente_en < now() - make_interval(days => c.dias_sin_respuesta)
    loop
      if public.encolar_aviso_unico(coalesce(r.responsable_id, (select id from public.perfiles where activo and rol = 'admin' order by creado_en limit 1)),
           'propuesta_sin_respuesta', 'sin_respuesta:' || r.id || ':' || to_char(r.enviada_cliente_en, 'YYYYMMDDHH24MISS'),
           'Propuesta sin respuesta ' || r.dias || ' días · ' || r.numero || ' · ' || r.entidad,
           'La propuesta ' || r.numero || ' se envió a ' || r.entidad || ' hace ' || r.dias
             || ' días y el cliente aún no responde.'
             || case when r.gerente is not null then E'\nGerente: ' || r.gerente || '.' else '' end
             || E'\n\nLlame para resolver dudas y, cuando responda, márquela como aceptada o no aceptada en el CRM.') then
        v_n := v_n + 1;
      end if;
    end loop;
  end if;

  -- d. Resumen del día por persona (solo si tiene algo pendiente).
  if c.aviso_resumen then
    for r in select id from public.perfiles where activo and correo like '%@%' loop
      select string_agg(l, E'\n' order by orden, vence, l) into v_lineas from (
        select 1 as orden, t.vence,
               '• VENCIDA (' || to_char(t.vence, 'DD/MM') || ') ' || t.titulo
                 || coalesce(' — ' || e.nombre, '') as l
        from public.tareas t left join public.entidades e on e.id = t.entidad_id
        where t.responsable_id = r.id and not t.hecha and t.vence < v_hoy
        union all
        select 2, t.vence, '• Hoy: ' || t.titulo || coalesce(' — ' || e.nombre, '')
        from public.tareas t left join public.entidades e on e.id = t.entidad_id
        where t.responsable_id = r.id and not t.hecha and t.vence = v_hoy
        union all
        select 3, null::date, '• Sin próximo paso: ' || e.nombre || ' — ' || o.titulo
        from public.oportunidades o join public.entidades e on e.id = o.entidad_id
        where o.responsable_id = r.id and o.etapa not in ('ganada', 'perdida')
          and not exists (select 1 from public.tareas t where t.oportunidad_id = o.id and not t.hecha)
        limit 60
      ) x;
      if v_lineas is not null then
        if public.encolar_aviso_unico(r.id, 'resumen_diario', 'resumen:' || v_hoy,
             'Su día en el CRM PAIH · ' || to_char(v_hoy, 'DD/MM/YYYY'),
             'Buenos días. Esto es lo que tiene para hoy:' || E'\n\n' || v_lineas) then
          v_n := v_n + 1;
        end if;
      end if;
    end loop;
  end if;
  return v_n;
end $$;

revoke execute on function public.revision_diaria() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Datos obligatorios para pasar a Propuesta, Negociación o Ganada.
-- ---------------------------------------------------------------------------
create or replace function public.faltantes_para_proponer(p_entidad uuid)
returns text[] language sql stable security definer set search_path = public as $$
  select array_remove(array[
    case when c.exigir_gerente_correo and not exists (
      select 1 from public.contactos ct where ct.entidad_id = p_entidad and ct.es_gerente and ct.correo like '%_@_%')
      then 'el gerente con su correo' end,
    case when c.exigir_camas and (select camas from public.entidades where id = p_entidad) is null
      then 'el número de camas de la entidad' end
  ], null)
  from public.configuracion c where c.id = 1
$$;

revoke execute on function public.faltantes_para_proponer(uuid) from public, anon;
grant execute on function public.faltantes_para_proponer(uuid) to authenticated;

create or replace function public.validar_datos_para_proponer()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_faltan text[];
begin
  if new.etapa in ('propuesta', 'negociacion', 'ganada') and old.etapa in ('prospecto', 'contacto', 'demo') then
    v_faltan := public.faltantes_para_proponer(new.entidad_id);
    if cardinality(v_faltan) > 0 then
      raise exception 'Para pasar a %, registre primero %.', public.etiqueta_etapa(new.etapa), array_to_string(v_faltan, ' y ')
        using errcode = 'check_violation', hint = 'Complete los datos en la ficha de la entidad.';
    end if;
  end if;
  return new;
end $$;

revoke execute on function public.validar_datos_para_proponer() from public, anon, authenticated;

drop trigger if exists oportunidad_datos_para_proponer on public.oportunidades;
create trigger oportunidad_datos_para_proponer
  before update of etapa on public.oportunidades
  for each row execute function public.validar_datos_para_proponer();
