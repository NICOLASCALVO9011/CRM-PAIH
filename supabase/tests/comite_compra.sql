-- Pruebas del comité de compra. Correr con 20261213000000_comite_compra.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

-- 1. Al crear la oportunidad entra el gerente como «firma».
insert into oportunidades (entidad_id, titulo) select id, 'Comité' from entidades where nombre = 'Clínica Prueba';
do $$ begin
  if not exists (select 1 from comite_compra cc join oportunidades o on o.id = cc.oportunidad_id
                 where o.titulo = 'Comité' and cc.es_gerente and cc.papel = 'firma') then
    raise exception 'FALLA: no agregó al gerente';
  end if;
  raise notice 'OK: el gerente entra al crear';
end $$;

-- 2. Quien aparece en una actividad entra al comité, con su último contacto.
insert into contactos (entidad_id, nombre, cargo, rol_compra) select id, 'Ing. Sistemas', 'Jefe de sistemas', 'tecnico' from entidades where nombre = 'Clínica Prueba';
select registrar_actividad((select id from oportunidades where titulo = 'Comité'), 'reunion', 'interesado', 'Revisó la conexión con el ERP',
  (select id from contactos where nombre = 'Ing. Sistemas'), null,
  jsonb_build_object('titulo', 'Enviar ficha técnica', 'tipo', 'correo', 'vence', (current_date + 2)::text)) is not null;
select nombre, papel, postura, ultimo_contacto is not null as con_fecha from comite_compra
  where oportunidad_id = (select id from oportunidades where titulo = 'Comité') order by nombre;
do $$ begin
  if not exists (select 1 from comite_compra where nombre = 'Ing. Sistemas' and papel = 'tecnico' and ultimo_contacto is not null) then
    raise exception 'FALLA: la actividad no agregó al participante';
  end if;
  raise notice 'OK: la actividad agrega al participante con su último contacto';
end $$;

-- 3. Se cambia el papel y la postura.
update oportunidad_contactos set postura = 'a_favor', papel = 'decide'
  where contacto_id = (select id from contactos where nombre = 'Ing. Sistemas');

-- 4. Un contacto de otra entidad no entra.
insert into entidades (nombre, nit) values ('Otra Clínica', '');
insert into contactos (entidad_id, nombre) select id, 'Ajeno' from entidades where nombre = 'Otra Clínica';
do $$ begin
  insert into oportunidad_contactos (oportunidad_id, contacto_id)
  values ((select id from oportunidades where titulo = 'Comité'), (select id from contactos where nombre = 'Ajeno'));
  raise exception 'FALLA: entró un contacto ajeno';
exception when check_violation then raise notice 'OK: contacto de otra entidad rechazado'; end $$;

-- 5. Valores no válidos.
do $$ begin
  update oportunidad_contactos set postura = 'enemigo' where contacto_id = (select id from contactos where nombre = 'Ing. Sistemas');
  raise exception 'FALLA: postura rara';
exception when check_violation then raise notice 'OK: postura no válida rechazada'; end $$;

-- 6. Anónimo no ve el comité.
reset role;
set role anon;
do $$ begin
  perform 1 from oportunidad_contactos limit 1;
  if found then raise exception 'FALLA: anónimo ve el comité'; end if;
  raise notice 'OK: anónimo no ve el comité';
exception when insufficient_privilege then raise notice 'OK: anónimo no ve el comité'; end $$;
reset role;
do $$ begin raise notice 'COMITE OK'; end $$;
