-- Pruebas de pérdidas y reactivación. Correr con 20261217000000_reactivar_perdidas.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

insert into oportunidades (entidad_id, titulo, valor_mensual) select id, 'Perdida 1', 900000 from entidades where nombre = 'Clínica Prueba';

-- 1. Perder con comentario, competidor y fecha agenda la reactivación y deja nota.
update oportunidades set etapa = 'perdida', motivo_perdida = 'presupuesto', competidor = ' Analítica XYZ ',
  comentario_perdida = 'El presupuesto 2027 se aprueba en noviembre', reactivar_en = current_date + 180
  where titulo = 'Perdida 1';
do $$ begin
  if (select competidor from oportunidades where titulo = 'Perdida 1') <> 'Analítica XYZ' then raise exception 'FALLA: competidor sin limpiar'; end if;
  if not exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Perdida 1'
                 and t.automatica and not t.hecha and t.titulo like 'Reactivar Clínica Prueba: se perdió por sin presupuesto%' and t.vence = current_date + 180) then
    raise exception 'FALLA: no agendó la reactivación';
  end if;
  if not exists (select 1 from eventos e join oportunidades o on o.id = e.oportunidad_id where o.titulo = 'Perdida 1'
                 and e.tipo = 'nota' and e.detalle like '%Competidor: Analítica XYZ%noviembre%') then
    raise exception 'FALLA: sin nota de pérdida';
  end if;
  raise notice 'OK: pérdida con detalle y reactivación agendada';
end $$;

-- 2. Cambiar la fecha mueve la tarea (no duplica); quitarla la borra.
update oportunidades set reactivar_en = current_date + 30 where titulo = 'Perdida 1';
do $$ begin
  if (select count(*) from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Perdida 1' and t.titulo like 'Reactivar%' and not t.hecha) <> 1 then
    raise exception 'FALLA: duplicó la reactivación';
  end if;
  if (select t.vence from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Perdida 1' and t.titulo like 'Reactivar%') <> current_date + 30 then
    raise exception 'FALLA: no movió la fecha';
  end if;
  raise notice 'OK: cambiar la fecha mueve la tarea';
end $$;

-- 3. Fecha pasada o muy lejana: rechazada.
do $$ begin update oportunidades set reactivar_en = current_date - 5 where titulo = 'Perdida 1'; raise exception 'FALLA';
exception when check_violation then raise notice 'OK: fecha pasada rechazada'; end $$;
do $$ begin update oportunidades set reactivar_en = current_date + 2000 where titulo = 'Perdida 1'; raise exception 'FALLA';
exception when check_violation then raise notice 'OK: fecha lejana rechazada'; end $$;

-- 4. El resumen de pérdidas agrupa por motivo y competidor.
do $$ begin
  if not exists (select 1 from perdidas_resumen where motivo = 'presupuesto' and competidor = 'Analítica XYZ' and oportunidades = 1 and valor_mensual = 900000) then
    raise exception 'FALLA: resumen';
  end if;
  raise notice 'OK: resumen de pérdidas';
end $$;

-- 5. Reactivar abre una oportunidad nueva con su primer paso y cierra la tarea pendiente.
select reactivar_oportunidad((select id from oportunidades where titulo = 'Perdida 1')) as nueva \gset
do $$ begin
  if (select count(*) from oportunidades where titulo = 'Perdida 1' and etapa = 'prospecto' and reactivada_desde is not null) <> 1 then
    raise exception 'FALLA: no creó la nueva';
  end if;
  if not exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Perdida 1' and o.etapa = 'prospecto'
                 and not t.hecha and t.titulo like 'Retomar contacto con Dra. Gerente%') then
    raise exception 'FALLA: sin primer paso';
  end if;
  if exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Perdida 1' and o.etapa = 'perdida'
             and t.titulo like 'Reactivar%' and not t.hecha) then
    raise exception 'FALLA: quedó la tarea de reactivar';
  end if;
  raise notice 'OK: reactivar abre una oportunidad nueva';
end $$;
do $$ begin perform reactivar_oportunidad((select id from oportunidades where titulo = 'Perdida 1' and etapa = 'perdida')); raise exception 'FALLA';
exception when check_violation then raise notice 'OK: no reactiva dos veces'; end $$;
do $$ begin perform reactivar_oportunidad((select id from oportunidades where titulo = 'Perdida 1' and etapa = 'prospecto')); raise exception 'FALLA';
exception when check_violation then raise notice 'OK: solo se reactivan perdidas'; end $$;

-- 6. Si el director reabre la perdida, se cierra su reactivación pendiente.
insert into oportunidades (entidad_id, titulo) select id, 'Perdida 2' from entidades where nombre = 'Clínica Prueba';
update oportunidades set etapa = 'perdida', motivo_perdida = 'no_prioridad', reactivar_en = current_date + 90 where titulo = 'Perdida 2';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select etapa from corregir_etapa((select id from oportunidades where titulo = 'Perdida 2'), 'contacto', 'Se marcó perdida por error');
do $$ begin
  if exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Perdida 2' and t.titulo like 'Reactivar%' and not t.hecha) then
    raise exception 'FALLA: reabrir no cerró la reactivación';
  end if;
  if (select reactivar_en from oportunidades where titulo = 'Perdida 2') is not null then raise exception 'FALLA: fecha quedó'; end if;
  raise notice 'OK: reabrir cierra la reactivación';
end $$;

-- 7. Anónimo no reactiva.
reset role;
set role anon;
do $$ begin perform reactivar_oportunidad(gen_random_uuid()); raise exception 'FALLA';
exception when insufficient_privilege then raise notice 'OK: anónimo no reactiva'; end $$;
reset role;
do $$ begin raise notice 'PERDIDAS OK'; end $$;
