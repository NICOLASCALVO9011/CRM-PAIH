-- Pruebas del código del celular. Correr con 20270510000000_codigo_celular.sql aplicada y los usuarios de flujo.sql
-- (01 administrador, 02 vendedor, 03 gerente comercial). Imita auth.mfa_factors y el claim «aal» del token.
\set ON_ERROR_STOP on
reset role;
create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid, factor_type text, status text);
delete from auth.mfa_factors;
set request.jwt.claims = '';

-- 1. Por defecto se exige al administrador y al gerente comercial.
do $$ begin
  if (select codigo_roles from configuracion where id = 1) <> '{admin,director}' then
    raise exception 'FALLA: roles por defecto %', (select codigo_roles from configuracion where id = 1);
  end if;
  raise notice 'OK: por defecto se exige a administrador y gerente comercial';
end $$;

set role authenticated;
-- 2. Sin verificar el código, el gerente comercial no ve datos ni tiene permisos; el vendedor sí trabaja normal.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
set request.jwt.claims = '{"aal": "aal1"}';
do $$ declare e jsonb; begin
  if public.es_miembro() or public.mi_rol() is not null or public.tiene_permiso('embudo') then
    raise exception 'FALLA: el gerente sin código pasa las puertas';
  end if;
  if exists (select 1 from entidades) or exists (select 1 from configuracion) then
    raise exception 'FALLA: el gerente sin código ve datos';
  end if;
  e := public.estado_codigo();
  if not (e ->> 'exigido')::boolean or (e ->> 'activo')::boolean then raise exception 'FALLA: estado_codigo %', e; end if;
  raise notice 'OK: sin el código el gerente comercial no ve ni cambia nada';
end $$;
set request.jwt.claims = '{"aal": "aal2"}';
do $$ begin
  if not public.es_miembro() or public.mi_rol() <> 'director' or not exists (select 1 from configuracion) then
    raise exception 'FALLA: el gerente con código no entra';
  end if;
  raise notice 'OK: con el código verificado el gerente comercial trabaja normal';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
set request.jwt.claims = '{"aal": "aal1"}';
do $$ begin
  if not public.es_miembro() or not exists (select 1 from configuracion) then raise exception 'FALLA: el vendedor quedó por fuera'; end if;
  if (public.estado_codigo() ->> 'exigido')::boolean then raise exception 'FALLA: se le exige al vendedor'; end if;
  raise notice 'OK: al vendedor no se le exige';
end $$;

-- 3. Solo el administrador (con código) cambia los roles; para exigírselo a sí mismo debe tener el código activo.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
set request.jwt.claims = '{"aal": "aal2"}';
do $$ begin
  begin
    update configuracion set codigo_roles = '{}' where id = 1;
    raise exception 'FALLA: el gerente cambió los roles';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: el gerente comercial no cambia la regla del código';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
set request.jwt.claims = '{"aal": "aal1"}';
update configuracion set codigo_roles = '{}' where id = 1;  -- sin código no es administrador: no ve filas para editar
do $$ begin
  if (select count(*) from public.usuarios_codigo()) is not null then null; end if;
  raise exception 'FALLA: usuarios_codigo sin código';
exception when insufficient_privilege then raise notice 'OK: el administrador sin código no ve ni cambia la regla';
end $$;
reset role;
do $$ begin
  if (select codigo_roles from configuracion where id = 1) <> '{admin,director}' then raise exception 'FALLA: cambió sin código'; end if;
end $$;
set request.jwt.claim.sub = '';
update configuracion set codigo_roles = '{director}' where id = 1;  -- desde el SQL Editor (recuperación)
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
set request.jwt.claims = '{"aal": "aal2"}';
do $$ begin
  begin
    update configuracion set codigo_roles = '{admin,director}' where id = 1;
    raise exception 'FALLA: se exigió el código al administrador sin tenerlo activo';
  exception when invalid_parameter_value then null;
  end;
  raise notice 'OK: no se exige al administrador sin haber activado su propio código';
end $$;
reset role;
insert into auth.mfa_factors (user_id, factor_type, status) values ('00000000-0000-0000-0000-000000000001', 'totp', 'verified');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select public.registrar_codigo_activado();
update configuracion set codigo_roles = '{director,admin,admin}' where id = 1;
do $$ declare n int; begin
  if (select codigo_roles from configuracion where id = 1) <> '{admin,director}' then raise exception 'FALLA: roles %', (select codigo_roles from configuracion where id = 1); end if;
  if not exists (select 1 from auditoria where tabla = 'configuracion' and cambios ? 'codigo_roles') then raise exception 'FALLA: sin auditoría'; end if;
  begin
    update configuracion set codigo_roles = '{jefe}' where id = 1;
    raise exception 'FALLA: aceptó un rol inexistente';
  exception when check_violation then null;
  end;
  raise notice 'OK: con su código activo el administrador lo exige, con auditoría';
end $$;

-- 4. El administrador ve quién lo tiene activo y quita el código de otro, nunca el propio.
do $$ declare r jsonb; begin
  if not (select activo from public.usuarios_codigo() where id = '00000000-0000-0000-0000-000000000001') then raise exception 'FALLA: lista'; end if;
  if (select activo from public.usuarios_codigo() where id = '00000000-0000-0000-0000-000000000003') then raise exception 'FALLA: lista 3'; end if;
  r := public.autorizar_quitar_codigo('00000000-0000-0000-0000-000000000003');
  if r ->> 'correo' is null then raise exception 'FALLA: correo'; end if;
  begin
    perform public.autorizar_quitar_codigo('00000000-0000-0000-0000-000000000001');
    raise exception 'FALLA: se quitó su propio código';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: el administrador ve quién tiene código y quita el de otro';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  begin
    perform public.autorizar_quitar_codigo('00000000-0000-0000-0000-000000000003');
    raise exception 'FALLA: el vendedor quitó un código';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: el vendedor no quita códigos';
end $$;
reset role;
do $$ begin
  if not exists (select 1 from bitacora_seguridad where accion = 'codigo_activado') then raise exception 'FALLA: bitácora activado'; end if;
  if not exists (select 1 from bitacora_seguridad where accion = 'codigo_quitado') then raise exception 'FALLA: bitácora quitado'; end if;
  if has_function_privilege('anon', 'public.estado_codigo()', 'execute') or has_function_privilege('authenticated', 'public.codigos_activos(uuid)', 'execute') then
    raise exception 'FALLA: permisos de funciones';
  end if;
  raise notice 'OK: bitácora y permisos de las funciones del código';
end $$;

-- Las pruebas siguientes no simulan el código: se deja sin exigir.
set request.jwt.claim.sub = '';
update configuracion set codigo_roles = '{}' where id = 1;
delete from auth.mfa_factors;
set request.jwt.claims = '';
do $$ begin raise notice 'CODIGO CELULAR OK'; end $$;
