-- Pruebas de la guía por etapa y las cadencias. Correr con 20261212000000_guia_etapas.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

-- 1. La guía trae las 5 etapas abiertas.
do $$ begin
  if (select count(*) from guia_etapas) <> 5 then raise exception 'FALLA: guía incompleta'; end if;
  raise notice 'OK: guía con 5 etapas';
end $$;

-- 2. Crear la oportunidad no crea cadencia (ahí se pide el primer paso).
insert into oportunidades (entidad_id, titulo) select id, 'Cadencia' from entidades where nombre = 'Clínica Prueba';
insert into tareas (oportunidad_id, titulo) select id, 'Primer paso manual' from oportunidades where titulo = 'Cadencia';
do $$ begin
  if exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Cadencia' and t.cadencia_etapa is not null) then
    raise exception 'FALLA: creó cadencia al crear';
  end if;
  raise notice 'OK: crear no genera cadencia';
end $$;

-- 3. Pasar a Primer contacto crea su cadencia con fechas.
update oportunidades set etapa = 'contacto' where titulo = 'Cadencia';
select t.titulo, t.vence - current_date as en_dias, t.cadencia_hasta_respuesta
  from tareas t join oportunidades o on o.id = t.oportunidad_id
  where o.titulo = 'Cadencia' and t.cadencia_etapa = 'contacto' order by t.vence;
do $$ begin
  if (select count(*) from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Cadencia' and t.cadencia_etapa = 'contacto' and t.automatica) <> 2 then
    raise exception 'FALLA: cadencia de contacto';
  end if;
  raise notice 'OK: al entrar a la etapa se crea su cadencia';
end $$;

-- 4. Si el cliente responde, se borran los recordatorios «hasta que responda»; los demás quedan.
select registrar_actividad((select id from oportunidades where titulo = 'Cadencia'), 'llamada', 'interesado',
  'La gerente confirmó interés') is not null;
do $$ begin
  if exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Cadencia' and t.cadencia_hasta_respuesta and not t.hecha) then
    raise exception 'FALLA: no canceló el recordatorio';
  end if;
  if not exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Cadencia' and t.titulo like 'Enviar agradecimiento%' and not t.hecha) then
    raise exception 'FALLA: borró una tarea que no era «hasta que responda»';
  end if;
  raise notice 'OK: respuesta del cliente cancela los recordatorios';
end $$;

-- 5. «No se logró contactar» no cancela nada.
update oportunidades set etapa = 'demo' where titulo = 'Cadencia';
select registrar_actividad((select id from oportunidades where titulo = 'Cadencia'), 'llamada', 'sin_respuesta', 'No contestó') is not null;
do $$ begin
  if not exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Cadencia' and t.cadencia_etapa = 'demo' and t.cadencia_hasta_respuesta and not t.hecha) then
    raise exception 'FALLA: sin respuesta canceló';
  end if;
  raise notice 'OK: sin respuesta mantiene la cadencia';
end $$;

-- 6. Al avanzar, la cadencia pendiente de la etapa anterior se borra; las tareas manuales quedan.
do $$ begin
  if exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Cadencia' and t.cadencia_etapa = 'contacto' and not t.hecha) then
    raise exception 'FALLA: quedó cadencia de la etapa anterior';
  end if;
  if not exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Cadencia' and t.titulo = 'Primer paso manual' and not t.hecha) then
    raise exception 'FALLA: borró una tarea manual';
  end if;
  raise notice 'OK: avanzar reemplaza la cadencia y respeta las tareas manuales';
end $$;

-- 7. Si cancelar los recordatorios deja la oportunidad sin tareas, exige el próximo paso.
insert into oportunidades (entidad_id, titulo) select id, 'Cadencia 2' from entidades where nombre = 'Clínica Prueba';
update oportunidades set etapa = 'contacto' where titulo = 'Cadencia 2';
update tareas set hecha = true where titulo like 'Enviar agradecimiento%'
  and oportunidad_id = (select id from oportunidades where titulo = 'Cadencia 2');
do $$ begin
  perform registrar_actividad((select id from oportunidades where titulo = 'Cadencia 2'), 'llamada', 'avanza', 'Agendó demo');
  raise exception 'FALLA: quedó sin próximo paso';
exception when raise_exception then
  if sqlerrm not like 'Agende el próximo paso%' then raise; end if;
  raise notice 'OK: exige próximo paso tras cancelar recordatorios';
end $$;

-- 8. Perdida borra la cadencia pendiente.
update oportunidades set etapa = 'perdida', motivo_perdida = 'presupuesto' where titulo = 'Cadencia 2';
do $$ begin
  if exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Cadencia 2' and t.cadencia_etapa is not null and not t.hecha) then
    raise exception 'FALLA: quedó cadencia en una perdida';
  end if;
  raise notice 'OK: perdida limpia la cadencia';
end $$;

-- 9. Criterios cumplidos se guardan en la oportunidad.
update oportunidades set criterios_ok = '{"demo": ["Paquete y número de usuarios definidos"]}' where titulo = 'Cadencia';

-- 10. Solo la dirección edita la guía, y con datos válidos.
update guia_etapas set consejo = 'hackeado' where etapa = 'demo';
reset role;
do $$ begin
  if (select consejo from guia_etapas where etapa = 'demo') = 'hackeado' then raise exception 'FALLA: el comercial editó la guía'; end if;
  raise notice 'OK: el comercial no edita la guía';
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
update guia_etapas set cadencia = '[{"dias": 2, "titulo": "Llamar", "tipo": "llamada", "hasta_respuesta": true}]' where etapa = 'demo';
do $$ begin update guia_etapas set cadencia = '[{"dias": 500, "titulo": "x", "tipo": "llamada"}]' where etapa = 'demo'; raise exception 'FALLA';
exception when check_violation then raise notice 'OK: rechaza días fuera de rango'; end $$;
do $$ begin update guia_etapas set cadencia = '[{"dias": 1, "titulo": "x", "tipo": "fax"}]' where etapa = 'demo'; raise exception 'FALLA';
exception when check_violation then raise notice 'OK: rechaza tipo raro'; end $$;
do $$ begin update guia_etapas set criterios = '[1, 2]' where etapa = 'demo'; raise exception 'FALLA';
exception when check_violation then raise notice 'OK: rechaza criterios no texto'; end $$;
-- 11. Guía desactivada no crea cadencia.
update guia_etapas set activa = false where etapa = 'propuesta';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
update oportunidades set etapa = 'propuesta' where titulo = 'Cadencia';
do $$ begin
  if exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Cadencia' and t.cadencia_etapa = 'propuesta') then
    raise exception 'FALLA: guía inactiva creó tareas';
  end if;
  raise notice 'OK: guía inactiva no crea cadencia';
end $$;
reset role;
do $$ begin raise notice 'GUIA OK'; end $$;
