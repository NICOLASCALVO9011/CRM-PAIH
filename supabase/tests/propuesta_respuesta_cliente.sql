-- Pruebas del envío automático de la propuesta aprobada y del cierre por la respuesta del cliente.
-- Correr con 20270601000000_propuesta_respuesta_cliente.sql aplicada.
-- Usuarios de flujo.sql: ...002 vendedor (comercial), ...003 gerente comercial (director).
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
update perfiles set activo = true;
update configuracion set avisos_activos = true, remitente_avisos = 'PAIH <avisos@paih.co>', url_crm = 'https://crm.paih.co/',
  envio_auto_propuesta = true, aprobacion_automatica = false, exigir_camas = false, exigir_gerente_correo = false where id = 1;
delete from avisos;

-- Escenario: entidades SIN número de camas (antes esto impedía pasar a Ganada al aceptar).
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into entidades (nombre, nit, ciudad, departamento, municipio_codigo) values
  ('Clínica Envío', '901600001-1', 'Montería', 'Córdoba', '23001'),
  ('Clínica Sin Correo', '901600002-1', 'Montería', 'Córdoba', '23001'),
  ('Clínica Rechazo', '901600003-1', 'Montería', 'Córdoba', '23001'),
  ('Clínica Manual', '901600004-1', 'Montería', 'Córdoba', '23001'),
  ('Clínica Apagado', '901600005-1', 'Montería', 'Córdoba', '23001');
insert into contactos (entidad_id, nombre, cargo, correo, es_gerente, rol_compra, tratamiento)
select id, 'Ana Gómez', 'Gerente general', 'gerente.' || left(md5(nombre), 6) || '@clinica.co', true, 'gerente', 'Doctora'
from entidades where nombre in ('Clínica Envío', 'Clínica Rechazo', 'Clínica Manual', 'Clínica Apagado');
insert into contactos (entidad_id, nombre, cargo, correo, es_gerente, rol_compra)
select id, 'Pedro Sin Correo', 'Gerente', '', true, 'gerente' from entidades where nombre = 'Clínica Sin Correo';
insert into oportunidades (entidad_id, titulo, etapa)
select id, 'Resp ' || nombre, 'demo' from entidades where nombre like 'Clínica %' and nit like '9016000%';
select count(*) from (
  select enviar_propuesta(o.id, null, '{"ent":{},"users":[],"rates":{"vigencia_dias":30}}',
    '{"paquete":"Esencial","usuarios":7,"implementacion":4000000,"mensual":1250000,"primer_anio":19000000,"iva":false}')
  from oportunidades o where o.titulo like 'Resp %' and o.titulo <> 'Resp Clínica Apagado') x;
-- Oportunidades que siguen en una etapa temprana (p. ej. importadas) y la regla de camas encendida.
reset role;
set request.jwt.claim.sub = '';
update configuracion set exigir_camas = true where id = 1;
update oportunidades set etapa = 'demo' where titulo like 'Resp %';
set role authenticated;

-- 1. El director aprueba: el gerente recibe el correo con el enlace y la propuesta queda enviada.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select count(*) from (select revisar_propuesta(p.id, true, '') from propuestas p join oportunidades o on o.id = p.oportunidad_id
  where o.titulo like 'Resp %' and p.estado = 'pendiente') x;
reset role;
do $$ declare a avisos; p propuestas; begin
  select p2.* into p from propuestas p2 join oportunidades o on o.id = p2.oportunidad_id where o.titulo = 'Resp Clínica Envío';
  select * into a from avisos where tipo = 'propuesta_cliente' and correo like 'gerente.%' and asunto like '%Clínica Envío%';
  if a.id is null then raise exception 'FALLA: no se encoló el correo al cliente (%)', (select string_agg(detalle, ' | ') from eventos where oportunidad_id = p.oportunidad_id); end if;
  if a.perfil_id is not null then raise exception 'FALLA: el correo al cliente no debe ir a un perfil'; end if;
  if a.texto !~ ('https://crm\.paih\.co/propuesta/[a-f0-9]{64}') then raise exception 'FALLA: sin enlace: %', a.texto; end if;
  if a.texto !~ (select token from propuesta_enlaces where propuesta_id = p.id and activo) then raise exception 'FALLA: enlace distinto al activo'; end if;
  if a.texto like '%{{%' then raise exception 'FALLA: variables sin llenar: %', a.texto; end if;
  if a.texto not like '%$ 1.250.000%' then raise exception 'FALLA: valor mensual: %', a.texto; end if;
  if a.responder_a is distinct from (select correo from perfiles where id = '00000000-0000-0000-0000-000000000002') then
    raise exception 'FALLA: responder a %', a.responder_a;
  end if;
  if p.estado_cliente <> 'enviada' or p.enviada_cliente_en is null or p.enviada_cliente_a not like 'Ana Gómez <gerente.%' then
    raise exception 'FALLA: no quedó enviada (% / %)', p.estado_cliente, p.enviada_cliente_a;
  end if;
  if exists (select 1 from tareas where propuesta_id = p.id and titulo like 'Enviar la propuesta%' and not hecha) then raise exception 'FALLA: tarea de envío abierta'; end if;
  if not exists (select 1 from tareas where propuesta_id = p.id and titulo like 'Hacer seguimiento%' and not hecha) then raise exception 'FALLA: sin seguimiento'; end if;
  if not exists (select 1 from eventos where oportunidad_id = p.oportunidad_id and detalle like '%enviada por correo a Ana Gómez%') then raise exception 'FALLA: historial del envío'; end if;
  raise notice 'OK: al aprobarse, el correo con el enlace sale al gerente y queda enviada';
end $$;

-- 2. Sin contacto con correo: no sale, el comercial recibe el aviso y queda la tarea de enviarla.
do $$ declare p propuestas; begin
  select p2.* into p from propuestas p2 join oportunidades o on o.id = p2.oportunidad_id where o.titulo = 'Resp Clínica Sin Correo';
  if p.estado <> 'aprobada' then raise exception 'FALLA: la aprobación se frenó'; end if;
  if p.estado_cliente <> 'sin_enviar' then raise exception 'FALLA: marcó enviada sin correo'; end if;
  if exists (select 1 from avisos where tipo = 'propuesta_cliente' and asunto like '%Sin Correo%') then raise exception 'FALLA: envió sin contacto'; end if;
  if not exists (select 1 from avisos where tipo = 'propuesta_no_enviada' and perfil_id = '00000000-0000-0000-0000-000000000002' and texto like '%no tiene gerente%') then
    raise exception 'FALLA: aviso al comercial';
  end if;
  if not exists (select 1 from tareas where propuesta_id = p.id and titulo like 'Enviar la propuesta%' and not hecha) then raise exception 'FALLA: tarea de envío'; end if;
  raise notice 'OK: sin correo del contacto, aviso al comercial y tarea de envío';
end $$;

-- 3. El cliente acepta en línea: pasa a Ganada aunque la entidad no tenga camas.
select e.token as tok_envio from propuesta_enlaces e join propuestas p on p.id = e.propuesta_id
  join oportunidades o on o.id = p.oportunidad_id where o.titulo = 'Resp Clínica Envío' and e.activo \gset
select e.token as tok_rechazo from propuesta_enlaces e join propuestas p on p.id = e.propuesta_id
  join oportunidades o on o.id = p.oportunidad_id where o.titulo = 'Resp Clínica Rechazo' and e.activo \gset
set role anon;
set request.jwt.claim.sub = '';
select (propuesta_aceptar(:'tok_envio', 'Ana Gómez', 'Gerente general', true))->>'ok';
reset role;
do $$ begin
  if (select etapa from oportunidades where titulo = 'Resp Clínica Envío') <> 'ganada' then
    raise exception 'FALLA: la aceptación no la pasó a Ganada (%)', (select string_agg(detalle, ' | ') from eventos e join oportunidades o on o.id = e.oportunidad_id where o.titulo = 'Resp Clínica Envío');
  end if;
  if (select estado from entidades where nombre = 'Clínica Envío') <> 'cliente' then raise exception 'FALLA: la entidad sigue como prospecto'; end if;
  if exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Resp Clínica Envío' and t.titulo like 'Pasar a Ganada%') then
    raise exception 'FALLA: dejó tarea de pasar a Ganada';
  end if;
  raise notice 'OK: aceptada en línea → Ganada (sin frenarse por datos faltantes)';
end $$;

-- 4. El cliente rechaza en línea: Perdida con motivo y fecha para volver a intentar.
set paih.prueba_token = :'tok_rechazo';
set role anon;
do $$ declare t text := current_setting('paih.prueba_token'); r jsonb; begin
  begin perform propuesta_rechazar(t, 'Ana Gómez', 'Gerente', 'inventado', ''); raise exception 'FALLA: motivo inventado';
  exception when invalid_parameter_value then null; end;
  begin perform propuesta_rechazar(t, '', 'Gerente', 'presupuesto', ''); raise exception 'FALLA: sin nombre';
  exception when invalid_parameter_value then null; end;
  r := propuesta_rechazar(t, 'Ana Gómez', 'Gerente general', 'presupuesto', 'Este año no alcanza.');
  if not (r->>'ok')::boolean or (r->>'ya')::boolean then raise exception 'FALLA: rechazar %', r; end if;
  r := propuesta_rechazar(t, 'Ana Gómez', 'Gerente general', 'presupuesto', '');
  if not (r->>'ya')::boolean then raise exception 'FALLA: doble rechazo'; end if;
  begin perform propuesta_aceptar(t, 'Ana Gómez', 'Gerente', true); raise exception 'FALLA: aceptó una rechazada';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;
do $$ declare o oportunidades; begin
  select * into o from oportunidades where titulo = 'Resp Clínica Rechazo';
  if o.etapa <> 'perdida' or o.motivo_perdida <> 'presupuesto' then raise exception 'FALLA: no quedó perdida (% %)', o.etapa, o.motivo_perdida; end if;
  if o.reactivar_en is null or o.reactivar_en < current_date + 150 then raise exception 'FALLA: volver a intentar %', o.reactivar_en; end if;
  if o.comentario_perdida not like '%Este año no alcanza.%' then raise exception 'FALLA: comentario %', o.comentario_perdida; end if;
  if (select estado_cliente from propuestas where oportunidad_id = o.id) <> 'no_aceptada' then raise exception 'FALLA: estado de la propuesta'; end if;
  if exists (select 1 from tareas where oportunidad_id = o.id and not hecha and titulo like '%seguimiento%') then raise exception 'FALLA: seguimientos abiertos'; end if;
  if not exists (select 1 from avisos where tipo = 'propuesta_rechazada' and perfil_id = '00000000-0000-0000-0000-000000000002') then raise exception 'FALLA: aviso de rechazo'; end if;
  if (select rechazada_motivo from propuesta_enlaces e join propuestas p on p.id = e.propuesta_id where p.oportunidad_id = o.id and e.activo) <> 'presupuesto' then
    raise exception 'FALLA: rechazo en el enlace';
  end if;
  raise notice 'OK: rechazada en línea → Perdida con motivo y reactivación';
end $$;

-- 5. El comercial marca «No aceptada» con motivo: Perdida.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select estado_cliente from cliente_no_acepto((select p.id from propuestas p join oportunidades o on o.id = p.oportunidad_id where o.titulo = 'Resp Clínica Manual'),
  'otro_proveedor', 'Se fueron con otro', 'Competidor X');
reset role;
do $$ declare o oportunidades; begin
  select * into o from oportunidades where titulo = 'Resp Clínica Manual';
  if o.etapa <> 'perdida' or o.motivo_perdida <> 'otro_proveedor' or o.competidor <> 'Competidor X' then
    raise exception 'FALLA: no aceptada manual (% % %)', o.etapa, o.motivo_perdida, o.competidor;
  end if;
  raise notice 'OK: «No aceptada» del comercial → Perdida';
end $$;

-- 6. Marcar «Aceptada» a mano tampoco se frena por datos faltantes.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select estado_cliente from estado_cliente_propuesta((select p.id from propuestas p join oportunidades o on o.id = p.oportunidad_id where o.titulo = 'Resp Clínica Sin Correo'), 'enviada');
select estado_cliente from estado_cliente_propuesta((select p.id from propuestas p join oportunidades o on o.id = p.oportunidad_id where o.titulo = 'Resp Clínica Sin Correo'), 'aceptada');
reset role;
do $$ begin
  if (select etapa from oportunidades where titulo = 'Resp Clínica Sin Correo') <> 'ganada' then raise exception 'FALLA: aceptada a mano no pasó a Ganada'; end if;
  -- Pero el avance normal (sin respuesta del cliente) sigue exigiendo los datos.
  if (select count(*) from eventos e join oportunidades o on o.id = e.oportunidad_id
      where o.titulo = 'Resp Clínica Sin Correo' and e.detalle like 'La oportunidad sigue en su etapa:%camas%') <> 1 then
    raise exception 'FALLA: el envío debía respetar la regla de camas';
  end if;
  raise notice 'OK: «Aceptada» a mano → Ganada; el avance normal sigue pidiendo datos';
end $$;

-- 7. Con el envío automático apagado no sale nada.
update configuracion set envio_auto_propuesta = false where id = 1;
update entidades set camas = 50 where nombre = 'Clínica Apagado';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select count(*) from (select enviar_propuesta(o.id, null, '{"ent":{},"users":[],"rates":{"vigencia_dias":30}}',
    '{"paquete":"Esencial","usuarios":7,"implementacion":4000000,"mensual":900000,"primer_anio":14800000,"iva":false}')
  from oportunidades o where o.titulo = 'Resp Clínica Apagado') x;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select count(*) from (select revisar_propuesta(p.id, true, '') from propuestas p join oportunidades o on o.id = p.oportunidad_id
  where o.titulo = 'Resp Clínica Apagado' and p.estado = 'pendiente') x;
reset role;
do $$ begin
  if exists (select 1 from avisos where tipo in ('propuesta_cliente', 'propuesta_no_enviada') and asunto like '%Apagado%') then raise exception 'FALLA: envió apagado'; end if;
  if (select estado_cliente from propuestas p join oportunidades o on o.id = p.oportunidad_id where o.titulo = 'Resp Clínica Apagado') <> 'sin_enviar' then
    raise exception 'FALLA: apagado marcó enviada';
  end if;
  raise notice 'OK: apagado, no envía';
end $$;

-- 7b. Aprobación automática: también sale el correo.
reset role;
set request.jwt.claim.sub = '';
update configuracion set envio_auto_propuesta = true, aprobacion_automatica = true, limite_descuento = 5,
  tarifas = '{"mes_esencial": 800000, "impl_esencial": 3000000, "desc_anual": 10, "desc_piloto": 20, "vigencia_dias": 30}' where id = 1;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into entidades (nombre, nit, ciudad, departamento, municipio_codigo, camas) values ('Clínica Auto', '901600006-1', 'Montería', 'Córdoba', '23001', 40);
insert into contactos (entidad_id, nombre, cargo, correo, es_gerente, rol_compra)
select id, 'Luis Auto', 'Gerente', 'luis@clinicaauto.co', true, 'gerente' from entidades where nombre = 'Clínica Auto';
insert into oportunidades (entidad_id, titulo, etapa) select id, 'Resp Clínica Auto', 'demo' from entidades where nombre = 'Clínica Auto';
select count(*) from (select enviar_propuesta(o.id, null,
  '{"ent":{"desc-esp":"0"},"users":[],"rates":{"mes_esencial":800000,"impl_esencial":3000000,"desc_anual":10,"desc_piloto":20,"vigencia_dias":30}}',
  '{"paquete":"Esencial","usuarios":5,"implementacion":3000000,"mensual":720000,"primer_anio":11640000,"iva":false}')
  from oportunidades o where o.titulo = 'Resp Clínica Auto') x;
reset role;
do $$ declare p propuestas; begin
  select p2.* into p from propuestas p2 join oportunidades o on o.id = p2.oportunidad_id where o.titulo = 'Resp Clínica Auto';
  if p.estado <> 'aprobada' or not p.auto_aprobada then raise exception 'FALLA: no se aprobó sola'; end if;
  if not exists (select 1 from avisos where tipo = 'propuesta_cliente' and correo = 'luis@clinicaauto.co') then raise exception 'FALLA: la automática no envió'; end if;
  if p.estado_cliente <> 'enviada' then raise exception 'FALLA: automática sin marcar enviada'; end if;
  if exists (select 1 from tareas where propuesta_id = p.id and titulo like 'Enviar la propuesta%' and not hecha) then raise exception 'FALLA: tarea de envío abierta (automática)'; end if;
  raise notice 'OK: aprobada automáticamente y enviada al gerente';
end $$;
update configuracion set aprobacion_automatica = false where id = 1;

-- 8. Variables de plantilla y formatos.
do $$ begin
  if llenar_variables('Hola {{ gerente }}, {{desconocida}}fin', '{"gerente":"Ana"}') <> 'Hola Ana, fin' then raise exception 'FALLA: llenar_variables'; end if;
  if pesos_texto(1234567) <> '$ 1.234.567' then raise exception 'FALLA: pesos %', pesos_texto(1234567); end if;
  if fecha_texto('2027-01-15') <> '15 de enero de 2027' then raise exception 'FALLA: fecha %', fecha_texto('2027-01-15'); end if;
  raise notice 'OK: variables y formatos';
end $$;

reset role;
update configuracion set envio_auto_propuesta = true, exigir_gerente_correo = true, remitente_avisos = 'CRM PAIH <onboarding@resend.dev>', url_crm = '' where id = 1;
delete from avisos;
do $$ begin raise notice 'PROPUESTA RESPUESTA CLIENTE OK'; end $$;
