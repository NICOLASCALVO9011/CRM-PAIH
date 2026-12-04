-- Pruebas del seguimiento de propuestas y los datos para proponer. Correr con 20261216000000_seguimiento_propuestas.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

-- 1. Sin gerente con correo ni camas no se pasa a Propuesta; el mensaje dice qué falta.
insert into entidades (nombre, ciudad, departamento) values ('ESE Sin Datos', 'Neiva', 'Huila');
insert into contactos (entidad_id, nombre, cargo, es_gerente, rol_compra) select id, 'Dr. Sin Correo', 'Gerente', true, 'gerente' from entidades where nombre = 'ESE Sin Datos';
insert into oportunidades (entidad_id, titulo) select id, 'Seguimiento' from entidades where nombre = 'ESE Sin Datos';
do $$ begin
  update oportunidades set etapa = 'propuesta' where titulo = 'Seguimiento';
  raise exception 'FALLA: pasó sin datos';
exception when check_violation then
  if sqlerrm not like '%gerente con su correo y el número de camas%' then raise exception 'FALLA: mensaje %', sqlerrm; end if;
  raise notice 'OK: exige gerente con correo y camas (%)', sqlerrm;
end $$;
do $$ begin
  if faltantes_para_proponer((select id from entidades where nombre = 'ESE Sin Datos')) <> array['el gerente con su correo', 'el número de camas de la entidad'] then
    raise exception 'FALLA: faltantes';
  end if;
  raise notice 'OK: la app puede preguntar qué falta';
end $$;
-- Avanzar entre etapas tempranas sí se puede.
update oportunidades set etapa = 'demo' where titulo = 'Seguimiento';
update contactos set correo = 'gerente@esesindatos.gov.co' where nombre = 'Dr. Sin Correo';
update entidades set camas = 30 where nombre = 'ESE Sin Datos';

-- 2. Enviar al cliente crea el seguimiento a 3 días y el segundo a 10.
select numero from enviar_propuesta((select id from oportunidades where titulo = 'Seguimiento'), null,
  '{"ent":{},"users":[],"rates":{"vigencia_dias":30}}', '{"paquete":"Esencial","usuarios":5,"implementacion":3000000,"mensual":800000,"primer_anio":12600000,"iva":false}') \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select estado from revisar_propuesta((select id from propuestas where numero = :'numero'), true, '');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select estado_cliente from estado_cliente_propuesta((select id from propuestas where numero = :'numero'), 'enviada');
do $$ declare n int; begin
  select count(*) into n from tareas t
   where t.automatica and not t.hecha
     and t.oportunidad_id = (select id from oportunidades where titulo = 'Seguimiento') and t.titulo ilike '%seguimiento a la propuesta%';
  if n <> 2 then raise exception 'FALLA: % seguimientos (esperaba 2)', n; end if;
  if (select vence - (now() at time zone 'America/Bogota')::date from tareas
      where oportunidad_id = (select id from oportunidades where titulo = 'Seguimiento') and titulo like 'Segundo seguimiento%') <> 10 then
    raise exception 'FALLA: el segundo no quedó a 10 días';
  end if;
  if (select etapa from oportunidades where titulo = 'Seguimiento') <> 'propuesta' then raise exception 'FALLA: etapa'; end if;
  raise notice 'OK: dos seguimientos al enviar';
end $$;

-- 3. Propuesta por vencer: aviso y tarea una sola vez.
reset role;
alter table propuestas disable trigger user;
update propuestas set vigente_hasta = (now() at time zone 'America/Bogota')::date + 3 where numero = :'numero';
alter table propuestas enable trigger user;
update perfiles set activo = true;
select revision_diaria() >= 1 as encolo;
select revision_diaria();
do $$ begin
  if (select count(*) from avisos where tipo = 'propuesta_por_vencer') <> 1 then raise exception 'FALLA: avisos por vencer'; end if;
  if (select count(*) from tareas where titulo like 'Renovar o cerrar la propuesta%') <> 1 then raise exception 'FALLA: tarea por vencer'; end if;
  if (select texto from avisos where tipo = 'propuesta_por_vencer') not like '%vence en 3 días%' then raise exception 'FALLA: texto'; end if;
  raise notice 'OK: propuesta por vencer avisa y crea la tarea una vez';
end $$;
-- Apagado no avisa.
update configuracion set aviso_vigencia = false;
delete from avisos where tipo = 'propuesta_por_vencer';
select revision_diaria();
do $$ begin
  if exists (select 1 from avisos where tipo = 'propuesta_por_vencer') then raise exception 'FALLA: aviso apagado salió'; end if;
  raise notice 'OK: aviso de vigencia apagado';
end $$;
update configuracion set aviso_vigencia = true;

-- 4. «No aceptada» cierra los seguimientos automáticos.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select estado_cliente from estado_cliente_propuesta((select id from propuestas where numero = :'numero'), 'no_aceptada');
do $$ begin
  if exists (select 1 from tareas t join propuestas p on p.id = t.propuesta_id where p.numero = (select numero from propuestas order by creado_en desc limit 1)
             and t.automatica and not t.hecha) then
    raise exception 'FALLA: quedaron seguimientos abiertos';
  end if;
  raise notice 'OK: no aceptada cierra los seguimientos';
end $$;

-- 5. Con las exigencias apagadas se puede avanzar sin datos; solo la dirección las cambia.
update configuracion set exigir_camas = false, exigir_gerente_correo = false;
reset role;
do $$ begin
  if not (select exigir_camas from configuracion) then raise exception 'FALLA: el comercial cambió las reglas'; end if;
  raise notice 'OK: el comercial no apaga las exigencias';
end $$;
update configuracion set exigir_camas = false, exigir_gerente_correo = false;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into entidades (nombre) values ('IPS Sin Nada');
insert into oportunidades (entidad_id, titulo) select id, 'Libre' from entidades where nombre = 'IPS Sin Nada';
update oportunidades set etapa = 'propuesta' where titulo = 'Libre';
do $$ begin
  if (select etapa from oportunidades where titulo = 'Libre') <> 'propuesta' then raise exception 'FALLA: no avanzó'; end if;
  raise notice 'OK: exigencias apagadas';
end $$;
reset role;
update configuracion set exigir_camas = true, exigir_gerente_correo = true;
do $$ begin perform revisar_vigencia_propuestas(); exception when others then null; end $$;
set role authenticated;
do $$ begin perform revisar_vigencia_propuestas(); raise exception 'FALLA';
exception when insufficient_privilege then raise notice 'OK: la revisión de vigencias no se llama por la API'; end $$;
reset role;
do $$ begin raise notice 'SEGUIMIENTO PROPUESTAS OK'; end $$;
