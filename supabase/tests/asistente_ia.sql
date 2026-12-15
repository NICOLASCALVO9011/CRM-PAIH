-- Pruebas del asistente con IA. Correr con 20270210000000_asistente_ia.sql aplicada (al final).
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
set role authenticated;

-- Usuarios de flujo.sql: 1 = administrador, 2 = vendedor, 3 = director (gerente comercial).
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

-- 1. Viene apagado.
do $$ begin
  perform asistente_iniciar((select id from oportunidades where titulo = 'Tableros ciclo de ingreso'), 'analisis', '');
  raise exception 'FALLA: debió estar apagado';
exception when sqlstate '55000' then raise notice 'OK: viene apagado';
end $$;

-- 2. El vendedor no lo enciende; el gerente comercial sí.
update configuracion set asistente_activo = true where id = 1;
do $$ begin
  if (select asistente_activo from configuracion where id = 1) then raise exception 'FALLA: el vendedor encendió el asistente'; end if;
  raise notice 'OK: el vendedor no cambia las opciones';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
update configuracion set asistente_activo = true, asistente_tope_dia = 2 where id = 1;

-- 3. El vendedor analiza su oportunidad: recibe los datos sin correos ni teléfonos.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ declare r jsonb; begin
  r := asistente_iniciar((select id from oportunidades where titulo = 'Tableros ciclo de ingreso'), 'analisis', '');
  if r ->> 'uso_id' is null or r -> 'datos' -> 'oportunidad' ->> 'titulo' <> 'Tableros ciclo de ingreso' then
    raise exception 'FALLA: contexto %', r;
  end if;
  if r::text ~ 'gerente@clinicaprueba.co' then raise exception 'FALLA: se envió el correo del contacto'; end if;
  if (r -> 'datos' -> 'contactos' -> 0 ->> 'tiene_correo')::boolean is not true then raise exception 'FALLA: tiene_correo'; end if;
  if r -> 'datos' -> 'entidad' ->> 'nombre' <> 'Clínica Prueba' then raise exception 'FALLA: entidad'; end if;
  raise notice 'OK: contexto de la oportunidad sin datos de contacto';

  -- Mientras está pendiente no se puede pedir otra en la misma oportunidad.
  begin
    perform asistente_iniciar((select id from oportunidades where titulo = 'Tableros ciclo de ingreso'), 'correo', 'seguimiento');
    raise exception 'FALLA: dos consultas a la vez';
  exception when sqlstate '54000' then raise notice 'OK: una consulta a la vez';
  end;

  perform asistente_terminar((r ->> 'uso_id')::uuid, true, '{"resumen": "Va bien"}', null, 'claude-opus-5-5', 4000, 1200, 0.04);
  if (select estado from asistente_uso where id = (r ->> 'uso_id')::uuid) <> 'listo' then raise exception 'FALLA: no quedó listo'; end if;
  begin
    perform asistente_terminar((r ->> 'uso_id')::uuid, true, '{"resumen": "Otra"}', null, 'x', 1, 1, 0);
    raise exception 'FALLA: se terminó dos veces';
  exception when sqlstate '22023' then raise notice 'OK: una consulta termina una sola vez';
  end;
end $$;

-- 4. Tope diario por persona (2): la fallida no cuenta.
do $$ declare r jsonb; begin
  r := asistente_iniciar((select id from oportunidades where titulo = 'Tableros ciclo de ingreso'), 'correo', 'seguimiento después de la demo');
  perform asistente_terminar((r ->> 'uso_id')::uuid, false, null, 'Anthropic no respondió', 'claude-opus-5-5', 0, 0, 0);
  r := asistente_iniciar((select id from oportunidades where titulo = 'Tableros ciclo de ingreso'), 'correo', '');
  perform asistente_terminar((r ->> 'uso_id')::uuid, true, '{"asunto": "Hola", "cuerpo": "Texto"}', null, 'claude-opus-5-5', 3000, 800, 0.03);
  begin
    perform asistente_iniciar((select id from oportunidades where titulo = 'Tableros ciclo de ingreso'), 'analisis', '');
    raise exception 'FALLA: pasó el tope diario';
  exception when sqlstate '54000' then raise notice 'OK: tope diario por persona';
  end;
  if (asistente_estado() ->> 'usadas_hoy')::int <> 2 then raise exception 'FALLA: usadas_hoy %', asistente_estado(); end if;
  raise notice 'OK: las fallidas no cuentan';
end $$;

-- 5. El vendedor no lee ni escribe el registro a mano, y no ve el consumo del equipo.
do $$ begin
  begin
    insert into asistente_uso (oportunidad_id, tipo) select id, 'analisis' from oportunidades limit 1;
    raise exception 'FALLA: insertó a mano';
  exception when insufficient_privilege then null;
  end;
  begin
    perform asistente_consumo();
    raise exception 'FALLA: el vendedor vio el consumo';
  exception when insufficient_privilege then null;
  end;
  if (select count(*) from asistente_uso) <> 3 then raise exception 'FALLA: el vendedor debe ver sus 3 consultas'; end if;
  raise notice 'OK: registro protegido';
end $$;

-- 6. Sin permiso «asistente» no hay consultas.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update permisos_rol set permitido = false where rol = 'comercial' and permiso = 'asistente';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  perform asistente_iniciar((select id from oportunidades where titulo = 'Tableros ciclo de ingreso'), 'analisis', '');
  raise exception 'FALLA: sin permiso';
exception when insufficient_privilege then raise notice 'OK: sin permiso no hay asistente';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update permisos_rol set permitido = true where rol = 'comercial' and permiso = 'asistente';

-- 7. Una oportunidad que no puede ver (de otro responsable, sin «ver todo»).
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
insert into oportunidades (entidad_id, titulo) select id, 'De otro' from entidades where nombre = 'Clínica Prueba';
do $$ begin perform set_config('prueba.otro', (select id::text from oportunidades where titulo = 'De otro'), false); end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  perform asistente_iniciar(current_setting('prueba.otro')::uuid, 'analisis', '');
  raise exception 'FALLA: oportunidad ajena';
exception when insufficient_privilege then raise notice 'OK: solo oportunidades que puede ver';
end $$;

-- 8. Gerencia ve el consumo; la auditoría registra cada consulta; el permiso existe junto a los demás.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ declare c jsonb; begin
  c := asistente_consumo();
  if (c ->> 'consultas')::int <> 2 or (c ->> 'fallidas')::int <> 1 or (c ->> 'costo_usd')::numeric <> 0.07 then
    raise exception 'FALLA: consumo %', c;
  end if;
  raise notice 'OK: consumo del mes';
  if not ('asistente' = any (permisos_validos())) or not ('reasignar' = any (permisos_validos())) then
    raise exception 'FALLA: lista de permisos %', permisos_validos();
  end if;
  raise notice 'OK: permiso agregado sin borrar los demás';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin
  if (select count(*) from auditoria where tabla = 'asistente_uso') <> 3 then raise exception 'FALLA: auditoría de consultas'; end if;
  if not exists (select 1 from auditoria where tabla = 'configuracion' and cambios ? 'asistente_activo') then
    raise exception 'FALLA: auditoría de la configuración';
  end if;
  raise notice 'OK: consultas y opciones en la auditoría';
  if exists (select 1 from jsonb_array_elements(revision_seguridad()) x where x ->> 'estado' = 'riesgo') then
    raise exception 'FALLA: revisión de seguridad %', revision_seguridad();
  end if;
  raise notice 'OK: revisión de seguridad en verde';
end $$;

reset role;
\echo 'ASISTENTE OK'
