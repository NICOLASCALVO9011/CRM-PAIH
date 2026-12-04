-- Postventa: lo que pasa después de ganar.
--  1. Al ganar una oportunidad se crean las tareas de implementación (bienvenida, accesos de solo lectura,
--     primera versión de los tableros, capacitación, satisfacción y ofrecer módulos opcionales).
--     El director las cambia en Configuración (configuracion.tareas_implementacion).
--  2. Cada cliente tiene fecha de inicio del servicio y de renovación anual (un año después).
--  3. La revisión diaria, unos días antes de la renovación (60 por defecto), abre sola una oportunidad
--     de renovación con su tarea y avisa al responsable por correo.
--  4. ofrecer_ampliacion(): abre una oportunidad para ofrecer a un cliente los módulos en «Opción de compra».
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de las migraciones anteriores.

-- ---------------------------------------------------------------------------
-- Columnas
-- ---------------------------------------------------------------------------
alter table public.oportunidades
  add column if not exists tipo text not null default 'nueva' check (tipo in ('nueva', 'renovacion', 'ampliacion')),
  add column if not exists inicio_servicio date,
  add column if not exists origen_id uuid references public.oportunidades (id) on delete set null;
alter table public.oportunidades
  add column if not exists renovacion date generated always as ((inicio_servicio + interval '1 year')::date) stored;

alter table public.configuracion
  add column if not exists dias_aviso_renovacion integer not null default 60 check (dias_aviso_renovacion between 15 and 180),
  add column if not exists tareas_implementacion jsonb not null default '[
    {"dias": 0, "titulo": "Llamada de bienvenida y reunión de arranque con el gerente", "tipo": "llamada"},
    {"dias": 3, "titulo": "Pedir los accesos de solo lectura a la información y los usuarios de Power BI", "tipo": "correo"},
    {"dias": 15, "titulo": "Revisar con el cliente la primera versión de los tableros", "tipo": "reunion"},
    {"dias": 30, "titulo": "Capacitar a los usuarios en los tableros", "tipo": "reunion"},
    {"dias": 45, "titulo": "Encuesta de satisfacción y pedir permiso para un caso de éxito", "tipo": "llamada"},
    {"dias": 60, "titulo": "Ofrecer los módulos en «Opción de compra»", "tipo": "visita"}
  ]'::jsonb;

create or replace function public.tareas_implementacion_validas(p jsonb)
returns boolean language sql immutable as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 20
    and not exists (
      select 1 from jsonb_array_elements(p) x
      where jsonb_typeof(x -> 'dias') <> 'number' or (x ->> 'dias')::numeric not between 0 and 365
         or jsonb_typeof(x -> 'titulo') <> 'string' or length(trim(x ->> 'titulo')) not between 1 and 300
         or coalesce(x ->> 'tipo', '') not in ('llamada', 'visita', 'correo', 'whatsapp', 'reunion', 'demo', 'propuesta', 'otro'))
$$;
alter table public.configuracion drop constraint if exists configuracion_tareas_implementacion;
alter table public.configuracion add constraint configuracion_tareas_implementacion
  check (public.tareas_implementacion_validas(tareas_implementacion));

alter table public.avisos drop constraint if exists avisos_tipo_check;
alter table public.avisos add constraint avisos_tipo_check check (tipo in (
  'solicitud_contacto', 'prueba', 'resumen_diario', 'propuesta_por_aprobar', 'propuesta_revisada',
  'oportunidad_quieta', 'propuesta_sin_respuesta', 'propuesta_por_vencer', 'renovacion'));

-- Clientes que ya estaban ganados: el servicio empezó el día en que se ganaron.
update public.oportunidades set inicio_servicio = (etapa_desde at time zone 'America/Bogota')::date
 where etapa = 'ganada' and inicio_servicio is null;

-- ---------------------------------------------------------------------------
-- 1 y 2. Al ganar: fecha de inicio y tareas de implementación (una sola vez por oportunidad)
-- ---------------------------------------------------------------------------
create or replace function public.preparar_ganada()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.etapa = 'ganada' and new.inicio_servicio is null then
    new.inicio_servicio := (now() at time zone 'America/Bogota')::date;
  end if;
  return new;
end $$;
drop trigger if exists oportunidad_preparar_ganada on public.oportunidades;
create trigger oportunidad_preparar_ganada before insert or update of etapa on public.oportunidades
  for each row execute function public.preparar_ganada();

create or replace function public.iniciar_postventa()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_n integer := 0;
  x jsonb;
begin
  if new.etapa <> 'ganada' or (tg_op = 'UPDATE' and old.etapa = 'ganada') then return null; end if;
  -- Clientes antiguos cargados ya ganados (inicio en el pasado lejano) no generan implementación.
  if new.inicio_servicio < v_hoy - 30 then return null; end if;
  if exists (select 1 from public.eventos where oportunidad_id = new.id and tipo = 'tarea' and detalle like 'Postventa:%') then
    return null;
  end if;
  for x in select * from jsonb_array_elements((select tareas_implementacion from public.configuracion where id = 1)) loop
    insert into public.tareas (oportunidad_id, entidad_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
    values (new.id, new.entidad_id, trim(x ->> 'titulo'), coalesce(x ->> 'tipo', 'llamada'),
            new.inicio_servicio + (x ->> 'dias')::int, new.responsable_id, new.responsable_id, true);
    v_n := v_n + 1;
  end loop;
  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (new.id, 'tarea', 'Postventa: ' || v_n || ' tareas de implementación agendadas. Renovación anual el '
          || to_char(new.renovacion, 'DD/MM/YYYY') || '.');
  return null;
end $$;
drop trigger if exists oportunidad_postventa on public.oportunidades;
create trigger oportunidad_postventa after insert or update of etapa on public.oportunidades
  for each row execute function public.iniciar_postventa();

-- ---------------------------------------------------------------------------
-- 3. Renovaciones: oportunidad automática unos días antes, con tarea y aviso. Una vez por año de servicio.
-- ---------------------------------------------------------------------------
create or replace function public.revisar_renovaciones()
returns integer language plpgsql security definer set search_path = public as $$
declare
  c public.configuracion;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_n integer := 0;
  v_nueva uuid;
  r record;
begin
  select * into c from public.configuracion where id = 1;
  for r in
    select o.id, o.entidad_id, o.titulo, o.valor_mensual, o.responsable_id, o.renovacion, e.nombre as entidad
    from public.oportunidades o join public.entidades e on e.id = o.entidad_id
    where o.etapa = 'ganada' and o.renovacion between v_hoy and v_hoy + c.dias_aviso_renovacion
      and not exists (select 1 from public.oportunidades n where n.origen_id = o.id and n.tipo = 'renovacion'
                      and n.creado_en > (o.renovacion - c.dias_aviso_renovacion - 5)::timestamp)
  loop
    insert into public.oportunidades (entidad_id, titulo, etapa, valor_mensual, responsable_id, tipo, origen_id, cierre_estimado)
    values (r.entidad_id, 'Renovación ' || to_char(r.renovacion, 'YYYY') || ' · ' || r.titulo, 'contacto',
            r.valor_mensual, r.responsable_id, 'renovacion', r.id, r.renovacion)
    returning id into v_nueva;
    insert into public.tareas (oportunidad_id, entidad_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
    values (v_nueva, r.entidad_id, 'Llamar al gerente para la renovación anual (vence el ' || to_char(r.renovacion, 'DD/MM/YYYY') || ')',
            'llamada', v_hoy, r.responsable_id, r.responsable_id, true);
    insert into public.eventos (oportunidad_id, tipo, detalle)
    values (r.id, 'tarea', 'Postventa: se abrió la oportunidad de renovación (vence el ' || to_char(r.renovacion, 'DD/MM/YYYY') || ').');
    if r.responsable_id is not null then
      perform public.encolar_aviso_unico(r.responsable_id, 'renovacion', 'renovacion:' || r.id || ':' || r.renovacion,
        'Renovación por vencer · ' || r.entidad,
        'El servicio de ' || r.entidad || ' se renueva el ' || to_char(r.renovacion, 'DD/MM/YYYY')
        || E'. Ya está la oportunidad de renovación en el embudo con una llamada para hoy.\n\nAproveche para revisar cómo les ha ido con los tableros y ofrecer los módulos opcionales.');
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function public.revisar_renovaciones() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Ofrecer módulos opcionales a un cliente
-- ---------------------------------------------------------------------------
create or replace function public.ofrecer_ampliacion(p_oportunidad uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  o public.oportunidades;
  v_nueva uuid;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if not public.es_miembro() then raise exception 'No autorizado.' using errcode = '42501'; end if;
  select * into o from public.oportunidades where id = p_oportunidad;
  if o.id is null then raise exception 'La oportunidad no existe.' using errcode = 'P0002'; end if;
  if o.etapa <> 'ganada' then raise exception 'Solo se ofrecen módulos a un cliente (oportunidad ganada).' using errcode = '23514'; end if;
  if exists (select 1 from public.oportunidades n where n.origen_id = o.id and n.tipo = 'ampliacion' and n.etapa not in ('ganada', 'perdida')) then
    raise exception 'Ya hay una oportunidad abierta para ofrecer módulos a este cliente.' using errcode = '23505';
  end if;
  insert into public.oportunidades (entidad_id, titulo, etapa, valor_mensual, responsable_id, tipo, origen_id)
  values (o.entidad_id, 'Módulos opcionales · ' || o.titulo, 'contacto', 0, coalesce(o.responsable_id, auth.uid()), 'ampliacion', o.id)
  returning id into v_nueva;
  insert into public.tareas (oportunidad_id, entidad_id, titulo, tipo, vence, responsable_id, automatica)
  values (v_nueva, o.entidad_id, 'Presentar al gerente los módulos en «Opción de compra»', 'visita', v_hoy + 3,
          coalesce(o.responsable_id, auth.uid()), true);
  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (o.id, 'tarea', 'Postventa: se abrió una oportunidad para ofrecer módulos opcionales.');
  return v_nueva;
end $$;
revoke execute on function public.ofrecer_ampliacion(uuid) from public, anon;
grant execute on function public.ofrecer_ampliacion(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- La revisión diaria (pg_cron, 7 a. m.) ahora también revisa las renovaciones.
-- ---------------------------------------------------------------------------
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
  v_n := v_n + public.revisar_renovaciones();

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
