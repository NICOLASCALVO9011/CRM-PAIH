-- Pruebas de la fase 0 del ERP: terceros y plan de cuentas (20270325000000_erp_bases.sql).
-- Usuarios de flujo.sql: ...001 administrador, ...002 vendedor, ...003 gerente comercial.
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
insert into entidades (nombre, nit, ciudad, departamento, municipio_codigo, estado)
values ('Hospital ERP Prueba', '800197268-4', 'Sincelejo', 'Sucre', '70001', 'prospecto');
set role authenticated;

-- 1. Una entidad que pasa a cliente queda como tercero, sin copiar sus datos; la vista los trae de la entidad.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
update entidades set estado = 'cliente' where nombre = 'Hospital ERP Prueba';
do $$
declare
  t terceros;
  l terceros_lista;
begin
  select * into t from terceros where entidad_id = (select id from entidades where nombre = 'Hospital ERP Prueba');
  if t.id is null then raise exception 'FALLA: la entidad cliente no quedó como tercero'; end if;
  if t.nombre <> '' or t.numero_documento <> '' or not t.es_cliente then raise exception 'FALLA: el tercero copió datos de la entidad'; end if;
  select * into l from terceros_lista where id = t.id;
  if l.nombre <> 'Hospital ERP Prueba' or l.numero_documento <> '800197268' or l.dv <> 4 or l.ciudad <> 'Sincelejo' or l.origen <> 'crm' then
    raise exception 'FALLA: la vista no trae los datos de la entidad: %', row_to_json(l);
  end if;
  raise notice 'OK: el cliente del CRM es tercero sin duplicar datos';
end $$;
-- Si cambia el nombre en el CRM, el ERP lo ve igual.
update entidades set nombre = 'Hospital ERP Prueba ESE' where nombre = 'Hospital ERP Prueba';
do $$ begin
  if not exists (select 1 from terceros_lista where nombre = 'Hospital ERP Prueba ESE') then
    raise exception 'FALLA: el cambio de nombre no llegó al tercero'; end if;
  begin
    update terceros set nombre = 'Copia' where entidad_id is not null;
    raise exception 'FALLA: dejó copiar el nombre en un tercero del CRM';
  exception when check_violation then null;
  end;
  update terceros set responsable_iva = true, responsabilidades = '{O-13}', correo_facturacion = ' Facturas@Hospital.co '
  where entidad_id = (select id from entidades where nombre = 'Hospital ERP Prueba ESE');
  if (select correo_facturacion from terceros_lista where nombre = 'Hospital ERP Prueba ESE') <> 'facturas@hospital.co' then
    raise exception 'FALLA: no guardó los datos tributarios'; end if;
  raise notice 'OK: nombre y NIT se editan solo en el CRM; el ERP guarda lo tributario';
end $$;

-- 2. Proveedor propio: DV calculado, documento único, no repite un NIT del CRM, responsabilidades válidas.
do $$ begin
  insert into terceros (nombre, tipo_documento, numero_documento, es_proveedor, tipo_persona)
  values ('Proveedor Nube SAS', 'nit', '900.123.457', true, 'juridica');
  if (select dv from terceros where numero_documento = '900123457') <> public.dv_nit('900123457') then
    raise exception 'FALLA: DV mal calculado'; end if;
  begin
    insert into terceros (nombre, tipo_documento, numero_documento, es_proveedor) values ('Repetido', 'nit', '900123457', true);
    raise exception 'FALLA: repitió documento';
  exception when unique_violation then null;
  end;
  begin
    insert into terceros (nombre, tipo_documento, numero_documento, es_proveedor) values ('Clon CRM', 'nit', '800197268', true);
    raise exception 'FALLA: creó otra vez un NIT del CRM';
  exception when unique_violation then null;
  end;
  begin
    insert into terceros (nombre, tipo_documento, numero_documento, es_proveedor, responsabilidades)
    values ('Mala resp', 'cc', '1234567', true, '{X-1}');
    raise exception 'FALLA: aceptó una responsabilidad inventada';
  exception when check_violation then null;
  end;
  begin
    insert into terceros (nombre, tipo_documento, numero_documento) values ('Sin rol', 'cc', '7654321');
    raise exception 'FALLA: aceptó un tercero sin rol';
  exception when check_violation then null;
  end;
  raise notice 'OK: proveedores con DV, sin documentos repetidos ni NIT del CRM';
end $$;

-- 3. El vendedor no ve ni crea terceros ni cuentas.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if exists (select 1 from terceros) or exists (select 1 from cuentas_contables) then
    raise exception 'FALLA: el vendedor ve datos del ERP'; end if;
  begin
    insert into terceros (nombre, tipo_documento, numero_documento, es_proveedor) values ('Intruso', 'cc', '111222333', true);
    raise exception 'FALLA: el vendedor creó un tercero';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: el vendedor no ve el ERP';
end $$;

-- 4. Plan de cuentas: base sembrada, padre obligatorio, naturaleza por clase, cuentas con hijas no se borran.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  if (select count(*) from cuentas_contables where length(codigo) = 1) <> 9 then raise exception 'FALLA: faltan clases'; end if;
  if (select naturaleza from cuentas_contables where codigo = '2205') <> 'credito'
     or (select naturaleza from cuentas_contables where codigo = '1592') <> 'credito'
     or (select naturaleza from cuentas_contables where codigo = '5135') <> 'debito' then
    raise exception 'FALLA: naturaleza'; end if;
  insert into cuentas_contables (codigo, nombre) values ('413599', 'Prueba sin padre');
  raise exception 'FALLA: creó una cuenta sin padre';
exception when foreign_key_violation then
  raise notice 'OK: base del PUC con naturaleza; no hay cuentas sin padre';
end $$;
do $$ begin
  insert into cuentas_contables (codigo, nombre) values ('513535', 'Servicios en la nube');
  if (select naturaleza from cuentas_contables where codigo = '513535') <> 'debito' then raise exception 'FALLA: no heredó naturaleza'; end if;
  if not (select recibe_movimientos from cuentas_lista where codigo = '513535')
     or (select recibe_movimientos from cuentas_lista where codigo = '5135') then
    raise exception 'FALLA: recibe_movimientos'; end if;
  begin
    insert into cuentas_contables (codigo, nombre) values ('51353', 'Mal nivel');
    raise exception 'FALLA: aceptó un código de 5 dígitos';
  exception when check_violation then null;
  end;
  begin
    update cuentas_contables set activa = false where codigo = '5135';
    raise exception 'FALLA: desactivó una cuenta con hijas activas';
  exception when invalid_parameter_value then null;
  end;
  begin
    delete from cuentas_contables where codigo = '5135';
    raise exception 'FALLA: borró una cuenta con hijas';
  exception when foreign_key_violation then null;
  end;
  update cuentas_contables set nombre = 'Servicios de nube y licencias' where codigo = '513535';
  raise notice 'OK: cuentas nuevas heredan naturaleza; las que tienen hijas no se borran';
end $$;

-- 5. Todo queda en auditoría.
reset role;
do $$ begin
  if not exists (select 1 from auditoria where tabla = 'cuentas_contables' and registro_id = '513535' and operacion = 'cambiar'
                 and actor_id = '00000000-0000-0000-0000-000000000003') then
    raise exception 'FALLA: cambio de cuenta sin auditoría'; end if;
  if not exists (select 1 from auditoria where tabla = 'terceros' and operacion = 'crear' and etiqueta = 'Proveedor Nube SAS') then
    raise exception 'FALLA: tercero sin auditoría'; end if;
  raise notice 'OK: terceros y cuentas quedan en auditoría';
end $$;
delete from cuentas_contables where codigo = '513535';
delete from terceros where entidad_id is null;
delete from entidades where nombre = 'Hospital ERP Prueba ESE';
do $$ begin raise notice 'ERP BASES OK'; end $$;
