-- Pruebas de autorizar_invitacion (20270305000000_invitar_usuario.sql). Usuarios de flujo.sql:
-- ...001 administrador, ...002 vendedor, ...003 gerente comercial.
\set ON_ERROR_STOP on
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin perform autorizar_invitacion('nuevo@paih.co'); raise exception 'FALLA: el gerente invitó';
exception when insufficient_privilege then raise notice 'OK: el gerente no invita'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform autorizar_invitacion('nuevo@paih.co'); raise exception 'FALLA: el vendedor invitó';
exception when insufficient_privilege then raise notice 'OK: el vendedor no invita'; end $$;
set role anon;
set request.jwt.claim.sub = '';
do $$ begin perform autorizar_invitacion('nuevo@paih.co'); raise exception 'FALLA: anónimo invitó';
exception when insufficient_privilege then raise notice 'OK: el anónimo no invita'; end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin perform autorizar_invitacion('no es correo'); raise exception 'FALLA: correo malo';
exception when invalid_parameter_value then raise notice 'OK: correo inválido rechazado'; end $$;
do $$ begin perform autorizar_invitacion((select correo from perfiles where id = '00000000-0000-0000-0000-000000000002')); raise exception 'FALLA: correo repetido';
exception when invalid_parameter_value then raise notice 'OK: correo existente rechazado'; end $$;
do $$ begin
  if autorizar_invitacion('  Nuevo@PAIH.co ') <> 'nuevo@paih.co' then raise exception 'FALLA: no normalizó'; end if;
  if not exists (select 1 from bitacora_seguridad where accion = 'usuario_invitado' and objetivo = 'nuevo@paih.co' and actor_id = auth.uid()) then
    raise exception 'FALLA: no quedó en la bitácora'; end if;
  raise notice 'OK: el administrador invita y queda en la bitácora';
end $$;
reset role;
do $$ begin raise notice 'INVITAR OK'; end $$;
