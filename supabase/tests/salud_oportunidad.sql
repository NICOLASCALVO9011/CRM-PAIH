-- Pruebas del semáforo de salud. Correr con 20261220000000_salud_oportunidad.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

insert into oportunidades (entidad_id, titulo) select id, 'Salud 1' from entidades where nombre = 'Clínica Prueba';

-- 1. Recién creada, sin tarea ni actividad: le falta el próximo paso y no tiene actividades.
do $$ declare r record; begin
  select * into r from salud_oportunidades where titulo = 'Salud 1';
  if r.puntaje <> 50 or r.nivel <> 'amarillo' or r.razones[1] <> 'Sin próximo paso' then raise exception 'FALLA: recién creada %', row_to_json(r); end if;
  raise notice 'OK: sin próximo paso ni actividad = amarillo';
end $$;

-- 2. Con próximo paso y una actividad reciente queda verde.
insert into tareas (oportunidad_id, entidad_id, titulo, tipo, vence)
select o.id, o.entidad_id, 'Llamar', 'llamada', current_date + 3 from oportunidades o where titulo = 'Salud 1';
reset role;
insert into eventos (oportunidad_id, tipo, detalle, canal, resultado)
select id, 'actividad', 'Llamada', 'llamada', 'avanza' from oportunidades where titulo = 'Salud 1';
set role authenticated;
do $$ declare r record; begin
  select * into r from salud_oportunidades where titulo = 'Salud 1';
  if r.puntaje <> 100 or r.nivel <> 'verde' or cardinality(r.razones) <> 0 then raise exception 'FALLA: al día %', row_to_json(r); end if;
  raise notice 'OK: al día = verde';
end $$;

-- 3. Muchos días en la etapa, cierre vencido y paso vencido: rojo, con la razón de más peso primero.
reset role;
alter table oportunidades disable trigger user;
update oportunidades set etapa_desde = now() - interval '60 days', cierre_estimado = current_date - 5 where titulo = 'Salud 1';
alter table oportunidades enable trigger user;
alter table tareas disable trigger user;
update tareas set vence = current_date - 4 where titulo = 'Llamar' and oportunidad_id = (select id from oportunidades where titulo = 'Salud 1');
alter table tareas enable trigger user;
set role authenticated;
do $$ declare r record; begin
  select * into r from salud_oportunidades where titulo = 'Salud 1';
  if r.puntaje <> 50 or r.razones[1] not like '60 días en la etapa%' then raise exception 'FALLA: señales sumadas %', row_to_json(r); end if;
  raise notice 'OK: suma señales y ordena razones';
end $$;

-- 4. Ganadas y perdidas no aparecen; anónimos no ven nada.
do $$ begin
  if exists (select 1 from salud_oportunidades s join oportunidades o on o.id = s.oportunidad_id where o.etapa in ('ganada', 'perdida')) then
    raise exception 'FALLA: cerradas en el semáforo';
  end if;
  raise notice 'OK: solo oportunidades abiertas';
end $$;
reset role;
set role anon;
do $$ begin perform 1 from salud_oportunidades; raise exception 'FALLA: anónimo';
exception when insufficient_privilege then raise notice 'OK: anónimo sin semáforo'; end $$;
reset role;

\echo SALUD OK
