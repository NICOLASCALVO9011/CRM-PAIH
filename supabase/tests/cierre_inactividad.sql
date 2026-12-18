-- Pruebas del cierre de sesión por inactividad. Correr con 20270505000000_cierre_inactividad.sql aplicada y los
-- usuarios de flujo.sql (01 administrador, 02 vendedor, 03 gerente comercial).
\set ON_ERROR_STOP on
reset role;
update configuracion set inactividad_activa = true, inactividad_minutos = 30, inactividad_aviso = 2 where id = 1;
set role authenticated;

-- 1. Valores por defecto: encendido, 30 minutos, 2 de aviso. Todos los miembros los leen.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ declare r record; begin
  select inactividad_activa, inactividad_minutos, inactividad_aviso into r from configuracion where id = 1;
  if r is null or not r.inactividad_activa or r.inactividad_minutos <> 30 or r.inactividad_aviso <> 2 then
    raise exception 'FALLA: valores por defecto %', r;
  end if;
  raise notice 'OK: el vendedor lee la regla de inactividad (30 min, aviso de 2)';
end $$;

-- 2. El gerente comercial no la cambia (aunque edite otras reglas); el vendedor tampoco.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  begin
    update configuracion set inactividad_minutos = 240 where id = 1;
    raise exception 'FALLA: el gerente comercial cambió la inactividad';
  exception when insufficient_privilege then null;
  end;
  begin
    update configuracion set inactividad_activa = false where id = 1;
    raise exception 'FALLA: el gerente comercial apagó la inactividad';
  exception when insufficient_privilege then null;
  end;
  update configuracion set dias_seguimiento = dias_seguimiento where id = 1;
  raise notice 'OK: el gerente comercial no cambia la inactividad';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
update configuracion set inactividad_minutos = 240 where id = 1;  -- RLS: no ve filas para editar
do $$ begin
  if (select inactividad_minutos from configuracion where id = 1) <> 30 then raise exception 'FALLA: el vendedor cambió la inactividad'; end if;
  raise notice 'OK: el vendedor no cambia la inactividad';
end $$;

-- 3. El administrador la cambia y queda en auditoría; límites revisados.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update configuracion set inactividad_minutos = 45, inactividad_aviso = 3 where id = 1;
do $$ begin
  if not exists (select 1 from auditoria where tabla = 'configuracion' and actor_id = '00000000-0000-0000-0000-000000000001'
                 and cambios -> 'inactividad_minutos' ->> 0 = '30' and cambios -> 'inactividad_minutos' ->> 1 = '45') then
    raise exception 'FALLA: el cambio no quedó en auditoría';
  end if;
  begin
    update configuracion set inactividad_minutos = 2 where id = 1;
    raise exception 'FALLA: aceptó 2 minutos';
  exception when check_violation then null;
  end;
  begin
    update configuracion set inactividad_minutos = 5, inactividad_aviso = 5 where id = 1;
    raise exception 'FALLA: aceptó un aviso igual al tiempo';
  exception when check_violation then null;
  end;
  raise notice 'OK: el administrador cambia la inactividad, con auditoría y límites';
end $$;

-- 4. El cierre por inactividad queda en la bitácora una sola vez por minuto.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select public.registrar_cierre_inactividad();
select public.registrar_cierre_inactividad();
reset role;
do $$ begin
  if (select count(*) from bitacora_seguridad where accion = 'sesion_inactividad'
      and actor_id = '00000000-0000-0000-0000-000000000002') <> 1 then
    raise exception 'FALLA: bitácora de inactividad';
  end if;
  if (select detalle ->> 'minutos' from bitacora_seguridad where accion = 'sesion_inactividad' limit 1) <> '45' then
    raise exception 'FALLA: minutos en la bitácora';
  end if;
  raise notice 'OK: el cierre por inactividad queda en la bitácora';
end $$;

-- 5. Nadie de afuera llama la función.
do $$ begin
  if has_function_privilege('anon', 'public.registrar_cierre_inactividad()', 'execute') then
    raise exception 'FALLA: anon ejecuta registrar_cierre_inactividad';
  end if;
  raise notice 'OK: anon no ejecuta registrar_cierre_inactividad';
end $$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update configuracion set inactividad_activa = true, inactividad_minutos = 30, inactividad_aviso = 2 where id = 1;
do $$ begin raise notice 'CIERRE INACTIVIDAD OK'; end $$;
