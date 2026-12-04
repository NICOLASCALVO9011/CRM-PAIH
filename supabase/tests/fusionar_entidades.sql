-- Pruebas de la fusión de entidades duplicadas. Correr con 20261228000000_fusionar_entidades.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

insert into entidades (nombre, ciudad, departamento, municipio_codigo, camas, notas)
values ('Clínica Fusión', 'Neiva', 'Huila', '41001', 60, 'Cargada a mano.');
insert into entidades (nombre, nit, ciudad, departamento, sedes, sistema_informacion, mes_presupuesto, notas)
values ('CLINICA FUSION S.A.S.', '890111222-' || dv_nit('890111222'), 'Neiva', 'Huila', 3, 'ERP propio', 11, 'Vino del Excel.');
insert into contactos (entidad_id, nombre, cargo, correo, es_gerente, rol_compra)
select id, 'Dr. Gerente Uno', 'Gerente', 'g1@fusion.co', true, 'gerente' from entidades where nombre = 'Clínica Fusión';
insert into contactos (entidad_id, nombre, cargo, correo, es_gerente, rol_compra)
select id, 'Dra. Gerente Dos', 'Gerente', 'g2@fusion.co', true, 'gerente' from entidades where nombre = 'CLINICA FUSION S.A.S.';
insert into contactos (entidad_id, nombre, cargo, correo, rol_compra)
select id, 'Dr. Gerente Uno', 'Gerente', 'g1@fusion.co', 'decisor' from entidades where nombre = 'CLINICA FUSION S.A.S.';
insert into oportunidades (entidad_id, titulo) select id, 'Fusión B' from entidades where nombre = 'CLINICA FUSION S.A.S.';
insert into tareas (oportunidad_id, titulo, vence) select id, 'Llamar fusión', current_date + 1 from oportunidades where titulo = 'Fusión B';

-- 1. Un comercial no puede fusionar.
do $$ begin
  perform fusionar_entidades((select id from entidades where nombre = 'Clínica Fusión'), (select id from entidades where nombre = 'CLINICA FUSION S.A.S.'));
  raise exception 'FALLA: el comercial fusionó';
exception when insufficient_privilege then raise notice 'OK: solo la dirección fusiona';
end $$;

-- 2. El director fusiona: todo pasa a la que se conserva y se completan los datos que faltaban.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ declare r jsonb; e entidades; begin
  r := fusionar_entidades((select id from entidades where nombre = 'Clínica Fusión'), (select id from entidades where nombre = 'CLINICA FUSION S.A.S.'));
  select * into e from entidades where nombre = 'Clínica Fusión';
  if exists (select 1 from entidades where nombre = 'CLINICA FUSION S.A.S.') then raise exception 'FALLA: no borró la duplicada'; end if;
  if e.nit <> '890111222-' || dv_nit('890111222') or e.camas <> 60 or e.sedes <> 3 or e.sistema_informacion <> 'ERP propio' or e.mes_presupuesto <> 11 then
    raise exception 'FALLA: datos %', row_to_json(e);
  end if;
  if e.municipio_codigo <> '41001' or e.notas not like 'Cargada a mano.%Vino del Excel.%Se fusionó con «CLINICA FUSION S.A.S.»%' then raise exception 'FALLA: notas %', e.notas; end if;
  if (select count(*) from contactos where entidad_id = e.id) <> 2 then raise exception 'FALLA: contactos (repetido no se borró)'; end if;
  if (select count(*) from contactos where entidad_id = e.id and es_gerente) <> 1 then raise exception 'FALLA: dos gerentes'; end if;
  if (select rol_compra from contactos where nombre = 'Dra. Gerente Dos') <> 'decisor' then raise exception 'FALLA: el otro gerente no pasó a decisor'; end if;
  if (select entidad_id from oportunidades where titulo = 'Fusión B') <> e.id then raise exception 'FALLA: oportunidad'; end if;
  if (select entidad_id from tareas where titulo = 'Llamar fusión') <> e.id then raise exception 'FALLA: tarea'; end if;
  raise notice 'OK: fusión completa (%)', r;
end $$;

-- 3. No fusiona entidades con NIT distinto ni una consigo misma.
insert into entidades (nombre, nit, ciudad, departamento) values ('Hospital NIT A', '800222333-' || dv_nit('800222333'), 'Pasto', 'Nariño');
insert into entidades (nombre, nit, ciudad, departamento) values ('Hospital NIT B', '800444555-' || dv_nit('800444555'), 'Pasto', 'Nariño');
do $$ begin
  perform fusionar_entidades((select id from entidades where nombre = 'Hospital NIT A'), (select id from entidades where nombre = 'Hospital NIT B'));
  raise exception 'FALLA: fusionó NIT distintos';
exception when invalid_parameter_value then raise notice 'OK: NIT distintos no se fusionan (%)', sqlerrm;
end $$;
do $$ begin
  perform fusionar_entidades((select id from entidades where nombre = 'Hospital NIT A'), (select id from entidades where nombre = 'Hospital NIT A'));
  raise exception 'FALLA: consigo misma';
exception when invalid_parameter_value then raise notice 'OK: no se fusiona consigo misma';
end $$;
reset role;
select 'FUSION OK';
