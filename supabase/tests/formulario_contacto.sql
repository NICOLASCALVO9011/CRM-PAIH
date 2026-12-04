-- Pruebas de la respuesta automática y el origen de las solicitudes. Correr con 20261227000000_formulario_contacto.sql aplicada.
\set ON_ERROR_STOP on
reset role;
-- El administrador atiende las solicitudes nuevas; tiene nombre y cargo para la firma.
update perfiles set cargo = 'Director comercial' where id = '00000000-0000-0000-0000-000000000001';
update configuracion set avisos_activos = true, respuesta_contacto = true, remitente_avisos = 'CRM PAIH <onboarding@resend.dev>' where id = 1;

-- 1. Con el remitente de prueba de Resend no se escribe al prospecto (Resend lo rechazaría).
set role anon;
reset request.jwt.claim.sub;
select registrar_solicitud_contacto('{"nombre":"Laura Gómez","cargo":"Gerente","entidad":"Clínica Origen Uno","correo":"laura@origenuno.co","autoriza_datos":true,"utm_source":"linkedin","utm_medium":"social","utm_campaign":"lanzamiento-2027","pagina":"https://paih.co/tableros"}', 'clave-del-formulario-de-prueba-123') is not null;
reset role;
do $$ declare s solicitudes_contacto; begin
  select * into s from solicitudes_contacto where entidad = 'Clínica Origen Uno';
  if s.utm_source <> 'linkedin' or s.utm_campaign <> 'lanzamiento-2027' or s.pagina <> 'https://paih.co/tableros' then raise exception 'FALLA: origen %', row_to_json(s); end if;
  if exists (select 1 from avisos where tipo = 'respuesta_contacto' and correo = 'laura@origenuno.co') then raise exception 'FALLA: respondió con el remitente de prueba'; end if;
  if not exists (select 1 from eventos where detalle like '%Llegó por: lanzamiento-2027 · linkedin · social%') then raise exception 'FALLA: la nota no dice el origen'; end if;
  if not exists (select 1 from avisos where tipo = 'solicitud_contacto' and texto like '%Llegó por: lanzamiento-2027%') then raise exception 'FALLA: el aviso no dice el origen'; end if;
  raise notice 'OK: guarda el origen; sin dominio propio no responde';
end $$;

-- 2. Con dominio propio: respuesta al prospecto con sus datos y «responder a» el comercial.
update configuracion set remitente_avisos = 'PAIH <avisos@paih.co>' where id = 1;
set role anon;
select registrar_solicitud_contacto('{"nombre":"Carlos Pérez Rojas","entidad":"Hospital Origen Dos","correo":"carlos@origendos.co","autoriza_datos":true}', 'clave-del-formulario-de-prueba-123') is not null;
reset role;
do $$ declare a avisos; begin
  select * into a from avisos where tipo = 'respuesta_contacto' and correo = 'carlos@origendos.co';
  if a.id is null then raise exception 'FALLA: no respondió'; end if;
  if a.texto not like 'Hola, Carlos:%' or a.texto not like '%Hospital Origen Dos%' or a.texto not like '%Director comercial de PAIH%' then raise exception 'FALLA: texto %', a.texto; end if;
  if a.texto like '%{{%' or a.asunto like '%{{%' then raise exception 'FALLA: quedaron variables'; end if;
  if a.texto like '%Abrir el CRM%' then raise exception 'FALLA: el prospecto no debe ver el enlace del CRM'; end if;
  if a.responder_a <> 'admin@paih.co' or a.perfil_id is not null then raise exception 'FALLA: responder a %', a.responder_a; end if;
  if exists (select 1 from solicitudes_por_origen where entidad = 'Hospital Origen Dos' and (campania <> 'Sin campaña' or fuente <> 'Directo')) then
    raise exception 'FALLA: origen directo';
  end if;
  raise notice 'OK: respuesta automática al prospecto';
end $$;

-- 3. Al enviar, Resend recibe reply_to con el correo del comercial.
insert into vault.decrypted_secrets values ('resend_api_key', 're_prueba_123');
do $$ declare k int; begin loop k := procesar_avisos(); exit when k < 20; end loop; end $$;
do $$ begin
  if not exists (select 1 from net.enviados where body->'to'->>0 = 'carlos@origendos.co' and body->>'reply_to' = 'admin@paih.co') then
    raise exception 'FALLA: reply_to';
  end if;
  raise notice 'OK: las respuestas le llegan al comercial';
end $$;
delete from vault.decrypted_secrets where name = 'resend_api_key';

-- 4. Sin correo o con la respuesta apagada no se responde.
update configuracion set respuesta_contacto = false where id = 1;
set role anon;
select registrar_solicitud_contacto('{"nombre":"Marta","entidad":"IPS Origen Tres","correo":"marta@origentres.co","autoriza_datos":true}', 'clave-del-formulario-de-prueba-123') is not null;
reset role;
do $$ begin
  if exists (select 1 from avisos where tipo = 'respuesta_contacto' and correo = 'marta@origentres.co') then raise exception 'FALLA: respondió apagada'; end if;
  raise notice 'OK: se puede apagar';
end $$;
update configuracion set respuesta_contacto = true where id = 1;

-- 5. El equipo ve las solicitudes por origen; anónimos no.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if (select count(*) from solicitudes_por_origen where campania = 'lanzamiento-2027') <> 1 then raise exception 'FALLA: vista'; end if;
  raise notice 'OK: solicitudes por origen';
end $$;
reset role;
set role anon;
do $$ begin perform 1 from solicitudes_por_origen; raise exception 'FALLA: anon ve la vista';
exception when insufficient_privilege then raise notice 'OK: anon no ve la vista'; end $$;
reset role;
update configuracion set remitente_avisos = 'CRM PAIH <onboarding@resend.dev>' where id = 1;
select 'FORMULARIO OK';
