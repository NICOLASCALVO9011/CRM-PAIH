-- Pruebas del REPS. Correr con 20270115000000_reps.sql aplicada (después de permisos_roles.sql).
-- Usuarios de flujo.sql: ...001 administrador, ...002 vendedor (comercial), ...003 gerente comercial (director).
\set ON_ERROR_STOP on
set role authenticated;

-- 1. El vendedor no carga el REPS (no tiene «importar»).
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  insert into reps_prestadores (codigo_habilitacion, nombre) values ('7600100001', 'Intento');
  raise exception 'FALLA: el vendedor cargó el REPS';
exception when insufficient_privilege then raise notice 'OK: el vendedor no carga el REPS';
end $$;

-- 2. El administrador carga una copia: Clínica Prueba (mismo NIT que en el CRM) y dos prospectos.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into reps_prestadores (codigo_habilitacion, nit_base, nombre, naturaleza, es_ese, municipio_codigo, departamento, municipio, gerente, sedes, camas, complejidad, carga)
values
  ('7600100001', '900123456', 'CLINICA PRUEBA SAS', 'privada', false, '76001', 'Valle del Cauca', 'Cali', 'Ana Gerente', 3, 120, 'Alta', '11111111-1111-1111-1111-111111111111'),
  ('7600100002', '811999555', 'HOSPITAL GRANDE', 'publica', true, '76001', 'Valle del Cauca', 'Cali', 'Luis Director', 2, 300, 'Alta', '11111111-1111-1111-1111-111111111111'),
  ('0500100003', '890333444', 'CLINICA PEQUEÑA', 'privada', false, '05001', 'Antioquia', 'Medellín', '', 1, 10, 'Baja', '11111111-1111-1111-1111-111111111111');
do $$ declare r jsonb; begin
  if (select cargado_por from reps_prestadores where codigo_habilitacion = '7600100001') <> auth.uid() then raise exception 'FALLA: cargado_por'; end if;
  r := reps_resumen();
  if (r->>'prestadores')::int <> 3 or (r->>'con_camas')::int <> 3 then raise exception 'FALLA: resumen %', r; end if;
  raise notice 'OK: el administrador carga el REPS';
end $$;

-- 3. El vendedor ve las coincidencias y los prospectos (sin la entidad que ya existe).
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ declare n int; begin
  if not exists (select 1 from reps_coincidencias() c join entidades e on e.id = c.entidad_id
                 where e.nombre = 'Clínica Prueba' and c.reps->>'codigo_habilitacion' = '7600100001') then
    raise exception 'FALLA: no encontró la coincidencia por NIT';
  end if;
  select count(*) into n from reps_prospectos();
  if n <> 2 then raise exception 'FALLA: prospectos %', n; end if;
  if (select nombre from reps_prospectos() limit 1) <> 'HOSPITAL GRANDE' then raise exception 'FALLA: orden por camas'; end if;
  select count(*) into n from reps_prospectos(p_departamento => '05'); if n <> 1 then raise exception 'FALLA: filtro depto'; end if;
  select count(*) into n from reps_prospectos(p_min_camas => 50); if n <> 1 then raise exception 'FALLA: filtro camas'; end if;
  select count(*) into n from reps_prospectos(p_naturaleza => 'publica'); if n <> 1 then raise exception 'FALLA: filtro naturaleza'; end if;
  select count(*) into n from reps_prospectos(p_buscar => 'pequeña'); if n <> 1 then raise exception 'FALLA: búsqueda'; end if;
  select count(*) into n from reps_prospectos(p_buscar => '811.999.555'); if n <> 1 then raise exception 'FALLA: búsqueda por NIT'; end if;
  raise notice 'OK: coincidencias y prospectos con filtros';
end $$;

-- 4. Crear un prospecto desde el REPS lo saca de la lista (por código, aunque no tenga NIT).
insert into entidades (nombre, ciudad, departamento, municipio_codigo, reps_codigo, origen)
values ('Clínica Pequeña', 'Medellín', 'Antioquia', '05001', '0500100003', 'prospeccion');
do $$ begin
  if exists (select 1 from reps_prospectos() where codigo_habilitacion = '0500100003') then raise exception 'FALLA: sigue como prospecto'; end if;
  if not exists (select 1 from reps_coincidencias() c join entidades e on e.id = c.entidad_id where e.nombre = 'Clínica Pequeña') then
    raise exception 'FALLA: coincidencia por código';
  end if;
  raise notice 'OK: la entidad creada desde el REPS queda vinculada';
end $$;

-- 5. Sin la casilla «entidades» no se ve el REPS.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update permisos_rol set permitido = false where rol = 'comercial' and permiso = 'entidades';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if exists (select 1 from reps_prestadores) or exists (select 1 from reps_prospectos()) then raise exception 'FALLA: ve el REPS sin permiso'; end if;
  raise notice 'OK: sin «entidades» no ve el REPS';
end $$;
do $$ begin perform reps_quitar_antiguos('11111111-1111-1111-1111-111111111111'); raise exception 'FALLA: vendedor borró';
exception when insufficient_privilege then raise notice 'OK: el vendedor no borra el REPS'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update permisos_rol set permitido = true where rol = 'comercial' and permiso = 'entidades';

-- 6. Una carga nueva reemplaza la anterior: lo que no vino se borra; una carga inexistente no borra nada.
update reps_prestadores set carga = '22222222-2222-2222-2222-222222222222' where codigo_habilitacion in ('7600100001', '7600100002');
do $$ declare n int; begin
  begin perform reps_quitar_antiguos('33333333-3333-3333-3333-333333333333'); raise exception 'FALLA: borró con carga inexistente';
  exception when raise_exception then
    if sqlerrm like 'FALLA%' then raise; end if;
  end;
  n := reps_quitar_antiguos('22222222-2222-2222-2222-222222222222');
  if n <> 1 or (select count(*) from reps_prestadores) <> 2 then raise exception 'FALLA: quitar antiguos %', n; end if;
  raise notice 'OK: la carga nueva reemplaza la anterior';
end $$;

reset role;
set request.jwt.claim.sub = '';
delete from entidades where nombre = 'Clínica Pequeña';
delete from reps_prestadores;
\echo REPS OK
