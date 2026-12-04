-- Pruebas del informe de ventas. Correr con 20261223000000_informes_ventas.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';

-- Un comercial nuevo para aislar la prueba: el admin (0001) como responsable de 4 oportunidades.
insert into oportunidades (entidad_id, titulo, responsable_id, valor_mensual)
select e.id, 'Inf ' || g, '00000000-0000-0000-0000-000000000001', 1000000 * g from entidades e, generate_series(1, 4) g where e.nombre = 'Clínica Prueba';
update oportunidades set etapa = 'contacto' where titulo in ('Inf 1', 'Inf 2', 'Inf 3');
update oportunidades set etapa = 'demo' where titulo in ('Inf 1', 'Inf 2');
update oportunidades set etapa = 'perdida', motivo_perdida = 'precio', competidor = 'Analítica XYZ' where titulo in ('Inf 2', 'Inf 4');
reset role;
alter table oportunidades disable trigger oportunidad_ganada;
alter table oportunidades disable trigger oportunidad_datos_para_proponer;
update oportunidades set etapa = 'ganada' where titulo = 'Inf 1';
alter table oportunidades enable trigger oportunidad_ganada;
alter table oportunidades enable trigger oportunidad_datos_para_proponer;
-- Una actividad del admin.
insert into eventos (oportunidad_id, tipo, detalle, canal, resultado, autor_id)
select id, 'actividad', 'Llamada', 'llamada', 'avanza', '00000000-0000-0000-0000-000000000001' from oportunidades where titulo = 'Inf 3';
insert into eventos (oportunidad_id, tipo, detalle, canal, resultado, autor_id)
select id, 'actividad', 'Correo', 'correo', 'sin_respuesta', '00000000-0000-0000-0000-000000000001' from oportunidades where titulo = 'Inf 3';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

do $$ declare r jsonb; begin
  r := informe_ventas(current_date - 30, current_date + 1, '00000000-0000-0000-0000-000000000001');
  -- Embudo: de Prospecto avanzaron 3 (hay otras del admin de pruebas anteriores); 3 a Contacto y 2 avanzaron; 2 a Demo y 1 avanzó (la ganada).
  if r -> 'embudo' -> 0 ->> 'avanzaron' <> '3'
     or r -> 'embudo' -> 1 ->> 'avanzaron' <> '2' or r -> 'embudo' -> 2 ->> 'llegaron' <> '2' or r -> 'embudo' -> 2 ->> 'avanzaron' <> '1' then
    raise exception 'FALLA: embudo %', r -> 'embudo';
  end if;
  if (r -> 'resultado' ->> 'ganadas')::int <> 1 or (r -> 'resultado' ->> 'perdidas')::int <> 2
     or (r -> 'resultado' ->> 'valor_ganado')::numeric <> 1000000 or (r -> 'resultado' ->> 'tasa_cierre')::int <> 33 then
    raise exception 'FALLA: resultado %', r -> 'resultado';
  end if;
  if r -> 'motivos' -> 0 ->> 'motivo' <> 'precio' or (r -> 'motivos' -> 0 ->> 'n')::int <> 2 then raise exception 'FALLA: motivos %', r -> 'motivos'; end if;
  if r -> 'competidores' -> 0 ->> 'competidor' <> 'Analítica XYZ' then raise exception 'FALLA: competidores'; end if;
  if (r -> 'actividades' -> 0 ->> 'total')::int <> 2 or (r -> 'actividades' -> 0 ->> 'respuestas')::int <> 1
     or (r -> 'actividades' -> 0 -> 'por_canal' ->> 'correo')::int <> 1 then
    raise exception 'FALLA: actividades %', r -> 'actividades';
  end if;
  if (r -> 'tiempo_etapa' -> 0 ->> 'pasos')::int <> 4 or (r -> 'tiempo_etapa' -> 2 ->> 'pasos')::int <> 2 then raise exception 'FALLA: tiempo %', r -> 'tiempo_etapa'; end if;
  raise notice 'OK: informe del periodo';
end $$;

do $$ begin perform informe_ventas(current_date, current_date - 5); raise exception 'FALLA';
exception when invalid_parameter_value then raise notice 'OK: periodo inválido rechazado'; end $$;

reset role;
set role anon;
do $$ begin perform informe_ventas(current_date - 30, current_date); raise exception 'FALLA: anónimo';
exception when insufficient_privilege then raise notice 'OK: anónimo sin informe'; end $$;
reset role;
\echo INFORMES OK
