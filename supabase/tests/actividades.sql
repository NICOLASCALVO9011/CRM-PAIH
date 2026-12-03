-- Prueba de actividades con resultado y próximo paso obligatorio.
-- Correr después de flujo.sql (usa sus usuarios y su entidad) y de 20261209000000_actividades.sql.
\set ON_ERROR_STOP on

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into oportunidades (entidad_id, titulo)
  select id, 'Actividades' from entidades where nombre = 'Clínica Prueba';

-- 1. La oportunidad nueva sin tareas aparece como «sin próximo paso».
do $$ begin
  if not exists (select 1 from oportunidades_sin_proximo_paso where titulo = 'Actividades') then
    raise exception 'FALLA: no aparece sin próximo paso';
  end if;
  raise notice 'OK: oportunidad sin tareas aparece sin próximo paso';
end $$;

-- 2. Sin próximo paso y sin tareas pendientes no deja registrar.
do $$ begin
  perform registrar_actividad((select id from oportunidades where titulo = 'Actividades'),
    'llamada', 'interesado', 'Habló con la gerente, pide demo');
  raise exception 'FALLA: registró sin próximo paso';
exception when raise_exception then
  if sqlerrm not like 'Agende el próximo paso%' then raise; end if;
  raise notice 'OK: exige próximo paso';
end $$;

-- 3. Datos inválidos.
do $$ begin
  perform registrar_actividad((select id from oportunidades where titulo = 'Actividades'),
    'fax', 'avanza', 'Hola', null, null, '{"titulo":"x","vence":"2099-01-01"}');
  raise exception 'FALLA: aceptó canal raro';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'OK: canal no válido';
end $$;
do $$ begin
  perform registrar_actividad((select id from oportunidades where titulo = 'Actividades'),
    'llamada', 'avanza', 'Hola', null, null,
    jsonb_build_object('titulo', 'Llamar', 'vence', (current_date - 3)::text));
  raise exception 'FALLA: aceptó fecha pasada';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'OK: próximo paso en fecha pasada rechazado';
end $$;
do $$ begin
  perform registrar_actividad((select id from oportunidades where titulo = 'Actividades'),
    'llamada', 'avanza', 'Hola', gen_random_uuid(), null,
    jsonb_build_object('titulo', 'Llamar', 'vence', (current_date + 1)::text));
  raise exception 'FALLA: aceptó contacto de otra entidad';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'OK: contacto ajeno rechazado';
end $$;

-- 4. Con próximo paso: guarda la actividad y crea la tarea.
select registrar_actividad((select id from oportunidades where titulo = 'Actividades'),
  'visita', 'avanza', 'Visita a la gerente: quiere ver el tablero de facturación',
  (select c.id from contactos c join entidades e on e.id = c.entidad_id where e.nombre = 'Clínica Prueba' and c.es_gerente), null,
  jsonb_build_object('titulo', 'Hacer la demo del tablero', 'tipo', 'demo', 'vence', (current_date + 5)::text)) is not null as registrada;
select canal, resultado, contacto_id is not null as con_contacto, autor_id = auth.uid() as autor
  from eventos where tipo = 'actividad' and oportunidad_id = (select id from oportunidades where titulo = 'Actividades');
select titulo, tipo, hecha, responsable_id = auth.uid() as responsable
  from tareas where oportunidad_id = (select id from oportunidades where titulo = 'Actividades');
do $$ begin
  if exists (select 1 from oportunidades_sin_proximo_paso where titulo = 'Actividades') then
    raise exception 'FALLA: sigue sin próximo paso';
  end if;
  raise notice 'OK: con tarea pendiente ya no aparece';
end $$;

-- 5. Cumplir la única tarea pendiente exige el siguiente paso.
do $$ begin
  perform registrar_actividad((select id from oportunidades where titulo = 'Actividades'),
    'demo', 'avanza', 'Demo hecha', null,
    (select id from tareas where titulo = 'Hacer la demo del tablero'));
  raise exception 'FALLA: cerró la última tarea sin siguiente paso';
exception when raise_exception then
  if sqlerrm not like 'Agende el próximo paso%' then raise; end if;
  raise notice 'OK: cerrar la última tarea exige el siguiente';
end $$;
select registrar_actividad((select id from oportunidades where titulo = 'Actividades'),
  'demo', 'avanza', 'Demo hecha, pidió propuesta', null,
  (select id from tareas where titulo = 'Hacer la demo del tablero'),
  jsonb_build_object('titulo', 'Enviar propuesta', 'tipo', 'propuesta', 'vence', current_date::text)) is not null;
select titulo, hecha, resultado from tareas
  where oportunidad_id = (select id from oportunidades where titulo = 'Actividades') order by creado_en;

-- 6. Si ya hay otra tarea pendiente, no hace falta un paso nuevo.
select registrar_actividad((select id from oportunidades where titulo = 'Actividades'),
  'llamada', 'sin_respuesta', 'No contestó') is not null as sin_paso_nuevo;

-- 7. La tarea de otra oportunidad no se puede cerrar desde aquí.
insert into oportunidades (entidad_id, titulo) select id, 'Otra' from entidades where nombre = 'Clínica Prueba';
insert into tareas (oportunidad_id, titulo) select id, 'Tarea ajena' from oportunidades where titulo = 'Otra';
do $$ begin
  perform registrar_actividad((select id from oportunidades where titulo = 'Actividades'),
    'llamada', 'avanza', 'Intento', null, (select id from tareas where titulo = 'Tarea ajena'));
  raise exception 'FALLA: cerró una tarea ajena';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'OK: tarea de otra oportunidad rechazada';
end $$;

-- 8. Las actividades no se escriben directo en el historial.
do $$ begin
  insert into eventos (oportunidad_id, tipo, detalle, canal, resultado)
    select id, 'actividad', 'directo', 'llamada', 'avanza' from oportunidades where titulo = 'Actividades';
  raise exception 'FALLA: insertó actividad directo';
exception when insufficient_privilege then raise notice 'OK: actividad directa bloqueada'; end $$;

-- 9. Una oportunidad cerrada acepta actividades sin próximo paso.
reset role;
update oportunidades set etapa = 'perdida', motivo_perdida = 'presupuesto' where titulo = 'Otra';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
update tareas set hecha = true where titulo = 'Tarea ajena';
select registrar_actividad((select id from oportunidades where titulo = 'Otra'),
  'correo', 'no_interesado', 'Confirmó que este año no hay presupuesto') is not null as cerrada_sin_paso;

-- 10. Sin sesión no entra.
reset role;
set role anon;
set request.jwt.claim.sub = '';
do $$ begin
  perform registrar_actividad((select gen_random_uuid()), 'llamada', 'avanza', 'x');
  raise exception 'FALLA: anónimo registró';
exception when insufficient_privilege then raise notice 'OK: anónimo bloqueado'; end $$;
reset role;
do $$ begin raise notice 'ACTIVIDADES OK'; end $$;
