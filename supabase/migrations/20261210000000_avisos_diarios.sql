-- Avisos de seguimiento por correo, sobre la cola de 20261208000000_avisos.sql.
-- Ejecutar después de 20261209000000_actividades.sql.
--
--  1. Propuesta por aprobar: al enviarse a aprobación (o una versión nueva) se avisa a los directores y
--     administradores activos, menos a quien la envió.
--  2. Propuesta aprobada o rechazada: se avisa a quien la envió, con el comentario del director.
--  3. Revisión diaria (lunes a viernes, 7 a. m. hora de Colombia), en el servidor, sin que nadie abra el CRM:
--     a. crea las tareas de «Retomar contacto» por inactividad (lo que antes solo pasaba al abrir Inicio);
--     b. oportunidad quieta: sin movimiento en N días (Configuración), aviso al responsable y a la dirección;
--     c. propuesta sin respuesta: enviada al cliente hace N días y sigue «enviada», aviso al responsable;
--     d. resumen del día a cada persona: tareas vencidas y de hoy, y oportunidades sin próximo paso.
--  Cada aviso de seguimiento sale una sola vez por situación (columna «clave» de la cola).

-- ---------------------------------------------------------------------------
-- Configuración: qué avisos se envían y con cuántos días
-- ---------------------------------------------------------------------------
alter table public.configuracion
  add column if not exists aviso_resumen boolean not null default true,
  add column if not exists aviso_aprobacion boolean not null default true,
  add column if not exists aviso_quieta boolean not null default true,
  add column if not exists aviso_sin_respuesta boolean not null default true,
  add column if not exists dias_sin_respuesta integer not null default 5 check (dias_sin_respuesta between 1 and 60);

-- ---------------------------------------------------------------------------
-- Cola: tipos nuevos y clave para no repetir un aviso
-- ---------------------------------------------------------------------------
alter table public.avisos drop constraint if exists avisos_tipo_check;
alter table public.avisos add constraint avisos_tipo_check check (tipo in (
  'solicitud_contacto', 'prueba', 'resumen_diario', 'propuesta_por_aprobar', 'propuesta_revisada',
  'oportunidad_quieta', 'propuesta_sin_respuesta'));
alter table public.avisos add column if not exists clave text check (clave is null or length(clave) <= 200);
create unique index if not exists avisos_clave_unica on public.avisos (perfil_id, clave) where clave is not null;

-- Encola un aviso una sola vez por persona y clave. Devuelve true si lo encoló.
create or replace function public.encolar_aviso_unico(p_perfil uuid, p_tipo text, p_clave text, p_asunto text, p_texto text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_url text;
  v_n integer;
begin
  if not coalesce((select avisos_activos from public.configuracion where id = 1), true) then return false; end if;
  select url_crm into v_url from public.configuracion where id = 1;
  insert into public.avisos (tipo, perfil_id, correo, asunto, texto, clave)
  select p_tipo, p.id, p.correo, left(p_asunto, 200),
         left(p_texto || case when coalesce(v_url, '') <> '' then E'\n\nAbrir el CRM: ' || v_url else '' end
              || E'\n\n— Aviso automático del CRM PAIH', 6000),
         p_clave
  from public.perfiles p
  where p.id = p_perfil and p.activo and p.correo like '%@%'
  on conflict (perfil_id, clave) where clave is not null do nothing;
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;

-- ---------------------------------------------------------------------------
-- 1 y 2. Avisos de aprobación de propuestas
-- ---------------------------------------------------------------------------
create or replace function public.avisar_propuesta()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_entidad text;
  v_quien text;
  v_rev text;
  v_dir record;
begin
  if not coalesce((select aviso_aprobacion from public.configuracion where id = 1), true) then return null; end if;
  select e.nombre into v_entidad
  from public.oportunidades o join public.entidades e on e.id = o.entidad_id
  where o.id = new.oportunidad_id;

  if new.estado = 'pendiente' and (tg_op = 'INSERT' or old.estado is distinct from 'pendiente' or old.version <> new.version) then
    select coalesce(nullif(nombre, ''), correo) into v_quien from public.perfiles where id = new.enviada_por;
    for v_dir in
      select id from public.perfiles
      where activo and rol in ('director', 'admin') and id is distinct from new.enviada_por
    loop
      perform public.encolar_aviso_unico(v_dir.id, 'propuesta_por_aprobar',
        'aprobar:' || new.id || ':' || new.version,
        'Propuesta por aprobar: ' || new.numero || case when new.version > 1 then ' v' || new.version else '' end
          || ' · ' || coalesce(v_entidad, ''),
        coalesce(v_quien, 'Un comercial') || ' envió a aprobación la propuesta ' || new.numero
          || case when new.version > 1 then ' (versión ' || new.version || ')' else '' end
          || ' para ' || coalesce(v_entidad, 'una entidad') || '.'
          || E'\nPaquete: ' || coalesce(nullif(new.paquete, ''), '—')
          || E'\nValor mensual: $ ' || to_char(new.valor_mensual, 'FM999G999G999G999')
          || E'\n\nRevísela en el CRM, en Inicio › Por aprobar.');
    end loop;
  elsif tg_op = 'UPDATE' and old.estado = 'pendiente' and new.estado in ('aprobada', 'rechazada') and new.enviada_por is not null
        and new.enviada_por is distinct from new.revisada_por then
    select coalesce(nullif(nombre, ''), correo) into v_rev from public.perfiles where id = new.revisada_por;
    perform public.encolar_aviso_unico(new.enviada_por, 'propuesta_revisada',
      'revisada:' || new.id || ':' || new.version,
      'Propuesta ' || new.numero || case when new.estado = 'aprobada' then ' aprobada' else ' rechazada' end
        || ' · ' || coalesce(v_entidad, ''),
      coalesce(v_rev, 'La dirección comercial')
        || case when new.estado = 'aprobada'
                then ' aprobó la propuesta ' || new.numero || ' para ' || coalesce(v_entidad, 'la entidad')
                     || E'. Ya puede descargarla en Word y enviarla al gerente.'
                else ' rechazó la propuesta ' || new.numero || ' para ' || coalesce(v_entidad, 'la entidad')
                     || E'. Ajústela en el cotizador y envíe una versión nueva.' end
        || case when coalesce(new.comentario, '') <> '' then E'\n\nComentario: ' || new.comentario else '' end);
  end if;
  return null;
end $$;

drop trigger if exists propuesta_avisos on public.propuestas;
create trigger propuesta_avisos
  after insert or update of estado, version on public.propuestas
  for each row execute function public.avisar_propuesta();

-- ---------------------------------------------------------------------------
-- 3a. Tareas por inactividad, sin depender de que alguien abra Inicio
-- ---------------------------------------------------------------------------
create or replace function public.crear_tareas_inactividad()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_dias integer;
  v_n integer;
begin
  select dias_sin_actividad into v_dias from public.configuracion where id = 1;
  with sin_actividad as (
    select o.id, o.responsable_id
    from public.oportunidades o
    where o.etapa not in ('ganada', 'perdida')
      and greatest(o.actualizado_en,
                   coalesce((select max(e.creado_en) from public.eventos e where e.oportunidad_id = o.id), o.creado_en),
                   coalesce((select max(t.hecha_en) from public.tareas t where t.oportunidad_id = o.id), o.creado_en))
          < now() - make_interval(days => v_dias)
      and not exists (select 1 from public.tareas t where t.oportunidad_id = o.id and not t.hecha)
  )
  insert into public.tareas (oportunidad_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
  select id, 'Retomar contacto: ' || v_dias || ' días sin actividad', 'llamada',
         (now() at time zone 'America/Bogota')::date, responsable_id, null, true
  from sin_actividad;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- La versión que llama la app sigue existiendo y usa la misma regla.
create or replace function public.revisar_inactividad()
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.es_miembro() then return 0; end if;
  return public.crear_tareas_inactividad();
end $$;

-- ---------------------------------------------------------------------------
-- 3. Revisión diaria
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

-- ---------------------------------------------------------------------------
-- Permisos: nada de esto se llama desde la app ni por la API.
-- ---------------------------------------------------------------------------
revoke execute on function public.encolar_aviso_unico(uuid, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.avisar_propuesta() from public, anon, authenticated;
revoke execute on function public.crear_tareas_inactividad() from public, anon, authenticated;
revoke execute on function public.revision_diaria() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Programación: lunes a viernes a las 7:00 a. m. de Colombia (12:00 UTC; Colombia no cambia de hora).
-- ---------------------------------------------------------------------------
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'paih-revision-diaria';
    perform cron.schedule('paih-revision-diaria', '0 12 * * 1-5', 'select public.revision_diaria()');
  end if;
end $$;
