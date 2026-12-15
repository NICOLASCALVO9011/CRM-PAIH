-- Resúmenes automáticos por correo (y por WhatsApp a quien lo tenga activado en Mi perfil).
-- Ejecutar después de 20270301000000_revision_seguridad.sql.
--
--  1. Resumen diario a cada persona del equipo, a la hora y los días que elija el gerente comercial
--     (por defecto 7 a. m., lunes a viernes, hora de Colombia): sus tareas vencidas y de hoy, sus visitas de
--     hoy, sus oportunidades en riesgo (semáforo rojo), las que no tienen próximo paso, sus propuestas por
--     vencer y su meta del mes. Cada persona recibe solo lo que tiene a cargo.
--  2. Informe semanal a la gerencia (por defecto el lunes a las 7 a. m.): lo ganado y lo perdido en los
--     últimos 7 días, oportunidades nuevas, actividades por comercial, el pronóstico del mes y lo que está en
--     riesgo. Solo lo reciben personas activas con el permiso «Funciones de gerencia»; si el gerente elige
--     destinatarios, solo esos (y siempre que sigan teniendo el permiso). Nunca lleva comisiones.
--  3. Se configura en Configuración › Resúmenes automáticos. Los cambios quedan en Seguridad › Auditoría
--     (la tabla configuracion ya tiene el disparador «auditar») y en la Bitácora.
--
-- Cómo se programa (portable): una sola tarea cada 15 minutos llama procesar_automatizaciones(), que mira la
-- configuración y envía lo que toque. En otro servidor basta con llamar «select public.procesar_automatizaciones()»
-- cada 15 minutos desde cualquier programador (cron del sistema, Agente de SQL Server, etc.). Los correos salen
-- por la cola «avisos» de siempre (20261208000000_avisos.sql), que ya maneja reintentos y WhatsApp.
--
-- Reemplaza el resumen corto que enviaba revision_diaria() a las 7 a. m.: revision_diaria() sigue creando las
-- tareas automáticas y los demás avisos, pero ya no manda el resumen.

-- ---------------------------------------------------------------------------
-- 1. Configuración
-- ---------------------------------------------------------------------------
alter table public.configuracion
  add column if not exists resumen_hora smallint not null default 7,
  add column if not exists resumen_dias smallint[] not null default '{1,2,3,4,5}',
  add column if not exists resumen_roles text[] not null default '{comercial,director,admin}',
  add column if not exists resumen_vacio boolean not null default false,
  add column if not exists informe_semanal boolean not null default true,
  add column if not exists informe_dia smallint not null default 1,
  add column if not exists informe_hora smallint not null default 7,
  add column if not exists informe_destinatarios uuid[] not null default '{}';
alter table public.configuracion drop constraint if exists configuracion_resumenes;
alter table public.configuracion add constraint configuracion_resumenes check (
  resumen_hora between 0 and 23 and informe_hora between 0 and 23 and informe_dia between 1 and 7
  and cardinality(resumen_dias) between 1 and 7 and resumen_dias <@ '{1,2,3,4,5,6,7}'::smallint[]
  and cardinality(resumen_roles) between 1 and 3 and resumen_roles <@ '{comercial,director,admin}'::text[]
  and cardinality(informe_destinatarios) <= 50
);

-- Tipo de aviso nuevo «informe_semanal». Se suma a los que ya existan (sin reescribir la lista a mano).
do $$
declare
  v_def text;
  v_tipos text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = 'avisos_tipo_check' and conrelid = 'public.avisos'::regclass;
  -- La regla puede estar escrita como lista ('a', 'b') o como arreglo '{a,b}': se toman las palabras en minúscula.
  select coalesce(array_agg(distinct m[1]), '{}') into v_tipos
  from regexp_matches(coalesce(v_def, ''), '([a-z_]+)', 'g') m where m[1] not in ('tipo', 'text');
  if not 'informe_semanal' = any (v_tipos) then v_tipos := array_append(v_tipos, 'informe_semanal'); end if;
  if not 'resumen_diario' = any (v_tipos) then v_tipos := array_append(v_tipos, 'resumen_diario'); end if;
  alter table public.avisos drop constraint if exists avisos_tipo_check;
  execute format('alter table public.avisos add constraint avisos_tipo_check check (tipo = any (%L::text[]))', v_tipos::text);
end $$;

-- Registro de envíos: uno por tipo y día. Evita enviar dos veces y muestra en Configuración cuándo salió.
create table if not exists public.automatizaciones_envios (
  tipo text not null check (tipo in ('resumen_diario', 'informe_semanal')),
  fecha date not null,
  enviados integer not null default 0,
  creado_en timestamptz not null default now(),
  primary key (tipo, fecha)
);
alter table public.automatizaciones_envios enable row level security;
drop policy if exists automatizaciones_leer on public.automatizaciones_envios;
create policy automatizaciones_leer on public.automatizaciones_envios for select to authenticated
  using ((select public.puede_aprobar()));
revoke insert, update, delete on public.automatizaciones_envios from authenticated, anon;
revoke all on public.automatizaciones_envios from anon;

-- ---------------------------------------------------------------------------
-- 2. Ayudas
-- ---------------------------------------------------------------------------
-- ¿Esta persona (no necesariamente quien llama) tiene el permiso? Igual que tiene_permiso().
create or replace function public.perfil_tiene_permiso(p_perfil uuid, p_permiso text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when pf.rol = 'admin' then true
                else coalesce((select pr.permitido from public.permisos_rol pr where pr.rol = pf.rol and pr.permiso = p_permiso), false) end
    from public.perfiles pf
    where pf.id = p_perfil and pf.activo
  ), false)
$$;

create or replace function public.texto_pesos(p numeric)
returns text language sql immutable set search_path = public as $$
  select '$ ' || replace(to_char(round(coalesce(p, 0)), 'FM999,999,999,999,990'), ',', '.')
$$;

-- ---------------------------------------------------------------------------
-- 3. Texto del resumen diario de una persona. Null si no tiene nada que atender.
--    Todo se filtra por responsable_id = la persona: nadie ve lo de otro.
-- ---------------------------------------------------------------------------
create or replace function public.texto_resumen_diario(p_perfil uuid, p_fecha date)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_mes date := date_trunc('month', p_fecha)::date;
  v_sec text[] := '{}';
  v_l text;
  v_n integer;
  v_meta record;
begin
  -- Visitas de hoy (con municipio, gerente y teléfono).
  select count(*), string_agg(l, E'\n' order by ord) into v_n, v_l from (
    select row_number() over (order by e.ciudad, e.nombre) as ord,
           '• ' || e.nombre || case when coalesce(e.ciudad, '') <> '' then ' (' || e.ciudad || ')' else '' end
             || coalesce(' — ' || g.nombre || coalesce(', ' || nullif(g.telefono, ''), ''), '') as l
    from public.tareas t
    join public.entidades e on e.id = t.entidad_id
    left join lateral (select c.nombre, c.telefono from public.contactos c where c.entidad_id = e.id
                       order by c.es_gerente desc, c.nombre limit 1) g on true
    where t.responsable_id = p_perfil and not t.hecha and t.tipo = 'visita' and t.vence = p_fecha
  ) x where ord <= 15;
  if v_n > 0 then v_sec := v_sec || ('VISITAS DE HOY (' || v_n || E')\n' || v_l); end if;

  -- Tareas vencidas.
  select count(*) into v_n from public.tareas t
  where t.responsable_id = p_perfil and not t.hecha and t.vence < p_fecha;
  if v_n > 0 then
    select string_agg(l, E'\n' order by vence, l) into v_l from (
      select t.vence, '• (' || to_char(t.vence, 'DD/MM') || ') ' || t.titulo || coalesce(' — ' || e.nombre, '') as l
      from public.tareas t left join public.entidades e on e.id = t.entidad_id
      where t.responsable_id = p_perfil and not t.hecha and t.vence < p_fecha
      order by t.vence limit 15
    ) x;
    v_sec := v_sec || ('TAREAS VENCIDAS (' || v_n || E')\n' || v_l
      || case when v_n > 15 then E'\n• … y ' || (v_n - 15) || ' más en el CRM' else '' end);
  end if;

  -- Tareas de hoy (sin las visitas, que van arriba).
  select count(*) into v_n from public.tareas t
  where t.responsable_id = p_perfil and not t.hecha and t.vence = p_fecha and t.tipo <> 'visita';
  if v_n > 0 then
    select string_agg(l, E'\n' order by l) into v_l from (
      select '• ' || t.titulo || coalesce(' — ' || e.nombre, '') as l
      from public.tareas t left join public.entidades e on e.id = t.entidad_id
      where t.responsable_id = p_perfil and not t.hecha and t.vence = p_fecha and t.tipo <> 'visita'
      order by t.creado_en limit 15
    ) x;
    v_sec := v_sec || ('TAREAS DE HOY (' || v_n || E')\n' || v_l
      || case when v_n > 15 then E'\n• … y ' || (v_n - 15) || ' más en el CRM' else '' end);
  end if;

  -- Oportunidades en riesgo: semáforo rojo, con sus dos razones principales.
  select count(*), string_agg(l, E'\n' order by puntaje, l) into v_n, v_l from (
    select s.puntaje, row_number() over (order by s.puntaje, s.valor_mensual desc) as ord,
           '• ' || e.nombre || ' — ' || s.titulo || ' (' || public.etiqueta_etapa(s.etapa) || ', '
             || s.puntaje || '/100): ' || array_to_string(s.razones[1:2], '; ') as l
    from public.salud_oportunidades s join public.entidades e on e.id = s.entidad_id
    where s.responsable_id = p_perfil and s.nivel = 'rojo'
  ) x where ord <= 10;
  if v_n > 0 then v_sec := v_sec || ('OPORTUNIDADES EN RIESGO (' || v_n || E')\n' || v_l); end if;

  -- Sin próximo paso que no estén ya en riesgo.
  select count(*), string_agg(l, E'\n' order by l) into v_n, v_l from (
    select row_number() over (order by e.nombre) as ord, '• ' || e.nombre || ' — ' || o.titulo as l
    from public.oportunidades o join public.entidades e on e.id = o.entidad_id
    where o.responsable_id = p_perfil and o.etapa not in ('ganada', 'perdida')
      and not exists (select 1 from public.tareas t where t.oportunidad_id = o.id and not t.hecha)
      and not exists (select 1 from public.salud_oportunidades s where s.oportunidad_id = o.id and s.nivel = 'rojo')
  ) x where ord <= 10;
  if v_n > 0 then v_sec := v_sec || ('SIN PRÓXIMO PASO (' || v_n || E')\n' || v_l); end if;

  -- Propuestas enviadas que vencen en los próximos 7 días.
  select count(*), string_agg(l, E'\n' order by vigente_hasta) into v_n, v_l from (
    select p.vigente_hasta, '• ' || p.numero || ' — ' || e.nombre || ': vence el ' || to_char(p.vigente_hasta, 'DD/MM') as l
    from public.propuestas p
    join public.oportunidades o on o.id = p.oportunidad_id
    join public.entidades e on e.id = o.entidad_id
    where p.estado = 'aprobada' and p.estado_cliente = 'enviada' and p.vigente_hasta between p_fecha and p_fecha + 7
      and o.etapa not in ('ganada', 'perdida') and o.responsable_id = p_perfil
    order by p.vigente_hasta limit 10
  ) x;
  if v_n > 0 then v_sec := v_sec || ('PROPUESTAS POR VENCER (' || v_n || E')\n' || v_l); end if;

  -- Si no hay nada que atender, no hay resumen (la meta sola no amerita correo).
  if cardinality(v_sec) = 0 then return null; end if;

  -- Meta del mes (solo la suya).
  select coalesce(sum(f.meta_valor), 0) as meta, coalesce(sum(f.ganado), 0) as ganado, coalesce(sum(f.comprometido), 0) as comprometido
  into v_meta from public.pronostico_mensual f where f.responsable_id = p_perfil and f.mes = v_mes;
  if v_meta.meta > 0 then
    v_sec := v_sec || ('SU META DEL MES' || E'\n• Meta: ' || public.texto_pesos(v_meta.meta) || ' mensuales · ganado: '
      || public.texto_pesos(v_meta.ganado) || ' (' || round(100.0 * v_meta.ganado / v_meta.meta) || ' %) · comprometido: '
      || public.texto_pesos(v_meta.comprometido));
  end if;

  return array_to_string(v_sec, E'\n\n');
end $$;

-- ---------------------------------------------------------------------------
-- 4. Texto del informe semanal (para la gerencia). Periodo: los 7 días anteriores a p_fecha.
-- ---------------------------------------------------------------------------
create or replace function public.texto_informe_semanal(p_fecha date)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_desde date := p_fecha - 7;
  v_hasta date := p_fecha - 1;
  v_ini timestamptz := (v_desde::timestamp at time zone 'America/Bogota');
  v_fin timestamptz := (p_fecha::timestamp at time zone 'America/Bogota');
  v_mes date := date_trunc('month', p_fecha)::date;
  v_sec text[] := '{}';
  v_l text;
  v_n integer;
  v_v numeric;
  f record;
begin
  v_sec := v_sec || ('Semana del ' || to_char(v_desde, 'DD/MM/YYYY') || ' al ' || to_char(v_hasta, 'DD/MM/YYYY') || '.');

  -- Ganadas.
  select count(*), coalesce(sum(o.valor_mensual), 0) into v_n, v_v from public.oportunidades o
  where o.etapa = 'ganada' and o.etapa_desde >= v_ini and o.etapa_desde < v_fin;
  select string_agg(l, E'\n' order by valor desc) into v_l from (
    select o.valor_mensual as valor, '• ' || e.nombre || ' — ' || o.titulo || ': ' || public.texto_pesos(o.valor_mensual)
             || ' mensuales' || coalesce(' (' || coalesce(nullif(p.nombre, ''), p.correo) || ')', '') as l
    from public.oportunidades o join public.entidades e on e.id = o.entidad_id
    left join public.perfiles p on p.id = o.responsable_id
    where o.etapa = 'ganada' and o.etapa_desde >= v_ini and o.etapa_desde < v_fin
    order by o.valor_mensual desc limit 20
  ) x;
  v_sec := v_sec || ('GANADAS: ' || v_n || ' · ' || public.texto_pesos(v_v) || ' mensuales'
    || coalesce(E'\n' || v_l, E'\n• Ninguna esta semana.'));

  -- Perdidas, con el motivo y el competidor.
  select count(*), coalesce(sum(o.valor_mensual), 0) into v_n, v_v from public.oportunidades o
  where o.etapa = 'perdida' and o.etapa_desde >= v_ini and o.etapa_desde < v_fin;
  select string_agg(l, E'\n' order by valor desc) into v_l from (
    select o.valor_mensual as valor, '• ' || e.nombre || ' — ' || o.titulo || ': '
             || case o.motivo_perdida
                  when 'precio' then 'precio' when 'otro_proveedor' then 'eligió otro proveedor'
                  when 'presupuesto' then 'sin presupuesto' when 'sin_respuesta' then 'sin respuesta'
                  when 'no_prioridad' then 'no era prioridad' else 'otro motivo' end
             || case when coalesce(o.competidor, '') <> '' then ' (' || o.competidor || ')' else '' end
             || coalesce(' — ' || coalesce(nullif(p.nombre, ''), p.correo), '') as l
    from public.oportunidades o join public.entidades e on e.id = o.entidad_id
    left join public.perfiles p on p.id = o.responsable_id
    where o.etapa = 'perdida' and o.etapa_desde >= v_ini and o.etapa_desde < v_fin
    order by o.valor_mensual desc limit 20
  ) x;
  v_sec := v_sec || ('PERDIDAS: ' || v_n || ' · ' || public.texto_pesos(v_v) || ' mensuales'
    || coalesce(E'\n' || v_l, E'\n• Ninguna esta semana.'));

  -- Movimiento de la semana.
  select string_agg(l, E'\n' order by n desc, l) into v_l from (
    select count(*) as n, '• ' || coalesce(nullif(p.nombre, ''), p.correo, 'Sin autor') || ': ' || count(*) || ' actividades' as l
    from public.eventos ev left join public.perfiles p on p.id = ev.autor_id
    where ev.tipo = 'actividad' and ev.creado_en >= v_ini and ev.creado_en < v_fin
    group by p.nombre, p.correo
  ) x;
  v_sec := v_sec || ('MOVIMIENTO'
    || E'\n• Oportunidades nuevas: ' || (select count(*) from public.oportunidades o where o.creado_en >= v_ini and o.creado_en < v_fin)
    || E'\n• Solicitudes desde la web: ' || (select count(*) from public.solicitudes_contacto s where s.creado_en >= v_ini and s.creado_en < v_fin)
    || coalesce(E'\n' || v_l, E'\n• Sin actividades registradas.'));

  -- Pronóstico del mes en curso: equipo y por comercial.
  select coalesce(sum(meta_valor), 0) as meta, coalesce(sum(ganado), 0) as ganado, coalesce(sum(comprometido), 0) as comprometido,
         coalesce(sum(mejor_caso), 0) as mejor_caso, coalesce(sum(embudo), 0) as embudo, coalesce(sum(ponderado), 0) as ponderado,
         coalesce(sum(atrasadas), 0) as atrasadas
  into f from public.pronostico_mensual where mes = v_mes;
  select string_agg(l, E'\n' order by orden desc, l) into v_l from (
    select pm.ganado + pm.comprometido as orden,
           '• ' || coalesce(nullif(p.nombre, ''), p.correo, 'Sin asignar') || ': ganado ' || public.texto_pesos(pm.ganado)
             || case when pm.meta_valor > 0 then ' de ' || public.texto_pesos(pm.meta_valor) || ' (' || round(100.0 * pm.ganado / pm.meta_valor) || ' %)' else '' end
             || ' · comprometido ' || public.texto_pesos(pm.comprometido) as l
    from public.pronostico_mensual pm left join public.perfiles p on p.id = pm.responsable_id
    where pm.mes = v_mes and (pm.meta_valor > 0 or pm.ganado > 0 or pm.comprometido > 0 or pm.mejor_caso > 0)
  ) x;
  v_sec := v_sec || ('PRONÓSTICO DE ' || upper(to_char(v_mes, 'MM/YYYY')) || ' (valor mensual)'
    || E'\n• Meta: ' || public.texto_pesos(f.meta)
    || E'\n• Ganado: ' || public.texto_pesos(f.ganado)
    || case when f.meta > 0 then ' (' || round(100.0 * f.ganado / f.meta) || ' % de la meta)' else '' end
    || E'\n• Comprometido: ' || public.texto_pesos(f.comprometido)
    || E'\n• Mejor caso: ' || public.texto_pesos(f.mejor_caso)
    || E'\n• Embudo: ' || public.texto_pesos(f.embudo) || ' · ponderado: ' || public.texto_pesos(f.ponderado)
    || case when f.atrasadas > 0 then E'\n• ' || f.atrasadas || ' oportunidades con cierre atrasado (cuentan en este mes)' else '' end
    || coalesce(E'\n\nPor comercial:\n' || v_l, ''));

  -- En riesgo.
  select count(*), coalesce(sum(valor_mensual), 0) into v_n, v_v from public.salud_oportunidades where nivel = 'rojo';
  select string_agg(l, E'\n' order by valor desc) into v_l from (
    select s.valor_mensual as valor, '• ' || e.nombre || ' — ' || s.titulo || ' (' || public.etiqueta_etapa(s.etapa) || ', '
             || coalesce(nullif(p.nombre, ''), p.correo, 'sin responsable') || '): ' || coalesce(s.razones[1], '') as l
    from public.salud_oportunidades s join public.entidades e on e.id = s.entidad_id
    left join public.perfiles p on p.id = s.responsable_id
    where s.nivel = 'rojo' order by s.valor_mensual desc limit 10
  ) x;
  if v_n > 0 then
    v_sec := v_sec || ('EN RIESGO: ' || v_n || ' oportunidades · ' || public.texto_pesos(v_v) || ' mensuales'
      || E'\n' || v_l || case when v_n > 10 then E'\n• … y ' || (v_n - 10) || ' más en el CRM' else '' end);
  end if;

  return array_to_string(v_sec, E'\n\n');
end $$;

-- ---------------------------------------------------------------------------
-- 5. Envíos
-- ---------------------------------------------------------------------------
create or replace function public.enviar_resumen_diario(p_fecha date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  c public.configuracion;
  r record;
  v_texto text;
  v_n integer := 0;
begin
  select * into c from public.configuracion where id = 1;
  for r in
    select id, split_part(coalesce(nullif(trim(nombre), ''), 'equipo'), ' ', 1) as nombre
    from public.perfiles
    where activo and correo like '%@%' and rol::text = any (c.resumen_roles)
  loop
    v_texto := public.texto_resumen_diario(r.id, p_fecha);
    if v_texto is null and not c.resumen_vacio then continue; end if;
    if public.encolar_aviso_unico(r.id, 'resumen_diario', 'resumen:' || p_fecha,
         'Su día en el CRM PAIH · ' || to_char(p_fecha, 'DD/MM/YYYY'),
         'Buenos días, ' || r.nombre || '. '
           || coalesce(E'Esto es lo que tiene para hoy:\n\n' || v_texto, 'Hoy no tiene tareas, visitas ni oportunidades en riesgo pendientes.')) then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

-- Quién recibe el informe semanal: activos con correo y permiso de gerencia; si se eligieron personas, solo esas.
create or replace function public.destinatarios_informe_semanal()
returns setof uuid language sql stable security definer set search_path = public as $$
  select p.id from public.perfiles p cross join (select informe_destinatarios as d from public.configuracion where id = 1) c
  where p.activo and p.correo like '%@%' and public.perfil_tiene_permiso(p.id, 'gerencia')
    and (cardinality(c.d) = 0 or p.id = any (c.d))
$$;

create or replace function public.enviar_informe_semanal(p_fecha date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_texto text := public.texto_informe_semanal(p_fecha);
  v_id uuid;
  v_n integer := 0;
begin
  for v_id in select public.destinatarios_informe_semanal() loop
    if public.encolar_aviso_unico(v_id, 'informe_semanal', 'semanal:' || p_fecha,
         'Informe semanal del CRM PAIH · ' || to_char(p_fecha - 7, 'DD/MM') || ' al ' || to_char(p_fecha - 1, 'DD/MM'),
         v_texto) then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- 6. El programador: corre cada 15 minutos y envía lo que toque, una vez por día.
--    Si el servidor estuvo apagado, se pone al día hasta 3 horas después de la hora elegida.
--    p_ahora solo sirve para las pruebas.
-- ---------------------------------------------------------------------------
create or replace function public.procesar_automatizaciones(p_ahora timestamptz default now())
returns integer language plpgsql security definer set search_path = public as $$
declare
  c public.configuracion;
  v_local timestamp := p_ahora at time zone 'America/Bogota';
  v_hoy date := v_local::date;
  v_dia integer := extract(isodow from v_local)::integer;
  v_hora integer := extract(hour from v_local)::integer;
  v_n integer;
  v_total integer := 0;
begin
  select * into c from public.configuracion where id = 1;
  if not coalesce(c.avisos_activos, true) then return 0; end if;

  if c.aviso_resumen and v_dia = any (c.resumen_dias) and v_hora >= c.resumen_hora and v_hora < c.resumen_hora + 3 then
    insert into public.automatizaciones_envios (tipo, fecha) values ('resumen_diario', v_hoy) on conflict do nothing;
    if found then
      perform public.crear_tareas_inactividad();
      v_n := public.enviar_resumen_diario(v_hoy);
      update public.automatizaciones_envios set enviados = v_n where tipo = 'resumen_diario' and fecha = v_hoy;
      v_total := v_total + v_n;
    end if;
  end if;

  if c.informe_semanal and v_dia = c.informe_dia and v_hora >= c.informe_hora and v_hora < c.informe_hora + 3 then
    insert into public.automatizaciones_envios (tipo, fecha) values ('informe_semanal', v_hoy) on conflict do nothing;
    if found then
      v_n := public.enviar_informe_semanal(v_hoy);
      update public.automatizaciones_envios set enviados = v_n where tipo = 'informe_semanal' and fecha = v_hoy;
      v_total := v_total + v_n;
    end if;
  end if;
  return v_total;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Para la pantalla de Configuración (solo «Funciones de gerencia»)
-- ---------------------------------------------------------------------------
-- Ejemplo de cómo se ve hoy: el resumen diario es el de quien lo pide; el informe, el del equipo.
create or replace function public.vista_previa_automatizacion(p_tipo text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if not public.puede_aprobar() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_tipo = 'resumen_diario' then
    return coalesce(public.texto_resumen_diario(auth.uid(), v_hoy), 'Hoy usted no tiene tareas, visitas ni oportunidades en riesgo: no le llegaría resumen (salvo que active «enviar aunque no tenga pendientes»).');
  elsif p_tipo = 'informe_semanal' then
    return public.texto_informe_semanal(v_hoy);
  end if;
  raise exception 'Tipo no válido' using errcode = '22023';
end $$;

-- Me envía ahora un ejemplo a mi correo (y WhatsApp, si lo tengo activado). Máximo 6 por hora.
create or replace function public.probar_automatizacion(p_tipo text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if not public.puede_aprobar() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_tipo not in ('resumen_diario', 'informe_semanal') then raise exception 'Tipo no válido' using errcode = '22023'; end if;
  if (select count(*) from public.avisos where perfil_id = auth.uid() and asunto like '[Prueba]%'
      and creado_en > now() - interval '1 hour') >= 6 then
    raise exception 'Ya envió varias pruebas en la última hora. Intente más tarde.' using errcode = '54000';
  end if;
  perform public.encolar_aviso(auth.uid(), p_tipo,
    '[Prueba] ' || case when p_tipo = 'resumen_diario' then 'Su día en el CRM PAIH · ' || to_char(v_hoy, 'DD/MM/YYYY')
                        else 'Informe semanal del CRM PAIH · ' || to_char(v_hoy - 7, 'DD/MM') || ' al ' || to_char(v_hoy - 1, 'DD/MM') end,
    public.vista_previa_automatizacion(p_tipo));
end $$;

-- Últimos envíos, quiénes pueden recibir el informe y si la tarea programada existe.
create or replace function public.estado_automatizaciones()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_programada boolean;
begin
  if not public.puede_aprobar() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if to_regclass('cron.job') is null then
    v_programada := null;
  else
    select exists (select 1 from cron.job where jobname = 'paih-automatizaciones') into v_programada;
  end if;
  return jsonb_build_object(
    'programada', v_programada,
    'envios', coalesce((select jsonb_agg(jsonb_build_object('tipo', tipo, 'fecha', fecha, 'enviados', enviados, 'creado_en', creado_en)
                                         order by fecha desc, tipo)
                        from (select * from public.automatizaciones_envios order by fecha desc limit 14) x), '[]'::jsonb),
    'gerencia', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', coalesce(nullif(p.nombre, ''), p.correo), 'rol', p.rol)
                                           order by p.nombre)
                          from public.perfiles p where p.activo and public.perfil_tiene_permiso(p.id, 'gerencia')), '[]'::jsonb),
    'reciben_informe', coalesce((select jsonb_agg(d) from public.destinatarios_informe_semanal() d), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------
-- 8. revision_diaria(): igual que en 20261226000000_entidades_momentos_compra.sql, sin el resumen del día
--    (ahora lo envía procesar_automatizaciones() a la hora configurada).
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
begin
  select * into c from public.configuracion where id = 1;
  perform public.crear_tareas_inactividad();
  v_n := v_n + public.revisar_vigencia_propuestas();
  v_n := v_n + public.revisar_renovaciones();
  v_n := v_n + public.revisar_momentos_compra();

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
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- 9. Permisos: nadie de afuera ejecuta nada; la pantalla usa solo las 3 funciones de Configuración.
-- ---------------------------------------------------------------------------
revoke execute on function public.perfil_tiene_permiso(uuid, text), public.texto_pesos(numeric),
  public.texto_resumen_diario(uuid, date), public.texto_informe_semanal(date), public.enviar_resumen_diario(date),
  public.destinatarios_informe_semanal(), public.enviar_informe_semanal(date), public.procesar_automatizaciones(timestamptz),
  public.revision_diaria()
  from public, anon, authenticated;
revoke execute on function public.vista_previa_automatizacion(text), public.probar_automatizacion(text),
  public.estado_automatizaciones() from public, anon;
grant execute on function public.vista_previa_automatizacion(text), public.probar_automatizacion(text),
  public.estado_automatizaciones() to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Programación: cada 15 minutos (a los 5, 20, 35 y 50), después de la revisión diaria de las 7:00.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'paih-automatizaciones';
    perform cron.schedule('paih-automatizaciones', '5,20,35,50 * * * *', 'select public.procesar_automatizaciones()');
  end if;
end $$;
