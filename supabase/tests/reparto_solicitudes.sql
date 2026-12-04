-- Pruebas del reparto automático de solicitudes web. Correr con 20270125000000_reparto_solicitudes.sql aplicada
-- (después de aceptacion_en_linea.sql). Usuarios de flujo.sql: ...001 administrador, ...002 comercial, ...003 gerente comercial.
\set ON_ERROR_STOP on
reset role;
reset request.jwt.claim.sub;
delete from solicitudes_contacto;
delete from avisos;
create or replace function pg_temp.solicitar(p_entidad text, p_correo text, p_muni text default '', p_depto text default '')
returns uuid language sql as $$
  select registrar_solicitud_contacto(jsonb_build_object('nombre', 'Persona ' || p_entidad, 'entidad', p_entidad,
    'correo', p_correo, 'autoriza_datos', true, 'municipio_codigo', p_muni, 'departamento', p_depto),
    'clave-del-formulario-de-prueba-123')
$$;
create or replace function pg_temp.quien(p_entidad text) returns text language sql as $$
  select s.responsable_id::text || '/' || s.asignado_por from solicitudes_contacto s
  where s.entidad = p_entidad order by s.creado_en desc limit 1
$$;

-- 1. Permisos: el comercial no cambia las reglas por departamento; el gerente comercial sí.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  insert into reparto_departamentos (departamento, perfil_id) values ('76', '00000000-0000-0000-0000-000000000002');
  raise exception 'FALLA: el comercial creó una regla de reparto';
exception when insufficient_privilege then raise notice 'OK: el comercial no toca el reparto'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
insert into reparto_departamentos (departamento, perfil_id) values ('76', '00000000-0000-0000-0000-000000000003');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if (select count(*) from reparto_departamentos) <> 1 then raise exception 'FALLA: el comercial no ve las reglas'; end if;
  raise notice 'OK: el equipo ve las reglas de reparto';
end $$;
reset role;
set role anon;
do $$ begin
  perform 1 from reparto_departamentos; raise exception 'FALLA: anónimo leyó las reglas';
exception when insufficient_privilege then raise notice 'OK: anónimo no ve las reglas'; end $$;
do $$ begin
  perform elegir_responsable_solicitud('76'); raise exception 'FALLA: anónimo eligió responsable';
exception when insufficient_privilege then raise notice 'OK: anónimo no llama el reparto directo'; end $$;
reset role;
reset request.jwt.claim.sub;

-- 2. Modo fijo (como antes): todo a la persona de Configuración.
update configuracion set reparto_modo = 'fijo', responsable_solicitudes = '00000000-0000-0000-0000-000000000002' where id = 1;
select pg_temp.solicitar('Reparto Fijo', 'fijo@r.co', '76001', 'Valle del Cauca');
do $$ begin
  if pg_temp.quien('Reparto Fijo') <> '00000000-0000-0000-0000-000000000002/fijo' then raise exception 'FALLA: fijo %', pg_temp.quien('Reparto Fijo'); end if;
  if not exists (select 1 from entidades where nombre = 'Reparto Fijo' and municipio_codigo = '76001' and departamento = 'Valle del Cauca'
                 and responsable_id = '00000000-0000-0000-0000-000000000002') then raise exception 'FALLA: entidad sin municipio'; end if;
  raise notice 'OK: modo fijo y la entidad nueva guarda el municipio';
end $$;

-- 3. Por turnos: uno y uno, en orden.
update configuracion set reparto_modo = 'turno', reparto_ultimo = null,
  reparto_turno = '{00000000-0000-0000-0000-000000000002,00000000-0000-0000-0000-000000000003}' where id = 1;
select pg_temp.solicitar('Turno A', 'a@r.co'), pg_temp.solicitar('Turno B', 'b@r.co'), pg_temp.solicitar('Turno C', 'c@r.co');
do $$ begin
  if pg_temp.quien('Turno A') <> '00000000-0000-0000-0000-000000000002/turno'
     or pg_temp.quien('Turno B') <> '00000000-0000-0000-0000-000000000003/turno'
     or pg_temp.quien('Turno C') <> '00000000-0000-0000-0000-000000000002/turno' then
    raise exception 'FALLA: turnos % % %', pg_temp.quien('Turno A'), pg_temp.quien('Turno B'), pg_temp.quien('Turno C');
  end if;
  if not exists (select 1 from avisos where perfil_id = '00000000-0000-0000-0000-000000000003' and asunto like '%Turno B%'
                 and texto like '%reparto por turnos%') then raise exception 'FALLA: aviso del turno'; end if;
  if not exists (select 1 from oportunidades o join entidades e on e.id = o.entidad_id
                 where e.nombre = 'Turno B' and o.responsable_id = '00000000-0000-0000-0000-000000000003') then raise exception 'FALLA: oportunidad del turno'; end if;
  raise notice 'OK: por turnos reparte uno y uno';
end $$;

-- 4. Si la entidad ya tiene oportunidad abierta, sigue con su dueño y el turno no avanza.
select pg_temp.solicitar('Turno B', 'b2@r.co');
do $$ begin
  if pg_temp.quien('Turno B') <> '00000000-0000-0000-0000-000000000003/oportunidad' then raise exception 'FALLA: dueño %', pg_temp.quien('Turno B'); end if;
  if (select reparto_ultimo from configuracion where id = 1) <> '00000000-0000-0000-0000-000000000002' then raise exception 'FALLA: el turno avanzó'; end if;
  raise notice 'OK: lo que ya tiene dueño no gasta turno';
end $$;

-- 5. Por departamento: Valle (76) al gerente; Antioquia sin regla cae en el turno; ciudad sin reconocer, también.
update configuracion set reparto_modo = 'departamento' where id = 1;
select pg_temp.solicitar('Depto Valle', 'v@r.co', '76520', 'Valle del Cauca');
select pg_temp.solicitar('Depto Antioquia', 'an@r.co', '05001', 'Antioquia');
select pg_temp.solicitar('Depto Raro', 'x@r.co', '7600', 'Valle del Cauca');
do $$ begin
  if pg_temp.quien('Depto Valle') <> '00000000-0000-0000-0000-000000000003/departamento' then raise exception 'FALLA: Valle %', pg_temp.quien('Depto Valle'); end if;
  if pg_temp.quien('Depto Antioquia') <> '00000000-0000-0000-0000-000000000003/turno' then raise exception 'FALLA: Antioquia %', pg_temp.quien('Depto Antioquia'); end if;
  if pg_temp.quien('Depto Raro') <> '00000000-0000-0000-0000-000000000002/turno' then raise exception 'FALLA: código raro %', pg_temp.quien('Depto Raro'); end if;
  if exists (select 1 from entidades where nombre = 'Depto Raro' and (municipio_codigo is not null or departamento <> '')) then
    raise exception 'FALLA: guardó un municipio inválido';
  end if;
  raise notice 'OK: por departamento, y sin regla por turnos';
end $$;

-- 6. Una entidad que ya existe con municipio usa su departamento, aunque el formulario no lo traiga.
insert into entidades (nombre, ciudad, departamento, municipio_codigo) values ('Ya Existe Valle', 'Palmira', 'Valle del Cauca', '76520');
select pg_temp.solicitar('Ya Existe Valle', 'ye@r.co');
do $$ begin
  if pg_temp.quien('Ya Existe Valle') <> '00000000-0000-0000-0000-000000000003/departamento' then raise exception 'FALLA: existente %', pg_temp.quien('Ya Existe Valle'); end if;
  raise notice 'OK: usa el municipio de la entidad que ya existe';
end $$;

-- 7. Personas inactivas: se saltan la regla y el turno; si nadie queda, al administrador.
update perfiles set activo = false where id = '00000000-0000-0000-0000-000000000003';
select pg_temp.solicitar('Inactivo Valle', 'iv@r.co', '76001', 'Valle del Cauca');
update perfiles set activo = false where id = '00000000-0000-0000-0000-000000000002';
select pg_temp.solicitar('Nadie Activo', 'na@r.co');
update perfiles set activo = true where id in ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003');
do $$ begin
  if pg_temp.quien('Inactivo Valle') <> '00000000-0000-0000-0000-000000000002/turno' then raise exception 'FALLA: inactivo %', pg_temp.quien('Inactivo Valle'); end if;
  if pg_temp.quien('Nadie Activo') <> '00000000-0000-0000-0000-000000000001/administrador' then raise exception 'FALLA: nadie %', pg_temp.quien('Nadie Activo'); end if;
  raise notice 'OK: se salta a quien está inactivo';
end $$;

update configuracion set reparto_modo = 'fijo', reparto_turno = '{}', reparto_ultimo = null, responsable_solicitudes = null where id = 1;
delete from reparto_departamentos;
do $$ begin raise notice 'REPARTO OK'; end $$;
