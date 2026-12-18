-- Pruebas del registro de descargas y consultas. Correr con 20270515000000_registro_descargas.sql aplicada y los
-- usuarios de flujo.sql (01 administrador, 02 vendedor, 03 gerente comercial). El código del celular no se exige aquí.
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
update configuracion set registro_accesos_activo = true, alerta_filas = 100, alerta_consultas = 5, alerta_minutos = 60, alerta_correo = true where id = 1;
delete from registro_accesos;
set role authenticated;

-- 1. El vendedor registra una descarga; no puede leer ni escribir el registro directamente.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ declare r jsonb; begin
  r := public.registrar_acceso('exportar', 'entidades', '', 'entidades.csv', 40);
  if not (r ->> 'registrado')::boolean or r ? 'alerta' then raise exception 'FALLA: registro %', r; end if;
  if exists (select 1 from registro_accesos) then raise exception 'FALLA: el vendedor lee el registro'; end if;
  begin
    insert into registro_accesos (tipo, objeto) values ('exportar', 'x');
    raise exception 'FALLA: el vendedor escribe el registro';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.registrar_acceso('borrar', 'x');
    raise exception 'FALLA: aceptó un tipo inventado';
  exception when invalid_parameter_value then null;
  end;
  raise notice 'OK: el vendedor registra su descarga y no ve ni edita el registro';
end $$;

-- 2. Pasar el umbral de filas genera una alerta (una sola vez en la ventana) y un correo a los administradores.
do $$ declare r jsonb; begin
  r := public.registrar_acceso('exportar', 'embudo', '', 'embudo.csv', 70);
  if not coalesce((r ->> 'alerta')::boolean, false) then raise exception 'FALLA: sin alerta al pasar el umbral %', r; end if;
  r := public.registrar_acceso('exportar', 'embudo', '', 'embudo.csv', 70);
  if r ? 'alerta' then raise exception 'FALLA: alerta repetida en la misma ventana'; end if;
  raise notice 'OK: la descarga masiva genera una alerta, una vez por ventana';
end $$;

-- 3. Consultas: la misma ficha en 10 minutos cuenta una vez; pasar el umbral alerta.
do $$ declare r jsonb; begin
  r := public.registrar_acceso('consultar', 'entidad', 'e1', 'Clínica Uno');
  r := public.registrar_acceso('consultar', 'entidad', 'e1', 'Clínica Uno');
  if (r ->> 'registrado')::boolean then raise exception 'FALLA: contó dos veces la misma ficha'; end if;
  r := public.registrar_acceso('consultar', 'entidad', 'e2', 'Clínica <b>Dos</b>');
  r := public.registrar_acceso('consultar', 'oportunidad', 'o1', 'Oportunidad');
  r := public.registrar_acceso('consultar', 'oportunidad', 'o2', 'Oportunidad');
  if r ? 'alerta' then raise exception 'FALLA: alerta antes del umbral'; end if;
  r := public.registrar_acceso('consultar', 'oportunidad', 'o3', 'Oportunidad');
  if r ? 'alerta' then raise exception 'FALLA: alerta al igualar el umbral'; end if;
  r := public.registrar_acceso('consultar', 'oportunidad', 'o4', 'Oportunidad');
  if not coalesce((r ->> 'alerta')::boolean, false) then raise exception 'FALLA: sin alerta de consultas %', r; end if;
  raise notice 'OK: consultas sin repetir y alerta al pasar el umbral';
end $$;

-- 4. El administrador lo ve todo; bitácora y correos.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin
  if (select count(*) from registro_accesos) <> 9 then raise exception 'FALLA: filas %', (select count(*) from registro_accesos); end if;
  if (select usuario_nombre from registro_accesos limit 1) = '' then raise exception 'FALLA: sin nombre'; end if;
  if exists (select 1 from registro_accesos where etiqueta like '%<%') then raise exception 'FALLA: guardó < >'; end if;
  if (select count(*) from bitacora_seguridad where accion = 'alerta_descarga') <> 2 then raise exception 'FALLA: bitácora de alertas'; end if;
  if (select detalle ->> 'total' from bitacora_seguridad where accion = 'alerta_descarga' and detalle ->> 'tipo' = 'exportar') <> '110' then
    raise exception 'FALLA: total en la alerta';
  end if;
  raise notice 'OK: el administrador ve el registro y las alertas';
end $$;
reset role;
do $$ begin
  if not exists (select 1 from avisos where tipo = 'alerta_descarga' and perfil_id = '00000000-0000-0000-0000-000000000001') then
    raise exception 'FALLA: no se avisó al administrador';
  end if;
  if exists (select 1 from avisos where tipo = 'alerta_descarga' and perfil_id <> '00000000-0000-0000-0000-000000000001') then
    raise exception 'FALLA: se avisó a quien no es administrador';
  end if;
  raise notice 'OK: el correo de alerta llega solo a los administradores';
end $$;

-- 5. Apagado no registra; solo el administrador cambia las opciones (auditado).
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  begin
    update configuracion set alerta_filas = 999999 where id = 1;
    raise exception 'FALLA: el gerente cambió el umbral';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: el gerente comercial no cambia los umbrales';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update configuracion set registro_accesos_activo = false, alerta_filas = 500 where id = 1;
do $$ begin
  if (public.registrar_acceso('exportar', 'x', '', '', 5000) ->> 'registrado')::boolean then raise exception 'FALLA: registró apagado'; end if;
  if not exists (select 1 from auditoria where tabla = 'configuracion' and cambios ? 'alerta_filas') then raise exception 'FALLA: sin auditoría'; end if;
  begin
    update configuracion set alerta_minutos = 1 where id = 1;
    raise exception 'FALLA: aceptó 1 minuto';
  exception when check_violation then null;
  end;
  raise notice 'OK: apagado no registra; el administrador cambia las opciones con auditoría';
end $$;
reset role;
do $$ begin
  if has_function_privilege('anon', 'public.registrar_acceso(text,text,text,text,integer)', 'execute') then raise exception 'FALLA: anon'; end if;
  if has_table_privilege('anon', 'public.registro_accesos', 'select') then raise exception 'FALLA: anon lee'; end if;
end $$;
set request.jwt.claim.sub = '';
update configuracion set registro_accesos_activo = true, alerta_filas = 500, alerta_consultas = 100, alerta_minutos = 60 where id = 1;
do $$ begin raise notice 'REGISTRO DESCARGAS OK'; end $$;
