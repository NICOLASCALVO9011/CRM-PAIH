-- Pruebas de la aprobación automática y el descuento especial. Correr con 20261218000000_aprobacion_automatica.sql aplicada.
\set ON_ERROR_STOP on
reset role;
update configuracion set tarifas = '{"mes_esencial": 800000, "impl_esencial": 3000000, "desc_anual": 10, "desc_piloto": 20, "vigencia_dias": 30}';
update perfiles set activo = true;
delete from avisos;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into oportunidades (entidad_id, titulo) select id, 'Auto' from entidades where nombre = 'Clínica Prueba';

-- 1. Apagada (por defecto): todo va al director.
select numero as n1 from enviar_propuesta((select id from oportunidades where titulo = 'Auto'), null,
  '{"ent":{"desc-esp":"0"},"users":[],"rates":{"mes_esencial":800000,"impl_esencial":3000000,"desc_anual":10,"desc_piloto":20,"vigencia_dias":30}}',
  '{"paquete":"Esencial","usuarios":5,"implementacion":3000000,"mensual":720000,"primer_anio":11640000,"iva":false}') \gset
do $$ begin
  if (select estado from propuestas order by creado_en desc limit 1) <> 'pendiente' then raise exception 'FALLA: aprobó con la regla apagada'; end if;
  if por_que_revisar((select id from propuestas order by creado_en desc limit 1)) <> 'aprobación automática apagada' then raise exception 'FALLA: motivo'; end if;
  raise notice 'OK: apagada, va al director';
end $$;

-- El comercial no puede encender la regla.
update configuracion set aprobacion_automatica = true;
reset role;
do $$ begin
  if (select aprobacion_automatica from configuracion) then raise exception 'FALLA: el comercial la encendió'; end if;
  raise notice 'OK: solo la dirección enciende la aprobación automática';
end $$;
update configuracion set aprobacion_automatica = true, limite_descuento = 5;
delete from avisos;

-- 2. Encendida, tarifas vigentes y descuento dentro del límite: se aprueba sola, sin aviso al director.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into oportunidades (entidad_id, titulo) select id, 'Auto 2' from entidades where nombre = 'Clínica Prueba';
select numero as n2 from enviar_propuesta((select id from oportunidades where titulo = 'Auto 2'), null,
  '{"ent":{"desc-esp":"5"},"users":[],"rates":{"mes_esencial":800000,"impl_esencial":3000000,"desc_anual":10,"desc_piloto":20,"vigencia_dias":30}}',
  '{"paquete":"Esencial","usuarios":5,"implementacion":2850000,"mensual":684000,"primer_anio":11058000,"iva":false}') \gset
reset role;
do $$ declare p propuestas; begin
  select * into p from propuestas where oportunidad_id = (select id from oportunidades where titulo = 'Auto 2');
  if p.estado <> 'aprobada' or not p.auto_aprobada then raise exception 'FALLA: no se aprobó sola (%)', p.estado; end if;
  if p.descuento_especial <> 5 then raise exception 'FALLA: descuento %', p.descuento_especial; end if;
  if (select estado from propuesta_versiones where propuesta_id = p.id) <> 'aprobada' then raise exception 'FALLA: versión'; end if;
  if exists (select 1 from avisos where tipo in ('propuesta_por_aprobar', 'propuesta_revisada')) then raise exception 'FALLA: avisó'; end if;
  if not exists (select 1 from tareas where propuesta_id = p.id and titulo like 'Enviar la propuesta%') then raise exception 'FALLA: sin tarea de envío'; end if;
  if not exists (select 1 from eventos where oportunidad_id = p.oportunidad_id and detalle like '%aprobada automáticamente%5%') then raise exception 'FALLA: historial'; end if;
  raise notice 'OK: aprobada sola con su tarea e historial';
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
-- Y se puede enviar al cliente como cualquier aprobada.
select estado_cliente from estado_cliente_propuesta((select id from propuestas where numero = :'n2'), 'enviada');

-- 3. Descuento por encima del límite: al director, con el motivo.
insert into oportunidades (entidad_id, titulo) select id, 'Auto 3' from entidades where nombre = 'Clínica Prueba';
select numero as n3 from enviar_propuesta((select id from oportunidades where titulo = 'Auto 3'), null,
  '{"ent":{"desc-esp":"12"},"users":[],"rates":{"mes_esencial":800000,"impl_esencial":3000000,"desc_anual":10,"desc_piloto":20,"vigencia_dias":30}}',
  '{"paquete":"Esencial","usuarios":5,"implementacion":2640000,"mensual":633600,"primer_anio":10243200,"iva":false}') \gset
reset role;
do $$ begin
  if (select estado from propuestas where oportunidad_id = (select id from oportunidades where titulo = 'Auto 3')) <> 'pendiente' then raise exception 'FALLA: aprobó descuento alto'; end if;
  if por_que_revisar((select id from propuestas where oportunidad_id = (select id from oportunidades where titulo = 'Auto 3'))) not like 'descuento especial de 12%' then raise exception 'FALLA: motivo descuento'; end if;
  if (select count(*) from avisos where tipo = 'propuesta_por_aprobar') < 1 then raise exception 'FALLA: no avisó al director'; end if;
  raise notice 'OK: descuento alto va al director';
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

-- 4. Precio por debajo de la tarifa (cotización manipulada por la API): al director.
insert into oportunidades (entidad_id, titulo) select id, 'Auto 4' from entidades where nombre = 'Clínica Prueba';
select numero as n4 from enviar_propuesta((select id from oportunidades where titulo = 'Auto 4'), null,
  '{"ent":{},"users":[],"rates":{"mes_esencial":500000,"impl_esencial":3000000,"desc_anual":10,"desc_piloto":20,"vigencia_dias":30}}',
  '{"paquete":"Esencial","usuarios":5,"implementacion":3000000,"mensual":450000,"primer_anio":8400000,"iva":false}') \gset
do $$ begin
  if (select estado from propuestas where oportunidad_id = (select id from oportunidades where titulo = 'Auto 4')) <> 'pendiente' then raise exception 'FALLA: aprobó precio bajo'; end if;
  if por_que_revisar((select id from propuestas where oportunidad_id = (select id from oportunidades where titulo = 'Auto 4'))) <> 'precio mes_esencial por debajo de la tarifa' then raise exception 'FALLA: motivo precio'; end if;
  raise notice 'OK: precio bajo la tarifa va al director';
end $$;

-- 5. Descuento anual mayor que la tarifa: al director.
insert into oportunidades (entidad_id, titulo) select id, 'Auto 5' from entidades where nombre = 'Clínica Prueba';
select numero as n5 from enviar_propuesta((select id from oportunidades where titulo = 'Auto 5'), null,
  '{"ent":{},"users":[],"rates":{"mes_esencial":800000,"impl_esencial":3000000,"desc_anual":30,"desc_piloto":20,"vigencia_dias":30}}',
  '{"paquete":"Esencial","usuarios":5,"implementacion":3000000,"mensual":560000,"primer_anio":9720000,"iva":false}') \gset
do $$ begin
  if (select estado from propuestas where oportunidad_id = (select id from oportunidades where titulo = 'Auto 5')) <> 'pendiente' then raise exception 'FALLA: aprobó descuento anual'; end if;
  raise notice 'OK: descuento anual alterado va al director';
end $$;

-- 6. Tope mensual.
reset role;
update configuracion set tope_auto_mensual = 600000;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into oportunidades (entidad_id, titulo) select id, 'Auto 6' from entidades where nombre = 'Clínica Prueba';
select numero as n6 from enviar_propuesta((select id from oportunidades where titulo = 'Auto 6'), null,
  '{"ent":{},"users":[],"rates":{"mes_esencial":800000,"impl_esencial":3000000,"desc_anual":10,"desc_piloto":20,"vigencia_dias":30}}',
  '{"paquete":"Esencial","usuarios":5,"implementacion":3000000,"mensual":720000,"primer_anio":11640000,"iva":false}') \gset
do $$ begin
  if (select estado from propuestas where oportunidad_id = (select id from oportunidades where titulo = 'Auto 6')) <> 'pendiente' then raise exception 'FALLA: pasó el tope'; end if;
  raise notice 'OK: tope mensual';
end $$;

-- 7. Una versión nueva de una aprobada automáticamente con descuento alto vuelve al director.
select version from enviar_propuesta((select id from oportunidades where titulo = 'Auto 2'), (select id from propuestas where numero = :'n2'),
  '{"ent":{"desc-esp":"20"},"users":[],"rates":{"mes_esencial":800000,"impl_esencial":3000000,"desc_anual":10,"desc_piloto":20,"vigencia_dias":30}}',
  '{"paquete":"Esencial","usuarios":5,"implementacion":2400000,"mensual":576000,"primer_anio":9312000,"iva":false}');
do $$ declare p propuestas; begin
  select * into p from propuestas where oportunidad_id = (select id from oportunidades where titulo = 'Auto 2');
  if p.estado <> 'pendiente' or p.auto_aprobada or p.version <> 2 then raise exception 'FALLA: v2 % % %', p.estado, p.auto_aprobada, p.version; end if;
  if (select estado from propuesta_versiones where propuesta_id = p.id and version = 1) <> 'aprobada' then raise exception 'FALLA: v1 cambió'; end if;
  raise notice 'OK: versión nueva con descuento alto vuelve a aprobación';
end $$;

-- 8. Descuento fuera de rango: rechazado.
do $$ begin
  perform enviar_propuesta((select id from oportunidades where titulo = 'Auto 6'), null,
    '{"ent":{"desc-esp":"80"},"users":[],"rates":{}}', '{"paquete":"Esencial","usuarios":5,"implementacion":1,"mensual":1,"primer_anio":1,"iva":false}');
  raise exception 'FALLA: aceptó 80 %%';
exception when check_violation then raise notice 'OK: descuento mayor a 50 %% rechazado'; end $$;
reset role;
update configuracion set aprobacion_automatica = false, limite_descuento = 0, tope_auto_mensual = 0;
do $$ begin raise notice 'APROBACION AUTOMATICA OK'; end $$;
