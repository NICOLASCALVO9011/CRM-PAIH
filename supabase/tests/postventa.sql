-- Pruebas de postventa. Correr con 20261224000000_postventa.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';

-- 1. Ganar crea las tareas de implementación con fechas desde el inicio y la renovación a un año.
insert into oportunidades (entidad_id, titulo, etapa, valor_mensual, responsable_id)
select id, 'Post 1', 'ganada', 1500000, '00000000-0000-0000-0000-000000000002' from entidades where nombre = 'Clínica Prueba';
do $$ declare o record; begin
  select * into o from oportunidades where titulo = 'Post 1';
  if o.inicio_servicio <> (now() at time zone 'America/Bogota')::date or o.renovacion <> (o.inicio_servicio + interval '1 year')::date then
    raise exception 'FALLA: fechas %', row_to_json(o);
  end if;
  if (select count(*) from tareas where oportunidad_id = o.id and automatica and responsable_id = '00000000-0000-0000-0000-000000000002') <> 6 then
    raise exception 'FALLA: tareas de implementación';
  end if;
  if not exists (select 1 from tareas where oportunidad_id = o.id and titulo like 'Ofrecer los módulos%' and vence = o.inicio_servicio + 60) then
    raise exception 'FALLA: fecha de la tarea';
  end if;
  raise notice 'OK: implementación agendada';
end $$;

-- 2. Un cliente antiguo cargado ya ganado (inicio hace años) no genera tareas.
insert into oportunidades (entidad_id, titulo, etapa, inicio_servicio) select id, 'Post antiguo', 'ganada', current_date - 400 from entidades where nombre = 'Clínica Prueba';
do $$ begin
  if exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Post antiguo') then
    raise exception 'FALLA: antiguo con tareas';
  end if;
  raise notice 'OK: cliente antiguo sin implementación';
end $$;

-- 3. Configuración inválida rechazada.
do $$ begin update configuracion set tareas_implementacion = '[{"dias": -1, "titulo": "x", "tipo": "llamada"}]' where id = 1; raise exception 'FALLA';
exception when check_violation then raise notice 'OK: tareas de implementación validadas'; end $$;

-- 4. Renovación: a 60 días de la fecha se abre sola la oportunidad, con tarea y aviso, una sola vez.
reset role;
update oportunidades set inicio_servicio = current_date - 365 + 30 where titulo = 'Post 1';
select revisar_renovaciones() as n1 \gset
select revisar_renovaciones() as n2 \gset
do $$ begin
  if (select count(*) from oportunidades where tipo = 'renovacion' and origen_id = (select id from oportunidades where titulo = 'Post 1')) <> 1 then
    raise exception 'FALLA: renovación';
  end if;
  if not exists (select 1 from oportunidades n join tareas t on t.oportunidad_id = n.id
                 where n.tipo = 'renovacion' and n.etapa = 'contacto' and n.valor_mensual = 1500000
                   and n.responsable_id = '00000000-0000-0000-0000-000000000002' and t.titulo like 'Llamar al gerente para la renovación%') then
    raise exception 'FALLA: oportunidad o tarea de renovación';
  end if;
  if not exists (select 1 from avisos where tipo = 'renovacion') then raise exception 'FALLA: aviso'; end if;
  raise notice 'OK: renovación automática una vez';
end $$;

-- 5. Ofrecer módulos opcionales: solo a clientes, una abierta a la vez.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select ofrecer_ampliacion((select id from oportunidades where titulo = 'Post 1')) as amp \gset
do $$ begin
  if not exists (select 1 from oportunidades where tipo = 'ampliacion' and etapa = 'contacto' and titulo like 'Módulos opcionales%') then
    raise exception 'FALLA: ampliación';
  end if;
  perform ofrecer_ampliacion((select id from oportunidades where titulo = 'Post 1'));
  raise exception 'FALLA: dos ampliaciones';
exception when unique_violation then raise notice 'OK: ampliación una a la vez';
end $$;
do $$ begin perform ofrecer_ampliacion((select id from oportunidades where etapa = 'prospecto' limit 1)); raise exception 'FALLA';
exception when check_violation then raise notice 'OK: solo a clientes'; end $$;

-- 6. La revisión diaria incluye las renovaciones.
reset role;
do $$ begin perform revision_diaria(); raise notice 'OK: revisión diaria corre'; end $$;
\echo POSTVENTA OK
