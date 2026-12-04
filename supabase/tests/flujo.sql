-- Prueba del flujo completo. Correr después de stub_supabase.sql y la migración.
\set ON_ERROR_STOP on
insert into auth.users (id, email, raw_user_meta_data, invited_at) values
 ('00000000-0000-0000-0000-000000000001','admin@paih.co','{"nombre":"Nicolás"}', now()),
 ('00000000-0000-0000-0000-000000000002','vendedor@paih.co','{}', now()),
 ('00000000-0000-0000-0000-000000000003','director@paih.co','{}', now());
update perfiles set rol='director' where id='00000000-0000-0000-0000-000000000003';
select nombre, rol from perfiles order by correo;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into entidades (nombre, nit, ciudad, departamento, municipio_codigo, camas) values ('Clínica Prueba','900123456-8','Santiago de Cali','Valle del Cauca','76001', 40);
insert into contactos (entidad_id, nombre, cargo, correo, es_gerente, rol_compra) select id,'Dra. Gerente','Gerente general','gerente@clinicaprueba.co',true,'gerente' from entidades;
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
-- Embudo: solo avanza; perdida desde cualquier etapa; ganada y perdida son finales
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into oportunidades (entidad_id, titulo, etapa) select id, 'Embudo', 'demo' from entidades limit 1;
update oportunidades set etapa = 'negociacion' where titulo = 'Embudo';
do $$ begin update oportunidades set etapa = 'contacto' where titulo = 'Embudo'; raise exception 'debió fallar';
exception when check_violation then raise notice 'OK: no retrocede (%)', sqlerrm; end $$;
update oportunidades set etapa = 'perdida', motivo_perdida = 'precio' where titulo = 'Embudo';
do $$ begin update oportunidades set etapa = 'negociacion' where titulo = 'Embudo'; raise exception 'debió fallar';
exception when check_violation then raise notice 'OK: perdida es final (%)', sqlerrm; end $$;
do $$ begin update oportunidades set etapa = 'perdida' where titulo = 'Tableros ciclo de ingreso'; raise exception 'debió fallar';
exception when check_violation then raise notice 'OK: ganada es final'; end $$;
-- El vendedor no puede corregir; el director sí, con motivo
do $$ begin perform corregir_etapa((select id from oportunidades where titulo = 'Embudo'), 'demo', 'error'); raise exception 'debió fallar';
exception when insufficient_privilege then raise notice 'OK: vendedor no corrige'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin perform corregir_etapa((select id from oportunidades where titulo = 'Embudo'), 'demo', ' '); raise exception 'debió fallar';
exception when check_violation then raise notice 'OK: pide motivo'; end $$;
select etapa, motivo_perdida from corregir_etapa((select id from oportunidades where titulo = 'Embudo'), 'demo', 'El cliente retomó la conversación');
select detalle from eventos where oportunidad_id = (select id from oportunidades where titulo = 'Embudo') order by creado_en desc limit 2;
-- Tras la corrección, el bloqueo sigue para los demás cambios
do $$ begin update oportunidades set etapa = 'prospecto' where titulo = 'Embudo'; raise exception 'debió fallar';
exception when check_violation then raise notice 'OK: sigue sin retroceder'; end $$;
reset role;
-- Versión aprobada: no se modifica; una versión nueva sí se puede enviar
-- Las políticas ya impiden escribir directo; aquí se prueba el trigger con un usuario conectado
-- pero sin pasar por las políticas (como lo haría una función con privilegios).
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin update propuesta_versiones set valor_mensual = 1 where estado = 'aprobada'; raise exception 'debió fallar';
exception when insufficient_privilege then raise notice 'OK: versión aprobada intacta (%)', sqlerrm; end $$;
do $$ begin update propuestas set valor_mensual = 1 where estado = 'aprobada'; raise exception 'debió fallar';
exception when insufficient_privilege then raise notice 'OK: propuesta aprobada intacta'; end $$;
do $$ begin delete from propuesta_versiones where estado = 'aprobada'; raise exception 'debió fallar';
exception when insufficient_privilege then raise notice 'OK: versión aprobada no se borra'; end $$;
set role authenticated;
select numero, version, estado from enviar_propuesta((select oportunidad_id from propuestas where estado = 'aprobada' limit 1),
  (select id from propuestas where estado = 'aprobada' limit 1), '{"rates":{}}', '{"paquete":"Profesional","mensual":1600000}');
select version, estado, valor_mensual from propuesta_versiones
  where propuesta_id = (select id from propuestas where version = 3) order by version;
reset role;
-- Responsable: el comercial queda como responsable de lo que crea y no reasigna; el director sí
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into oportunidades (entidad_id, titulo, responsable_id)
  select id, 'Responsable', '00000000-0000-0000-0000-000000000003' from entidades limit 1;
select responsable_id = auth.uid() as queda_el_comercial from oportunidades where titulo = 'Responsable';
do $$ begin update oportunidades set responsable_id = '00000000-0000-0000-0000-000000000003' where titulo = 'Responsable'; raise exception 'debió fallar';
exception when insufficient_privilege then raise notice 'OK: comercial no reasigna'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
update oportunidades set responsable_id = '00000000-0000-0000-0000-000000000002' where titulo = 'Responsable';
insert into oportunidades (entidad_id, titulo) select id, 'Del director' from entidades limit 1;
select titulo, responsable_id from oportunidades where titulo in ('Responsable', 'Del director') order by titulo;
reset role;
-- Nombre completo: se exige nombre y apellido, y cargo
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform actualizar_mi_perfil('vendedor', 'Comercial'); raise exception 'debió fallar';
exception when check_violation then raise notice 'OK: pide nombre completo'; end $$;
do $$ begin perform actualizar_mi_perfil('Laura Gómez', ' '); raise exception 'debió fallar';
exception when check_violation then raise notice 'OK: pide cargo'; end $$;
select actualizar_mi_perfil('  Laura   Gómez ', 'Ejecutiva comercial');
select nombre, cargo from perfiles where id = auth.uid();
reset role;
\echo PRUEBAS OK
