-- Pruebas de «cada persona ve solo las entidades a su cargo». Correr con 20270525000000_entidades_a_cargo.sql aplicada y
-- los usuarios de flujo.sql (01 administrador, 02 vendedor, 03 gerente comercial).
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
set request.jwt.claims = '';
insert into entidades (id, nombre, responsable_id, creado_por) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'Clínica del vendedor', '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001'),
  ('eeeeeeee-0000-0000-0000-000000000002', 'Hospital del gerente', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000003'),
  ('eeeeeeee-0000-0000-0000-000000000003', 'Clínica con oportunidad del vendedor', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000003'),
  ('eeeeeeee-0000-0000-0000-000000000004', 'Clínica sin responsable', null, '00000000-0000-0000-0000-000000000002');
insert into oportunidades (entidad_id, titulo, responsable_id) values
  ('eeeeeeee-0000-0000-0000-000000000003', 'Tableros', '00000000-0000-0000-0000-000000000002');
insert into contactos (entidad_id, nombre) values ('eeeeeeee-0000-0000-0000-000000000002', 'Gerente Hospital'), ('eeeeeeee-0000-0000-0000-000000000001', 'Gerente Clínica');
set role authenticated;

-- 1. Por defecto nada cambia: el vendedor ve todas.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if (select count(*) from entidades where id::text like 'eeeeeeee%') <> 4 then raise exception 'FALLA: por defecto no ve todas'; end if;
  raise notice 'OK: por defecto el vendedor ve todas las entidades';
end $$;

-- 2. El administrador le quita «ver_entidades» al vendedor.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin
  if public.entidades_sin_responsable() < 1 then raise exception 'FALLA: sin responsable'; end if;
end $$;
update permisos_rol set permitido = false where rol = 'comercial' and permiso = 'ver_entidades';

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ declare n int; begin
  select count(*) into n from entidades where id::text like 'eeeeeeee%';
  if n <> 3 then raise exception 'FALLA: el vendedor ve % entidades (debían ser 3)', n; end if;
  if exists (select 1 from entidades where id = 'eeeeeeee-0000-0000-0000-000000000002') then raise exception 'FALLA: ve una ajena'; end if;
  if exists (select 1 from contactos where entidad_id = 'eeeeeeee-0000-0000-0000-000000000002') then raise exception 'FALLA: ve contactos ajenos'; end if;
  if not exists (select 1 from contactos where entidad_id = 'eeeeeeee-0000-0000-0000-000000000001') then raise exception 'FALLA: no ve sus contactos'; end if;
  update entidades set notas = 'x' where id = 'eeeeeeee-0000-0000-0000-000000000002';
  begin
    insert into contactos (entidad_id, nombre) values ('eeeeeeee-0000-0000-0000-000000000002', 'Intruso');
    raise exception 'FALLA: agregó un contacto a una entidad ajena';
  exception when insufficient_privilege then null;
  end;
  if public.puede_ver_entidad('eeeeeeee-0000-0000-0000-000000000002') then raise exception 'FALLA: puede_ver_entidad'; end if;
  begin
    perform public.entidades_sin_responsable();
    raise exception 'FALLA: el vendedor cuenta entidades';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: el vendedor ve y edita solo sus entidades (responsable, con oportunidad suya o creadas sin responsable) y sus contactos';
end $$;
-- Crear una entidad nueva sigue funcionando y la ve.
do $$ declare v uuid; begin
  insert into entidades (nombre, responsable_id) values ('Clínica nueva del vendedor', '00000000-0000-0000-0000-000000000002') returning id into v;
  if not exists (select 1 from entidades where id = v) then raise exception 'FALLA: no ve la que creó'; end if;
  raise notice 'OK: el vendedor crea entidades y las ve';
end $$;

-- 3. El gerente comercial conserva «ver_entidades» y lo ve todo; el cambio queda en la auditoría.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  if (select count(*) from entidades where id::text like 'eeeeeeee%') <> 4 then raise exception 'FALLA: el gerente no ve todas'; end if;
  begin
    update permisos_rol set permitido = true where rol = 'comercial' and permiso = 'ver_entidades';
    if (select permitido from permisos_rol where rol = 'comercial' and permiso = 'ver_entidades') then raise exception 'FALLA: el gerente cambió el permiso'; end if;
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: el gerente comercial ve todas y no cambia el permiso';
end $$;
reset role;
set request.jwt.claim.sub = '';
do $$ begin
  if (select notas from entidades where id = 'eeeeeeee-0000-0000-0000-000000000002') = 'x' then raise exception 'FALLA: editó una ajena'; end if;
  if not exists (select 1 from auditoria where tabla = 'permisos_rol' and registro_id like '%ver_entidades%') then raise exception 'FALLA: auditoría'; end if;
  raise notice 'OK: no editó la ajena y el cambio quedó en auditoría';
end $$;

-- Deja todo como estaba.
update permisos_rol set permitido = true where rol = 'comercial' and permiso = 'ver_entidades';
delete from oportunidades where entidad_id::text like 'eeeeeeee%';
delete from entidades where id::text like 'eeeeeeee%' or nombre = 'Clínica nueva del vendedor';
do $$ begin raise notice 'ENTIDADES A CARGO OK'; end $$;
