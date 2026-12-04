-- Pruebas de controles de seguridad. Correr con 20270201000000_seguridad_controles.sql aplicada (al final).
-- Usuarios de flujo.sql: ...001 administrador, ...002 vendedor, ...003 gerente comercial.
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
delete from bitacora_seguridad;
set role authenticated;

-- 1. Nadie se cambia el rol ni se desactiva a sí mismo; el correo no se cambia.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin update perfiles set activo = false where id = auth.uid(); raise exception 'FALLA: se desactivó';
exception when insufficient_privilege then raise notice 'OK: el administrador no se desactiva'; end $$;
do $$ begin update perfiles set rol = 'director' where id = auth.uid(); raise exception 'FALLA: se cambió el rol';
exception when insufficient_privilege then raise notice 'OK: el administrador no se cambia el rol'; end $$;
do $$ begin update perfiles set correo = 'otro@paih.co' where id = '00000000-0000-0000-0000-000000000002'; raise exception 'FALLA: cambió correo';
exception when insufficient_privilege then raise notice 'OK: el correo no se cambia'; end $$;

-- 2. El administrador cambia el rol de otro y queda en la bitácora.
update perfiles set rol = 'admin' where id = '00000000-0000-0000-0000-000000000003';
update perfiles set rol = 'director' where id = '00000000-0000-0000-0000-000000000003';
update permisos_rol set permitido = true where rol = 'comercial' and permiso = 'exportar';
update permisos_rol set permitido = false where rol = 'comercial' and permiso = 'exportar';
do $$ begin
  if (select count(*) from bitacora_seguridad where accion = 'usuario_rol') <> 2 then raise exception 'FALLA: bitácora de roles'; end if;
  if (select count(*) from bitacora_seguridad where accion in ('permiso_dado', 'permiso_quitado')) <> 2 then raise exception 'FALLA: bitácora de permisos'; end if;
  if exists (select 1 from bitacora_seguridad where actor_id is distinct from auth.uid()) then raise exception 'FALLA: autor'; end if;
  raise notice 'OK: la bitácora registra roles y permisos con su autor';
end $$;

-- 3. Nadie más lee, escribe ni borra la bitácora.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  if exists (select 1 from bitacora_seguridad) then raise exception 'FALLA: el gerente lee la bitácora'; end if;
  raise notice 'OK: solo el administrador lee la bitácora';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin delete from bitacora_seguridad; raise exception 'FALLA: borró la bitácora';
exception when insufficient_privilege then raise notice 'OK: la bitácora no se borra'; end $$;
do $$ begin insert into bitacora_seguridad (accion) values ('falsa'); raise exception 'FALLA: escribió en la bitácora';
exception when insufficient_privilege then raise notice 'OK: la bitácora no se escribe a mano'; end $$;
do $$ begin perform registrar_bitacora('falsa', '', '{}'); raise exception 'FALLA: llamó registrar_bitacora';
exception when insufficient_privilege then raise notice 'OK: registrar_bitacora es interna'; end $$;

-- 4. Reasignar: el vendedor no, el gerente sí.
reset role;
insert into oportunidades (entidad_id, titulo, responsable_id)
select id, 'Seg reasignar', '00000000-0000-0000-0000-000000000002' from entidades where nombre = 'Clínica Prueba';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin update oportunidades set responsable_id = '00000000-0000-0000-0000-000000000003' where titulo = 'Seg reasignar';
raise exception 'FALLA: vendedor reasignó';
exception when insufficient_privilege then raise notice 'OK: el vendedor no reasigna'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
update oportunidades set responsable_id = '00000000-0000-0000-0000-000000000001' where titulo = 'Seg reasignar';

-- 5. Eliminar queda en la bitácora.
delete from oportunidades where titulo = 'Seg reasignar';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin
  if not exists (select 1 from bitacora_seguridad where accion = 'eliminar_oportunidad' and objetivo = 'Seg reasignar'
                 and actor_id = '00000000-0000-0000-0000-000000000003') then
    raise exception 'FALLA: bitácora de eliminación';
  end if;
  raise notice 'OK: las eliminaciones quedan en la bitácora';
end $$;

-- 6. Revisión de seguridad: solo el administrador; todas las tablas con RLS y funciones con ruta fija.
do $$ declare r jsonb := revision_seguridad(); begin
  if (select e ->> 'estado' from jsonb_array_elements(r) e where e ->> 'id' = 'rls') <> 'ok' then
    raise exception 'FALLA: %', (select e ->> 'detalle' from jsonb_array_elements(r) e where e ->> 'id' = 'rls');
  end if;
  if (select e ->> 'estado' from jsonb_array_elements(r) e where e ->> 'id' = 'funciones') <> 'ok' then
    raise exception 'FALLA: %', (select e ->> 'detalle' from jsonb_array_elements(r) e where e ->> 'id' = 'funciones');
  end if;
  if (select e ->> 'estado' from jsonb_array_elements(r) e where e ->> 'id' = 'vendedor') <> 'ok' then raise exception 'FALLA: vendedor'; end if;
  raise notice 'OK: revisión de seguridad en verde';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin perform revision_seguridad(); raise exception 'FALLA: gerente vio la revisión';
exception when insufficient_privilege then raise notice 'OK: solo el administrador ve la revisión'; end $$;

reset role;
set request.jwt.claim.sub = '';
\echo SEGURIDAD CONTROLES OK
