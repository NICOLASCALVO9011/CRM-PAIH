-- Pruebas del nombre del sistema. Correr con 20270225000000_nombre_sistema.sql aplicada y los usuarios de flujo.sql
-- (01 administrador, 02 vendedor, 03 gerente comercial).
\set ON_ERROR_STOP on
reset role;
update configuracion set nombre_sistema = 'CRM PAIH', remitente_avisos = 'CRM PAIH <avisos@paih.co>' where id = 1;
set role authenticated;

-- 1. El gerente comercial y el vendedor no pueden cambiar el nombre (aunque el gerente sí edite otras reglas).
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  begin
    update configuracion set nombre_sistema = 'Otro nombre' where id = 1;
    raise exception 'FALLA: el gerente comercial cambió el nombre';
  exception when insufficient_privilege then raise notice 'OK: el gerente comercial no cambia el nombre';
  end;
end $$;
update configuracion set dias_seguimiento = dias_seguimiento where id = 1;  -- sus otras reglas siguen funcionando
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  update configuracion set nombre_sistema = 'Otro nombre' where id = 1;  -- RLS: no ve filas para editar
  if (select nombre_sistema from configuracion where id = 1) <> 'CRM PAIH' then raise exception 'FALLA: el vendedor cambió el nombre'; end if;
  raise notice 'OK: el vendedor no cambia el nombre';
end $$;

-- 2. El administrador lo cambia; se limpian espacios, el remitente se actualiza y queda en auditoría.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update configuracion set nombre_sistema = '  Comercial   Salud  ' where id = 1;
do $$ begin
  if public.nombre_sistema() <> 'Comercial Salud' then raise exception 'FALLA: nombre %', public.nombre_sistema(); end if;
  if (select remitente_avisos from configuracion where id = 1) <> 'Comercial Salud <avisos@paih.co>' then
    raise exception 'FALLA: remitente %', (select remitente_avisos from configuracion where id = 1);
  end if;
  if not exists (select 1 from auditoria where tabla = 'configuracion' and actor_id = '00000000-0000-0000-0000-000000000001'
                 and cambios -> 'nombre_sistema' ->> 0 = 'CRM PAIH' and cambios -> 'nombre_sistema' ->> 1 = 'Comercial Salud') then
    raise exception 'FALLA: el cambio no quedó en auditoría';
  end if;
  raise notice 'OK: el administrador cambia el nombre, con remitente y auditoría';
end $$;

-- 3. Nombres no válidos.
do $$ begin
  begin
    update configuracion set nombre_sistema = 'Mi <script>' where id = 1;
    raise exception 'FALLA: aceptó < >';
  exception when check_violation then null;
  end;
  begin
    update configuracion set nombre_sistema = ' ' where id = 1;
    raise exception 'FALLA: aceptó vacío';
  exception when check_violation then null;
  end;
  raise notice 'OK: rechaza nombres vacíos o con < >';
end $$;

-- 4. Los avisos por correo salen con el nombre nuevo.
reset role;
select public.encolar_aviso('00000000-0000-0000-0000-000000000001', 'prueba', 'Prueba de avisos del CRM PAIH', 'Hola');
do $$ declare r record; begin
  select * into r from avisos where tipo = 'prueba' order by creado_en desc limit 1;
  if r.asunto <> 'Prueba de avisos del Comercial Salud' or r.texto not like '%Aviso automático del Comercial Salud' then
    raise exception 'FALLA: aviso % / %', r.asunto, r.texto;
  end if;
  raise notice 'OK: los avisos usan el nombre configurado';
end $$;

-- 5. Estado de las actualizaciones: solo el administrador.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  begin
    perform public.estado_migraciones();
    raise exception 'FALLA: el gerente comercial vio las actualizaciones';
  exception when insufficient_privilege then null;
  end;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin
  if public.estado_migraciones() -> 'registro' is null then raise exception 'FALLA: estado_migraciones'; end if;
  raise notice 'OK: estado de actualizaciones solo para el administrador';
end $$;

-- Dejarlo como estaba.
reset role;
update configuracion set nombre_sistema = 'CRM PAIH' where id = 1;
select 'NOMBRE SISTEMA OK' as resultado;
