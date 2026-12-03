-- Prueba del flujo completo. Correr después de stub_supabase.sql y la migración.
\set ON_ERROR_STOP on
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-000000000001','admin@paih.co','{"nombre":"Nicolás"}'),
 ('00000000-0000-0000-0000-000000000002','vendedor@paih.co','{}'),
 ('00000000-0000-0000-0000-000000000003','director@paih.co','{}');
update perfiles set rol='director' where id='00000000-0000-0000-0000-000000000003';
select nombre, rol from perfiles order by correo;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into entidades (nombre, nit, ciudad, departamento, municipio_codigo) values ('Clínica Prueba','900123456-8','Santiago de Cali','Valle del Cauca','76001');
insert into contactos (entidad_id, nombre, cargo, es_gerente, rol_compra) select id,'Dra. Gerente','Gerente general',true,'gerente' from entidades;
insert into oportunidades (entidad_id, titulo) select id,'Tableros ciclo de ingreso' from entidades;
select etapa, probabilidad from oportunidades;
update oportunidades set etapa='demo';
select etapa, probabilidad from oportunidades;

-- Vendedor envía propuesta
select numero, version, estado from enviar_propuesta((select id from oportunidades), null,
  '{"ent":{},"users":[],"rates":{"vigencia_dias":30}}', '{"paquete":"Esencial","usuarios":7,"implementacion":4000000,"mensual":900000,"primer_anio":14800000,"iva":false}');
select etapa, valor_mensual, probabilidad from oportunidades;
select estado from entidades;

-- Vendedor no puede aprobar
do $$ begin perform revisar_propuesta((select id from propuestas), true, ''); raise exception 'debió fallar';
exception when insufficient_privilege then raise notice 'OK: vendedor no aprueba'; end $$;
-- Vendedor no puede escribir propuestas directo
do $$ begin update propuestas set estado='aprobada'; if found then raise exception 'debió fallar'; end if; raise notice 'OK: update directo sin filas';
exception when insufficient_privilege then raise notice 'OK: update directo bloqueado'; end $$;
select estado from propuestas;
-- Vendedor no puede cambiarse el rol
do $$ begin update perfiles set rol='admin' where id=auth.uid(); if found then raise exception 'debió fallar'; end if; raise notice 'OK sin filas';
exception when insufficient_privilege then raise notice 'OK: no cambia su rol'; end $$;

-- Director rechaza, vendedor envía v2, director aprueba
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select estado, comentario from revisar_propuesta((select id from propuestas), false, 'Subir descuento');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select numero, version, estado from enviar_propuesta((select id from oportunidades), (select id from propuestas),
  '{"ent":{},"users":[],"rates":{}}', '{"paquete":"Esencial","usuarios":7,"mensual":850000,"primer_anio":14200000}');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select estado from revisar_propuesta((select id from propuestas), true, '');
select version, estado, comentario from propuesta_versiones order by version;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select estado_cliente from estado_cliente_propuesta((select id from propuestas), 'enviada');
select titulo, vence - current_date as dias, hecha, automatica from tareas order by creado_en;
select estado_cliente from estado_cliente_propuesta((select id from propuestas), 'aceptada');
select etapa, probabilidad from oportunidades;
select estado from entidades;
-- Segunda propuesta en otra oportunidad recibe el siguiente consecutivo
insert into oportunidades (entidad_id, titulo) select id,'Ampliación' from entidades;
select numero from enviar_propuesta((select id from oportunidades where titulo='Ampliación'), null, '{}', '{}');
-- Inactividad
reset role;
set session_replication_role = replica;
update oportunidades set actualizado_en = now() - interval '20 days', creado_en = now() - interval '20 days' where titulo='Ampliación';
update eventos set creado_en = now() - interval '20 days';
set session_replication_role = origin;
set role authenticated;
select revisar_inactividad() as tareas_creadas;
select titulo from tareas where not hecha order by titulo;
select detalle from eventos order by creado_en, detalle;
select oportunidad_id is not null, entidad, etapa_nombre, valor_mensual_ponderado from v_embudo order by titulo;
-- Anónimo no ve nada
reset role; set role anon;
do $$ begin perform count(*) from entidades; raise exception 'debió fallar';
exception when insufficient_privilege then raise notice 'OK: anon bloqueado'; end $$;
reset role;
-- Calidad de datos: NIT con formato, sin repetir, y código de municipio de 5 dígitos
do $$ begin insert into entidades (nombre, nit) values ('Duplicada', '900123456-8'); raise exception 'debió fallar';
exception when unique_violation then raise notice 'OK: NIT repetido bloqueado'; end $$;
do $$ begin insert into entidades (nombre, nit) values ('Mal NIT', '900.123'); raise exception 'debió fallar';
exception when check_violation then raise notice 'OK: NIT sin formato bloqueado'; end $$;
do $$ begin insert into entidades (nombre, municipio_codigo) values ('Mal municipio', 'Cali'); raise exception 'debió fallar';
exception when check_violation then raise notice 'OK: municipio sin código bloqueado'; end $$;
do $$ begin if public.dv_nit('800197268') <> 4 or public.dv_nit('899999034') <> 1 then raise exception 'DV mal calculado'; end if; end $$;
\echo PRUEBAS OK
