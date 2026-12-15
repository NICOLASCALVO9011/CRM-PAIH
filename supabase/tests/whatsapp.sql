-- Pruebas de WhatsApp. Correr con 20270215000000_whatsapp.sql aplicada (después de auditoria.sql).
-- Usuarios de flujo.sql: ...001 administrador, ...002 vendedor, ...003 gerente comercial. Aquí se suma ...009, otro vendedor.
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
delete from avisos;
insert into auth.users (id, email, raw_user_meta_data, invited_at) values
  ('00000000-0000-0000-0000-000000000009', 'vendedora-wa@paih.co', '{"nombre":"Otra Vendedora"}', now());

-- Firma como la hace Meta, con el secreto de la app.
create or replace function pg_temp.firma(p text) returns text language sql as $$
  select 'sha256=' || encode(extensions.hmac(convert_to(p, 'UTF8'), convert_to('secreto-de-la-app-meta-123456', 'UTF8'), 'sha256'), 'hex') $$;
create or replace function pg_temp.envolver(p_valor jsonb) returns text language sql as $$
  select jsonb_build_object('object', 'whatsapp_business_account', 'entry', jsonb_build_array(
    jsonb_build_object('id', '1', 'changes', jsonb_build_array(jsonb_build_object('field', 'messages', 'value', p_valor)))))::text $$;
create or replace function pg_temp.entrante(p_de text, p_id text, p_texto text, p_nombre text default 'Cliente') returns text language sql as $$
  select pg_temp.envolver(jsonb_build_object('messaging_product', 'whatsapp',
    'contacts', jsonb_build_array(jsonb_build_object('wa_id', p_de, 'profile', jsonb_build_object('name', p_nombre))),
    'messages', jsonb_build_array(jsonb_build_object('from', p_de, 'id', p_id, 'timestamp', '1', 'type', 'text',
                                                     'text', jsonb_build_object('body', p_texto))))) $$;
create or replace function pg_temp.estado(p_id text, p_estado text) returns text language sql as $$
  select pg_temp.envolver(jsonb_build_object('statuses', jsonb_build_array(
    jsonb_build_object('id', p_id, 'status', p_estado, 'recipient_id', '573157770001')))) $$;
grant execute on all functions in schema pg_temp to anon, authenticated;
grant usage on schema extensions to anon, authenticated; -- como en Supabase

-- 1. Números
do $$ begin
  if numero_whatsapp('315 777 0001') <> '573157770001' or numero_whatsapp('+57 315-777-0001') <> '573157770001'
     or numero_whatsapp('(602) 555 1234 / 3157770001') <> '573157770001' or numero_whatsapp('6025551234') is not null
     or numero_whatsapp('+1 305 555 1234') <> '13055551234' or numero_whatsapp('') is not null then
    raise exception 'FALLA: números';
  end if;
  if not 'whatsapp' = any (permisos_validos()) or not 'asistente' = any (permisos_validos()) then raise exception 'FALLA: permisos'; end if;
  raise notice 'OK: números de WhatsApp y permiso';
end $$;

-- 2. Claves: solo el administrador las guarda; nadie las lee.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin perform whatsapp_guardar_clave('whatsapp_token', 'EAAG-token-largo-de-prueba-1234567890'); raise exception 'FALLA: el gerente guardó la clave';
exception when insufficient_privilege then raise notice 'OK: solo el administrador guarda claves'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select whatsapp_guardar_clave('whatsapp_token', 'EAAG-token-largo-de-prueba-1234567890');
select whatsapp_guardar_clave('whatsapp_app_secret', 'secreto-de-la-app-meta-123456');
do $$ begin perform whatsapp_guardar_clave('whatsapp_token', 'corta'); raise exception 'FALLA: clave corta';
exception when invalid_parameter_value then raise notice 'OK: clave incompleta rechazada'; end $$;
do $$ begin perform whatsapp_secreto('whatsapp_token'); raise exception 'FALLA: leyó la clave';
exception when insufficient_privilege then raise notice 'OK: las claves no se leen por la API'; end $$;
create temp table t_vt as select whatsapp_token_verificacion() as tok;
grant all on t_vt to anon, authenticated;
do $$ begin
  if (select tok from t_vt) !~ '^paih_[a-f0-9]{36}$' or whatsapp_token_verificacion() <> (select tok from t_vt) then raise exception 'FALLA: token de verificación'; end if;
end $$;
update configuracion set whatsapp_numero_id = '1234567890', whatsapp_activo = true where id = 1;
-- Todos con «ver todo» apagado para el vendedor (por defecto), y el vendedor recibe avisos por WhatsApp.
reset role;
update permisos_rol set permitido = false where rol = 'comercial' and permiso = 'ver_todo';
update permisos_rol set permitido = true where rol = 'comercial' and permiso = 'whatsapp';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select actualizar_mi_whatsapp('310 000 0002', true);
do $$ begin perform actualizar_mi_whatsapp('123', true); raise exception 'FALLA: celular inválido';
exception when invalid_parameter_value then raise notice 'OK: celular del equipo validado'; end $$;

-- 3. Plantillas: solo gerencia; variables coherentes.
do $$ begin
  insert into whatsapp_plantillas (nombre, titulo, cuerpo, variables) values ('x', 'X', 'Hola {{1}} ya', array['gerente']);
  raise exception 'FALLA: el vendedor creó plantilla';
exception when insufficient_privilege then raise notice 'OK: el vendedor no edita plantillas'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  insert into whatsapp_plantillas (nombre, titulo, cuerpo, variables) values ('mal', 'Mal', 'Hola {{1}} y {{2}} ya', array['gerente']);
  raise exception 'FALLA: variables';
exception when invalid_parameter_value then raise notice 'OK: variables deben coincidir'; end $$;
do $$ begin
  insert into whatsapp_plantillas (nombre, titulo, cuerpo, variables) values ('mal2', 'Mal', 'Hola {{1}}', array['gerente']);
  raise exception 'FALLA: termina en variable';
exception when invalid_parameter_value then raise notice 'OK: no termina en variable'; end $$;
update whatsapp_plantillas set activa = true;

-- 4. Envío de una plantilla a un contacto
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into entidades (nombre, nit, ciudad, departamento, municipio_codigo, camas) values ('Clínica WhatsApp', '901777888-2', 'Santiago de Cali', 'Valle del Cauca', '76001', 50);
insert into contactos (entidad_id, nombre, cargo, correo, telefono, es_gerente, rol_compra)
  select id, 'Dra. Wendy Ortiz', 'Gerente', 'wendy@clinicaw.co', '315 777 0001', true, 'gerente' from entidades where nombre = 'Clínica WhatsApp';
insert into oportunidades (entidad_id, titulo, etapa) select id, 'Tableros WhatsApp', 'demo' from entidades where nombre = 'Clínica WhatsApp';
create temp table t_ids as select
  (select id from whatsapp_plantillas where nombre = 'confirmar_reunion') as pl,
  (select id from contactos where nombre = 'Dra. Wendy Ortiz') as ct,
  (select id from oportunidades where titulo = 'Tableros WhatsApp') as op;
grant all on t_ids to anon, authenticated;
do $$ begin
  perform whatsapp_enviar_plantilla((select pl from t_ids), array['Wendy', 'Juan', 'Clínica WhatsApp'], (select ct from t_ids), (select op from t_ids));
  raise exception 'FALLA: envió sin autorización';
exception when invalid_parameter_value then raise notice 'OK: pide la autorización del contacto'; end $$;
do $$ begin
  perform whatsapp_enviar_plantilla((select pl from t_ids), array['Wendy', ''], (select ct from t_ids), (select op from t_ids), null, true);
  raise exception 'FALLA: datos incompletos';
exception when invalid_parameter_value then raise notice 'OK: exige todos los datos'; end $$;
select whatsapp_enviar_plantilla((select pl from t_ids), array['Wendy', E'Juan\nPérez', 'Clínica WhatsApp'], (select ct from t_ids), (select op from t_ids), null, true);
reset role;
do $$
declare
  e record;
  m record;
begin
  select * into e from net.enviados order by id desc limit 1;
  select * into m from whatsapp_mensajes where tipo = 'plantilla' order by creado_en desc limit 1;
  if e.url <> 'https://graph.facebook.com/v26.0/1234567890/messages' then raise exception 'FALLA: url %', e.url; end if;
  if e.headers ->> 'Authorization' <> 'Bearer EAAG-token-largo-de-prueba-1234567890' then raise exception 'FALLA: token'; end if;
  if e.body -> 'template' ->> 'name' <> 'confirmar_reunion' or e.body ->> 'to' <> '573157770001'
     or e.body -> 'template' -> 'components' -> 0 -> 'parameters' -> 1 ->> 'text' <> 'Juan Pérez' then
    raise exception 'FALLA: cuerpo %', e.body;
  end if;
  if m.estado <> 'enviando' or m.texto not like 'Buen día Wendy. Le escribe Juan Pérez de PAIH para confirmar nuestra reunión con Clínica WhatsApp.%'
     or m.responsable_id <> '00000000-0000-0000-0000-000000000002' then raise exception 'FALLA: mensaje %', m; end if;
  if not (select whatsapp_autoriza and whatsapp_autoriza_por = '00000000-0000-0000-0000-000000000002' from contactos where nombre = 'Dra. Wendy Ortiz') then
    raise exception 'FALLA: autorización sin sello';
  end if;
  -- Meta responde con el id del mensaje.
  insert into net._http_response (id, status_code, content) values (e.id, 200, '{"messages":[{"id":"wamid.SALIENTE1"}]}');
  perform procesar_whatsapp();
  if (select estado || wa_id from whatsapp_mensajes where id = m.id) <> 'enviadowamid.SALIENTE1' then raise exception 'FALLA: respuesta de Meta'; end if;
  raise notice 'OK: plantilla enviada a Meta con token del Vault, datos limpios y autorización sellada';
end $$;

-- 5. Webhook: firma, estados y mensajes entrantes
set role anon;
set request.jwt.claim.sub = '';
do $$ begin
  if registrar_whatsapp_webhook(pg_temp.estado('wamid.SALIENTE1', 'delivered'), 'sha256=00') <> -1 then raise exception 'FALLA: firma'; end if;
  raise notice 'OK: sin firma válida no entra nada';
end $$;
do $$ begin
  if not whatsapp_verificar_suscripcion((select tok from t_vt)) or whatsapp_verificar_suscripcion('otro-token-cualquiera-123') then
    raise exception 'FALLA: verificación';
  end if;
end $$;
select registrar_whatsapp_webhook(pg_temp.estado('wamid.SALIENTE1', 'read'), pg_temp.firma(pg_temp.estado('wamid.SALIENTE1', 'read')));
select registrar_whatsapp_webhook(pg_temp.estado('wamid.SALIENTE1', 'delivered'), pg_temp.firma(pg_temp.estado('wamid.SALIENTE1', 'delivered')));
select registrar_whatsapp_webhook(pg_temp.entrante('573157770001', 'wamid.E1', 'Sí, confirmo el jueves'), pg_temp.firma(pg_temp.entrante('573157770001', 'wamid.E1', 'Sí, confirmo el jueves')));
-- Repetido (Meta reintenta): no se duplica.
select registrar_whatsapp_webhook(pg_temp.entrante('573157770001', 'wamid.E1', 'Sí, confirmo el jueves'), pg_temp.firma(pg_temp.entrante('573157770001', 'wamid.E1', 'Sí, confirmo el jueves')));
-- Un número desconocido y alguien del equipo.
select registrar_whatsapp_webhook(pg_temp.entrante('573209990000', 'wamid.E2', 'Hola, quiero información', 'Pedro Desconocido'),
                                  pg_temp.firma(pg_temp.entrante('573209990000', 'wamid.E2', 'Hola, quiero información', 'Pedro Desconocido')));
select registrar_whatsapp_webhook(pg_temp.entrante('573100000002', 'wamid.E3', 'Ok, gracias'), pg_temp.firma(pg_temp.entrante('573100000002', 'wamid.E3', 'Ok, gracias')));
reset role;
do $$ begin
  if (select estado from whatsapp_mensajes where wa_id = 'wamid.SALIENTE1') <> 'leido' then raise exception 'FALLA: el estado retrocedió'; end if;
  if (select count(*) from whatsapp_mensajes where wa_id = 'wamid.E1') <> 1 then raise exception 'FALLA: duplicado'; end if;
  if not exists (select 1 from whatsapp_mensajes m join contactos c on c.id = m.contacto_id join oportunidades o on o.id = m.oportunidad_id
                 where m.wa_id = 'wamid.E1' and c.nombre = 'Dra. Wendy Ortiz' and o.titulo = 'Tableros WhatsApp'
                   and m.responsable_id = '00000000-0000-0000-0000-000000000002') then
    raise exception 'FALLA: no ligó el mensaje';
  end if;
  if (select count(*) from avisos where tipo = 'whatsapp_entrante' and perfil_id = '00000000-0000-0000-0000-000000000002') <> 1 then
    raise exception 'FALLA: aviso al responsable';
  end if;
  -- El aviso también sale por WhatsApp al vendedor, con la plantilla de avisos.
  if not exists (select 1 from whatsapp_mensajes where tipo = 'aviso' and telefono = '573100000002' and plantilla = 'aviso_crm'
                 and parametros ->> 1 like 'WhatsApp de Dra. Wendy Ortiz%') then
    raise exception 'FALLA: aviso por WhatsApp al equipo';
  end if;
  if (select responsable_id from whatsapp_mensajes where wa_id = 'wamid.E2') is null then raise exception 'FALLA: desconocido sin responsable'; end if;
  if exists (select 1 from avisos where texto like '%Ok, gracias%') then raise exception 'FALLA: avisó por un mensaje del equipo'; end if;
  if (select ultimo_webhook from whatsapp_estado) is null or (select webhooks_rechazados from whatsapp_estado) < 1 then raise exception 'FALLA: estado del webhook'; end if;
  raise notice 'OK: webhook guarda estados sin retroceder, liga al contacto y avisa al responsable';
end $$;

-- 6. Conversaciones: cada quien ve lo suyo; responder solo dentro de 24 horas.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if not exists (select 1 from whatsapp_conversaciones where telefono = '573157770001' and contacto = 'Dra. Wendy Ortiz' and ventana_abierta and sin_leer = 1) then
    raise exception 'FALLA: conversación';
  end if;
  if exists (select 1 from whatsapp_conversaciones where telefono = '573100000002') then raise exception 'FALLA: el aviso aparece como conversación'; end if;
end $$;
select whatsapp_responder('573157770001', 'Perfecto, nos vemos el jueves a las 10.');
select whatsapp_marcar_leido('573157770001');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000009';
do $$ begin
  if exists (select 1 from whatsapp_mensajes where telefono = '573157770001') then raise exception 'FALLA: otro vendedor ve la conversación'; end if;
  perform whatsapp_responder('573157770001', 'Hola'); raise exception 'FALLA: otro vendedor respondió';
exception when insufficient_privilege then raise notice 'OK: otro vendedor no ve ni responde la conversación'; end $$;
do $$ begin insert into whatsapp_mensajes (direccion, tipo, telefono, texto) values ('saliente', 'texto', '573157770001', 'x');
  raise exception 'FALLA: escribió directo';
exception when insufficient_privilege then raise notice 'OK: nadie escribe mensajes directo'; end $$;
reset role;
update whatsapp_mensajes set creado_en = now() - interval '25 hours' where wa_id = 'wamid.E1';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform whatsapp_responder('573157770001', 'Hola de nuevo'); raise exception 'FALLA: respondió fuera de las 24 horas';
exception when invalid_parameter_value then raise notice 'OK: fuera de 24 horas pide plantilla'; end $$;
reset role;

-- 7. Errores de Meta explicados; sin WhatsApp encendido no se envía.
do $$
declare v_id bigint;
begin
  select request_id into v_id from whatsapp_mensajes where texto = 'Perfecto, nos vemos el jueves a las 10.';
  insert into net._http_response (id, status_code, content) values (v_id, 400, '{"error":{"code":131047,"message":"Re-engagement message"}}');
  perform procesar_whatsapp();
  if (select estado || ' ' || error from whatsapp_mensajes where request_id = v_id) not like 'error Pasaron más de 24 horas%' then raise exception 'FALLA: error explicado'; end if;
  update configuracion set whatsapp_activo = false where id = 1;
  raise notice 'OK: errores de Meta en español';
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  perform whatsapp_enviar_plantilla((select pl from t_ids), array['Wendy', 'Juan', 'Clínica WhatsApp'], (select ct from t_ids), (select op from t_ids));
  raise exception 'FALLA: envió apagado';
exception when invalid_parameter_value then raise notice 'OK: apagado no envía'; end $$;
do $$ begin perform estado_whatsapp(); raise exception 'FALLA: vendedor ve diagnóstico';
exception when insufficient_privilege then raise notice 'OK: diagnóstico solo para gerencia'; end $$;
reset role;

-- 8. Auditoría y bitácora
do $$ begin
  if not exists (select 1 from auditoria where tabla = 'whatsapp_plantillas' and operacion = 'cambiar') then raise exception 'FALLA: auditoría de plantillas'; end if;
  if not exists (select 1 from auditoria where tabla = 'vault' and registro_id = 'whatsapp_token') then raise exception 'FALLA: auditoría de claves'; end if;
  if exists (select 1 from auditoria where cambios::text like '%EAAG%' or cambios::text like '%secreto-de-la-app%') then raise exception 'FALLA: clave en la auditoría'; end if;
  if not exists (select 1 from bitacora_seguridad where accion = 'clave_whatsapp') then raise exception 'FALLA: bitácora'; end if;
  if not exists (select 1 from auditoria where tabla = 'contactos' and cambios ? 'whatsapp_autoriza') then raise exception 'FALLA: autorización sin auditoría'; end if;
  raise notice 'OK: auditoría sin claves';
end $$;

-- 9. Zernio como proveedor
create or replace function pg_temp.zevento(p_evento text, p_msg jsonb) returns text language sql as $$
  select jsonb_build_object('id', 'evt_' || md5(p_msg::text || p_evento), 'event', p_evento, 'message', p_msg,
    'conversation', jsonb_build_object('id', p_msg ->> 'conversationId'), 'account', jsonb_build_object('accountId', 'acc1'),
    'timestamp', now())::text $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select whatsapp_guardar_clave('zernio_api_key', 'sk_zernio_clave_de_prueba_1234567890');
create temp table t_zs as select zernio_secreto_webhook() as tok;
grant all on t_zs to anon, authenticated;
create or replace function pg_temp.zfirma(p text) returns text language sql as $$
  select encode(extensions.hmac(convert_to(p, 'UTF8'), convert_to((select tok from t_zs), 'UTF8'), 'sha256'), 'hex') $$;
grant execute on all functions in schema pg_temp to anon, authenticated;
update configuracion set whatsapp_proveedor = 'zernio', zernio_cuenta_id = '66b2e19d8c3f5a7e9d0b1c2d', whatsapp_activo = true where id = 1;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select whatsapp_enviar_plantilla((select id from whatsapp_plantillas where nombre = 'seguimiento_propuesta'),
  array['Wendy', 'Juan', 'PAIH-2026-0001', 'Clínica WhatsApp'], (select ct from t_ids), (select op from t_ids));
reset role;
do $$
declare e record;
begin
  select * into e from net.enviados order by id desc limit 1;
  if e.url <> 'https://zernio.com/api/v1/inbox/conversations' or e.headers ->> 'Authorization' <> 'Bearer sk_zernio_clave_de_prueba_1234567890'
     or e.body ->> 'participantId' <> '573157770001' or e.body ->> 'templateName' <> 'seguimiento_propuesta'
     or e.body ->> 'accountId' <> '66b2e19d8c3f5a7e9d0b1c2d' or e.body -> 'templateParams' ->> 2 <> 'PAIH-2026-0001' then
    raise exception 'FALLA: envío por Zernio %', e;
  end if;
  insert into net._http_response (id, status_code, content) values (e.id, 201, '{"success":true,"data":{"conversationId":"conv_1","messageId":"zmsg_1","participantId":"573157770001"}}');
  perform procesar_whatsapp();
  if (select estado || wa_id || conversacion_ext from whatsapp_mensajes where request_id = e.id) <> 'enviadozmsg_1conv_1' then raise exception 'FALLA: respuesta de Zernio'; end if;
  raise notice 'OK: plantilla por Zernio con su clave del Vault';
end $$;
set role anon;
set request.jwt.claim.sub = '';
do $$ begin
  if registrar_zernio_webhook(pg_temp.zevento('message.read', '{"id":"zmsg_1","platform":"whatsapp"}'), 'abc') <> -1 then raise exception 'FALLA: firma Zernio'; end if;
end $$;
select registrar_zernio_webhook(pg_temp.zevento('message.read', '{"id":"zmsg_1","platform":"whatsapp"}'),
                                pg_temp.zfirma(pg_temp.zevento('message.read', '{"id":"zmsg_1","platform":"whatsapp"}')));
create temp table t_zin as select pg_temp.zevento('message.received', jsonb_build_object('id', 'zin_1', 'platformMessageId', 'wamid.Z1',
  'conversationId', 'conv_1', 'platform', 'whatsapp', 'direction', 'incoming', 'text', 'Recibida, la reviso con finanzas',
  'attachments', '[]'::jsonb, 'sender', jsonb_build_object('id', 's1', 'name', 'Wendy', 'phoneNumber', '+573157770001'))) as cuerpo;
grant all on t_zin to anon;
select registrar_zernio_webhook((select cuerpo from t_zin), pg_temp.zfirma((select cuerpo from t_zin)));
reset role;
do $$ begin
  if (select estado from whatsapp_mensajes where wa_id = 'zmsg_1') <> 'leido' then raise exception 'FALLA: estado Zernio'; end if;
  if not exists (select 1 from whatsapp_mensajes where wa_id = 'wamid.Z1' and conversacion_ext = 'conv_1'
                 and contacto_id = (select ct from t_ids) and texto = 'Recibida, la reviso con finanzas') then
    raise exception 'FALLA: entrante Zernio';
  end if;
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select whatsapp_responder('573157770001', 'Gracias Wendy, quedo atento.');
reset role;
do $$
declare e record;
begin
  select * into e from net.enviados order by id desc limit 1;
  if e.url <> 'https://zernio.com/api/v1/inbox/conversations/conv_1/messages' or e.body ->> 'message' <> 'Gracias Wendy, quedo atento.' then
    raise exception 'FALLA: respuesta por Zernio %', e;
  end if;
  insert into net._http_response (id, status_code, content) values (e.id, 401, '{"error":"Unauthorized"}');
  perform procesar_whatsapp();
  if (select error from whatsapp_mensajes where request_id = e.id) <> 'Zernio: Unauthorized' then raise exception 'FALLA: error Zernio'; end if;
  raise notice 'OK: Zernio recibe, responde en la conversación y explica errores';
end $$;
set request.jwt.claim.sub = '';
\echo WHATSAPP OK
