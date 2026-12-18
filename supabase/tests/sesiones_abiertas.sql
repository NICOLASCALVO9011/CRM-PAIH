-- Pruebas de sesiones abiertas y cierre a distancia. Correr con 20270520000000_sesiones_abiertas.sql aplicada y los
-- usuarios de flujo.sql (01 administrador, 02 vendedor, 03 gerente comercial). Imita auth.sessions y el claim session_id.
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
set request.jwt.claims = '';
create table if not exists auth.sessions (id uuid primary key, user_id uuid, created_at timestamptz default now(), updated_at timestamptz default now(),
  refreshed_at timestamp, not_after timestamptz, aal text, ip inet, user_agent text);
delete from auth.sessions;
delete from sesiones_cerradas;
insert into auth.sessions (id, user_id, created_at, updated_at, aal, ip, user_agent) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', now() - interval '1 hour', now(), 'aal2', '10.0.0.1', 'Mozilla/5.0 (Windows NT 10.0) Chrome/131'),
  ('bbbbbbbb-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', now() - interval '3 days', now() - interval '2 days', 'aal1', '10.0.0.2', 'Mozilla/5.0 (iPhone) Safari'),
  ('bbbbbbbb-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', now() - interval '1 hour', now() - interval '5 minutes', 'aal1', '10.0.0.3', 'Mozilla/5.0 (Windows NT 10.0) Chrome/131'),
  ('bbbbbbbb-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002', now() - interval '9 days', now() - interval '9 days', 'aal1', null, null),
  ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', now() - interval '1 day', now() - interval '1 day', 'aal1', null, null),
  ('dddddddd-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', now() - interval '40 days', now() - interval '40 days', 'aal1', null, null);
update auth.sessions set not_after = now() - interval '1 day' where id = 'dddddddd-0000-0000-0000-000000000001';
set role authenticated;

-- 1. Solo el administrador ve las sesiones; se marca la suya; las vencidas no salen.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
set request.jwt.claims = '{"session_id": "bbbbbbbb-0000-0000-0000-000000000002"}';
do $$ begin
  begin
    perform public.sesiones_abiertas();
    raise exception 'FALLA: el vendedor ve las sesiones';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cerrar_sesion_remota('cccccccc-0000-0000-0000-000000000001');
    raise exception 'FALLA: el vendedor cierra sesiones';
  exception when insufficient_privilege then null;
  end;
  if has_table_privilege('authenticated', 'public.sesiones_cerradas', 'select') then raise exception 'FALLA: se lee sesiones_cerradas'; end if;
  raise notice 'OK: el vendedor no ve ni cierra sesiones';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
set request.jwt.claims = '{"session_id": "aaaaaaaa-0000-0000-0000-000000000001"}';
do $$ begin
  if (select count(*) from public.sesiones_abiertas()) <> 5 then raise exception 'FALLA: sesiones %', (select count(*) from public.sesiones_abiertas()); end if;
  if not (select actual from public.sesiones_abiertas() where id = 'aaaaaaaa-0000-0000-0000-000000000001') then raise exception 'FALLA: actual'; end if;
  begin
    perform public.cerrar_sesion_remota('aaaaaaaa-0000-0000-0000-000000000001');
    raise exception 'FALLA: cerró su propia sesión actual';
  exception when invalid_parameter_value then null;
  end;
  raise notice 'OK: el administrador ve las sesiones abiertas y no cierra la suya por aquí';
end $$;

-- 2. Cerrar una sesión: queda por fuera de inmediato (aunque su token siga vigente) y en la bitácora.
select public.cerrar_sesion_remota('bbbbbbbb-0000-0000-0000-000000000002');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
set request.jwt.claims = '{"session_id": "bbbbbbbb-0000-0000-0000-000000000002"}';
do $$ begin
  if public.es_miembro() or public.mi_sesion_vigente() or exists (select 1 from entidades) or exists (select 1 from configuracion) then
    raise exception 'FALLA: la sesión cerrada sigue viendo datos';
  end if;
  raise notice 'OK: la sesión cerrada a distancia queda por fuera de inmediato';
end $$;
set request.jwt.claims = '{"session_id": "bbbbbbbb-0000-0000-0000-000000000001"}';
do $$ begin
  if not public.es_miembro() or not public.mi_sesion_vigente() then raise exception 'FALLA: se cerró otra sesión'; end if;
  raise notice 'OK: sus otras sesiones siguen abiertas';
end $$;

-- 3. Cerrar todas las de una persona.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
set request.jwt.claims = '{"session_id": "aaaaaaaa-0000-0000-0000-000000000001"}';
do $$ declare n int; begin
  n := public.cerrar_sesiones_usuario('00000000-0000-0000-0000-000000000002');
  if n <> 2 then raise exception 'FALLA: cerró %', n; end if;
  if exists (select 1 from public.sesiones_abiertas() where usuario_id = '00000000-0000-0000-0000-000000000002') then raise exception 'FALLA: quedaron abiertas'; end if;
  if public.cerrar_sesiones_usuario('00000000-0000-0000-0000-000000000001') <> 0 then raise exception 'FALLA: cerró la actual del administrador'; end if;
  raise notice 'OK: cierra todas las sesiones de una persona, nunca la actual';
end $$;

-- 4. Límite de sesiones por persona: al ingresar se cierran las más antiguas.
reset role;
set request.jwt.claim.sub = '';
insert into auth.sessions (id, user_id, created_at, updated_at, aal) values
  ('cccccccc-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003', now() - interval '2 hours', now() - interval '2 hours', 'aal1'),
  ('cccccccc-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000003', now(), now(), 'aal1');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
set request.jwt.claims = '{"session_id": "cccccccc-0000-0000-0000-000000000003"}';
do $$ begin
  if public.aplicar_limite_sesiones() <> 0 then raise exception 'FALLA: cerró sin límite'; end if;
  begin
    update configuracion set sesiones_max = 2 where id = 1;
    raise exception 'FALLA: el gerente cambió el límite';
  exception when insufficient_privilege then null;
  end;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
set request.jwt.claims = '{"session_id": "aaaaaaaa-0000-0000-0000-000000000001"}';
update configuracion set sesiones_max = 2 where id = 1;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
set request.jwt.claims = '{"session_id": "cccccccc-0000-0000-0000-000000000003"}';
do $$ begin
  if public.aplicar_limite_sesiones() <> 1 then raise exception 'FALLA: límite'; end if;
  if not public.mi_sesion_vigente() then raise exception 'FALLA: cerró la actual'; end if;
  raise notice 'OK: el límite de sesiones cierra la más antigua y deja la actual';
end $$;

reset role;
set request.jwt.claim.sub = '';
do $$ begin
  if exists (select 1 from auth.sessions where id = 'bbbbbbbb-0000-0000-0000-000000000002') then raise exception 'FALLA: no se borró del proveedor'; end if;
  if (select count(*) from bitacora_seguridad where accion = 'sesion_cerrada') <> 2 then raise exception 'FALLA: bitácora'; end if;
  if not exists (select 1 from bitacora_seguridad where accion = 'sesion_limite') then raise exception 'FALLA: bitácora límite'; end if;
  if not exists (select 1 from sesiones_cerradas where id = 'cccccccc-0000-0000-0000-000000000001' and motivo = 'limite') then
    raise exception 'FALLA: no cerró la más antigua';
  end if;
  if not exists (select 1 from auditoria where tabla = 'configuracion' and cambios ? 'sesiones_max') then raise exception 'FALLA: auditoría'; end if;
  if has_function_privilege('anon', 'public.sesiones_abiertas()', 'execute') or has_function_privilege('authenticated', 'public.cerrar_sesion(uuid,uuid,text)', 'execute') then
    raise exception 'FALLA: permisos de funciones';
  end if;
  raise notice 'OK: borrado en el proveedor, bitácora, auditoría y permisos';
end $$;
update configuracion set sesiones_max = 0 where id = 1;
delete from sesiones_cerradas;
set request.jwt.claims = '';
do $$ begin raise notice 'SESIONES ABIERTAS OK'; end $$;
