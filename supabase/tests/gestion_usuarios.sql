-- Pruebas de 20270320000000_gestion_usuarios.sql. Usuarios de flujo.sql:
-- ...001 administrador, ...002 vendedor, ...003 gerente comercial.
\set ON_ERROR_STOP on
reset role;
alter table auth.users add column if not exists raw_app_meta_data jsonb default '{}';

-- Solo el administrador
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin perform autorizar_gestion_usuario('crear', null, '{"correo":"x@paih.co"}'); raise exception 'FALLA: el gerente creó';
exception when insufficient_privilege then raise notice 'OK: el gerente no gestiona usuarios'; end $$;
do $$ begin perform datos_de_usuario('00000000-0000-0000-0000-000000000002'); raise exception 'FALLA: el gerente vio datos';
exception when insufficient_privilege then raise notice 'OK: el gerente no ve datos de usuario'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform autorizar_gestion_usuario('eliminar', '00000000-0000-0000-0000-000000000003', '{}'); raise exception 'FALLA: el vendedor eliminó';
exception when insufficient_privilege then raise notice 'OK: el vendedor no gestiona usuarios'; end $$;
set role anon;
set request.jwt.claim.sub = '';
do $$ begin perform autorizar_gestion_usuario('crear', null, '{"correo":"x@paih.co"}'); raise exception 'FALLA: anónimo creó';
exception when insufficient_privilege then raise notice 'OK: el anónimo no gestiona usuarios'; end $$;

-- Crear
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin perform autorizar_gestion_usuario('crear', null, '{"correo":"malo"}'); raise exception 'FALLA: correo malo';
exception when invalid_parameter_value then raise notice 'OK: correo inválido rechazado'; end $$;
do $$ begin perform autorizar_gestion_usuario('crear', null, jsonb_build_object('correo', (select correo from perfiles where id = '00000000-0000-0000-0000-000000000002')));
raise exception 'FALLA: correo repetido';
exception when invalid_parameter_value then raise notice 'OK: correo repetido rechazado'; end $$;
do $$ begin perform autorizar_gestion_usuario('crear', null, '{"correo":"n@paih.co","nombre":"Ana"}'); raise exception 'FALLA: nombre incompleto';
exception when invalid_parameter_value then raise notice 'OK: nombre incompleto rechazado'; end $$;
do $$ begin perform autorizar_gestion_usuario('crear', null, '{"correo":"n@paih.co","rol":"jefe"}'); raise exception 'FALLA: rol raro';
exception when invalid_parameter_value then raise notice 'OK: rol inválido rechazado'; end $$;
do $$
declare r jsonb;
begin
  r := autorizar_gestion_usuario('crear', null, '{"correo":" Nueva@PAIH.co ","nombre":"Ana  María Ruiz","rol":"director","modo":"clave"}');
  if r ->> 'correo' <> 'nueva@paih.co' or r ->> 'nombre' <> 'Ana María Ruiz' then raise exception 'FALLA: no normalizó %', r; end if;
  if not exists (select 1 from bitacora_seguridad where accion = 'usuario_creado' and objetivo = 'nueva@paih.co'
                 and actor_id = auth.uid() and actor_nombre <> '') then
    raise exception 'FALLA: no quedó en la bitácora con el nombre de quien creó'; end if;
  raise notice 'OK: el administrador crea y queda en la bitácora';
end $$;

-- Cuentas que crea el servicio de autenticación
reset role;
set request.jwt.claim.sub = '';
insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-000000000091', 'Nueva@paih.co', '{"creado_en_crm": true}'),
  ('00000000-0000-0000-0000-000000000092', 'suelto@paih.co', '{}');
do $$ begin
  if not (select activo and debe_cambiar_clave from perfiles where id = '00000000-0000-0000-0000-000000000091') then
    raise exception 'FALLA: la cuenta creada en el CRM no quedó activa con cambio de clave'; end if;
  if (select correo from perfiles where id = '00000000-0000-0000-0000-000000000091') <> 'nueva@paih.co' then
    raise exception 'FALLA: correo sin normalizar'; end if;
  if (select activo from perfiles where id = '00000000-0000-0000-0000-000000000092') then
    raise exception 'FALLA: una cuenta suelta quedó activa'; end if;
  raise notice 'OK: solo entran activas las cuentas invitadas o creadas desde el CRM';
end $$;
update auth.users set email = 'otra@paih.co' where id = '00000000-0000-0000-0000-000000000092';
do $$ begin
  if (select correo from perfiles where id = '00000000-0000-0000-0000-000000000092') <> 'otra@paih.co' then
    raise exception 'FALLA: el correo no se copió al perfil'; end if;
  raise notice 'OK: el correo de la cuenta se copia al perfil';
end $$;

-- Correo
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin perform autorizar_gestion_usuario('correo', '00000000-0000-0000-0000-000000000001', '{"correo":"yo@paih.co"}'); raise exception 'FALLA: cambió su propio correo';
exception when insufficient_privilege then raise notice 'OK: nadie cambia su propio correo aquí'; end $$;
do $$ begin perform autorizar_gestion_usuario('correo', '00000000-0000-0000-0000-000000000092', '{"correo":"nueva@paih.co"}'); raise exception 'FALLA: correo de otro';
exception when invalid_parameter_value then raise notice 'OK: no repite el correo de otra cuenta'; end $$;
do $$ begin
  perform autorizar_gestion_usuario('correo', '00000000-0000-0000-0000-000000000092', '{"correo":"Final@paih.co"}');
  if not exists (select 1 from bitacora_seguridad where accion = 'usuario_correo' and detalle ->> 'despues' = 'final@paih.co') then
    raise exception 'FALLA: cambio de correo sin bitácora'; end if;
  raise notice 'OK: cambio de correo autorizado y registrado';
end $$;

-- Contraseña
do $$ begin perform autorizar_gestion_usuario('clave', '00000000-0000-0000-0000-000000000092', '{"modo":"temporal"}'); raise exception 'FALLA: clave a cuenta inactiva';
exception when invalid_parameter_value then raise notice 'OK: no restablece la clave de una cuenta desactivada'; end $$;
do $$ begin
  perform autorizar_gestion_usuario('clave', '00000000-0000-0000-0000-000000000002', '{"modo":"temporal"}');
  if not (select debe_cambiar_clave from perfiles where id = '00000000-0000-0000-0000-000000000002') then
    raise exception 'FALLA: la clave temporal no pide cambio'; end if;
  if not exists (select 1 from bitacora_seguridad where accion = 'usuario_clave' and detalle ->> 'modo' = 'temporal') then
    raise exception 'FALLA: clave sin bitácora'; end if;
  raise notice 'OK: contraseña temporal pide cambiarla al entrar';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  update perfiles set debe_cambiar_clave = true where id = '00000000-0000-0000-0000-000000000001';
  if (select debe_cambiar_clave from perfiles where id = '00000000-0000-0000-0000-000000000001') then
    raise exception 'FALLA: el gerente pidió cambiar la clave de otro'; end if;
  raise notice 'OK: solo el administrador pide cambiar la contraseña';
exception when insufficient_privilege then raise notice 'OK: solo el administrador pide cambiar la contraseña';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select clave_cambiada();
do $$ begin
  if (select debe_cambiar_clave from perfiles where id = '00000000-0000-0000-0000-000000000002') then
    raise exception 'FALLA: no apagó la marca'; end if;
  raise notice 'OK: la persona apaga su marca al crear su contraseña';
end $$;

-- Acceso
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin perform autorizar_gestion_usuario('acceso', '00000000-0000-0000-0000-000000000092', '{"activo":true}'); raise exception 'FALLA: acceso distinto';
exception when invalid_parameter_value then raise notice 'OK: el bloqueo de la cuenta sigue al perfil'; end $$;

-- Eliminar
do $$ begin perform autorizar_gestion_usuario('eliminar', '00000000-0000-0000-0000-000000000001', '{}'); raise exception 'FALLA: se eliminó a sí mismo';
exception when insufficient_privilege then raise notice 'OK: nadie se elimina a sí mismo'; end $$;
reset role;
update oportunidades set responsable_id = '00000000-0000-0000-0000-000000000091'
where id = (select id from oportunidades order by creado_en limit 1);
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin perform autorizar_gestion_usuario('eliminar', '00000000-0000-0000-0000-000000000091', '{}'); raise exception 'FALLA: eliminó sin reasignar';
exception when invalid_parameter_value then raise notice 'OK: pide reasignar antes de eliminar'; end $$;
do $$ begin perform autorizar_gestion_usuario('eliminar', '00000000-0000-0000-0000-000000000091', '{"reasignar_a":"00000000-0000-0000-0000-000000000092"}');
raise exception 'FALLA: reasignó a un inactivo';
exception when invalid_parameter_value then raise notice 'OK: solo reasigna a personas activas'; end $$;
do $$ begin
  perform autorizar_gestion_usuario('eliminar', '00000000-0000-0000-0000-000000000091', '{"reasignar_a":"00000000-0000-0000-0000-000000000003"}');
  if exists (select 1 from oportunidades where responsable_id = '00000000-0000-0000-0000-000000000091') then
    raise exception 'FALLA: no reasignó'; end if;
  if (select activo from perfiles where id = '00000000-0000-0000-0000-000000000091') then
    raise exception 'FALLA: no quedó sin acceso'; end if;
  if not exists (select 1 from bitacora_seguridad where accion = 'usuario_eliminado' and detalle ->> 'correo' = 'nueva@paih.co') then
    raise exception 'FALLA: eliminación sin bitácora'; end if;
  raise notice 'OK: elimina con reasignación y bitácora';
end $$;
-- Que la cuenta 91 haya hecho algo, para ver que su nombre se conserva al borrarla.
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000091';
select registrar_bitacora('prueba', 'x', '{}');
set request.jwt.claim.sub = '';
delete from auth.users where id = '00000000-0000-0000-0000-000000000091';
do $$ begin
  if exists (select 1 from perfiles where id = '00000000-0000-0000-0000-000000000091') then raise exception 'FALLA: perfil sin borrar'; end if;
  if not exists (select 1 from bitacora_seguridad where accion = 'prueba' and actor_id is null and actor_nombre = 'nueva@paih.co') then
    raise exception 'FALLA: se perdió el nombre de quien hizo el cambio'; end if;
  raise notice 'OK: la bitácora conserva el nombre de una cuenta eliminada';
end $$;
delete from bitacora_seguridad where accion = 'prueba';
delete from auth.users where id = '00000000-0000-0000-0000-000000000092';
do $$ begin raise notice 'GESTION USUARIOS OK'; end $$;
