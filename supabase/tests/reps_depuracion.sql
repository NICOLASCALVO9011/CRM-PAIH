-- Pruebas de la depuración del REPS. Correr con 20270425000000_reps_depuracion.sql aplicada.
-- Usuarios de flujo.sql: ...001 administrador, ...002 vendedor (comercial), ...003 gerente comercial (director).
\set ON_ERROR_STOP on
set role authenticated;

-- 0. Nombre clave
do $$ begin
  if nombre_clave('CLÍNICA SAN JOSÉ S.A.S.') <> 'san jose' then raise exception 'FALLA: nombre clave 1: %', nombre_clave('CLÍNICA SAN JOSÉ S.A.S.'); end if;
  if nombre_clave('E.S.E. Hospital San Rafael') <> nombre_clave('hospital san rafael ese') then raise exception 'FALLA: nombre clave 2'; end if;
  if nombre_clave('Clínica') <> 'clinica' then raise exception 'FALLA: nombre clave genérico'; end if;
  raise notice 'OK: nombre clave';
end $$;

-- 1. Datos: un NIT con dos códigos, uno parecido a una entidad sin NIT, otro normal.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into reps_prestadores (codigo_habilitacion, nit_base, nombre, naturaleza, municipio_codigo, departamento, municipio, camas, complejidad, carga)
values
  ('6800100001', '811700222', 'CLINICA RED NORTE SAS', 'privada', '68001', 'Santander', 'Bucaramanga', 80, 'Alta', '22222222-2222-2222-2222-222222222222'),
  ('6800100002', '811700222', 'CLINICA RED NORTE SEDE CENTRO', 'privada', '68001', 'Santander', 'Bucaramanga', 30, 'Mediana', '22222222-2222-2222-2222-222222222222'),
  ('6800100003', '811700444', 'CLÍNICA SANTA ÚRSULA S.A.S.', 'privada', '68001', 'Santander', 'Bucaramanga', 50, 'Mediana', '22222222-2222-2222-2222-222222222222'),
  ('6800100004', '811700666', 'HOSPITAL DEL ORIENTE', 'publica', '68001', 'Santander', 'Bucaramanga', 40, 'Mediana', '22222222-2222-2222-2222-222222222222');
insert into entidades (nombre, municipio_codigo, ciudad, departamento, responsable_id)
values ('Clinica Santa Ursula', '68001', 'Bucaramanga', 'Santander', '00000000-0000-0000-0000-000000000002');

-- 2. Un NIT sale una vez, con sus otros códigos y camas sumadas; la parecida trae aviso.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ declare n int; j jsonb; begin
  select count(*) into n from reps_prospectos_depurados(p_departamento => '68');
  if n <> 3 then raise exception 'FALLA: esperaba 3 prospectos, hay %', n; end if;
  select x into j from reps_prospectos_depurados(p_departamento => '68') x where x ->> 'nit_base' = '811700222';
  if j ->> 'codigo_habilitacion' <> '6800100001' or (j ->> 'camas_total')::int <> 110 or jsonb_array_length(j -> 'otros_codigos') <> 1 then
    raise exception 'FALLA: agrupar por NIT %', j; end if;
  select x into j from reps_prospectos_depurados(p_departamento => '68') x where x ->> 'codigo_habilitacion' = '6800100003';
  if j -> 'parecida' ->> 'nombre' <> 'Clinica Santa Ursula' then raise exception 'FALLA: aviso de parecida %', j; end if;
  select count(*) into n from reps_prospectos_depurados(p_departamento => '68', p_min_camas => 100);
  if n <> 1 then raise exception 'FALLA: mínimo de camas con el total del NIT'; end if;
  raise notice 'OK: agrupa por NIT y avisa la parecida';
end $$;

-- 3. Excluir: el vendedor excluye con motivo; ya no sale (tampoco otro código del mismo NIT); no puede restaurar.
do $$ declare n int; begin
  begin
    perform reps_excluir(array['6800100004'], 'x');
    raise exception 'FALLA: excluyó sin motivo';
  exception when sqlstate '22023' then null;
  end;
  if reps_excluir(array['6800100004', '6800100002'], 'Cerrado según la Secretaría de Salud') <> 2 then raise exception 'FALLA: excluir'; end if;
  if reps_excluir(array['6800100004'], 'Otra vez') <> 0 then raise exception 'FALLA: excluir dos veces'; end if;
  select count(*) into n from reps_prospectos_depurados(p_departamento => '68');
  if n <> 1 then raise exception 'FALLA: siguen saliendo excluidos (%)', n; end if;
  if jsonb_array_length(reps_excluidos_lista()) <> 2 then raise exception 'FALLA: lista de excluidos'; end if;
  begin
    perform reps_restaurar('6800100004');
    raise exception 'FALLA: el vendedor restauró';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: excluir';
end $$;
do $$ begin
  insert into reps_excluidos (codigo_habilitacion, motivo) values ('6800100003', 'directo');
  raise exception 'FALLA: escribió directo en excluidos';
exception when insufficient_privilege then raise notice 'OK: sin escritura directa';
end $$;

-- 4. El administrador restaura; vuelve a salir.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ declare n int; begin
  perform reps_restaurar('6800100004');
  select count(*) into n from reps_prospectos_depurados(p_departamento => '68');
  if n <> 2 then raise exception 'FALLA: restaurar (%)', n; end if;
  raise notice 'OK: restaurar';
end $$;

-- 5. Informe de carga: solo números y solo con «importar».
do $$ begin
  perform reps_registrar_carga('{"prestadores": 10, "sin_nit": 2}');
  begin
    perform reps_registrar_carga('{"nota": "texto"}');
    raise exception 'FALLA: aceptó texto en el informe';
  exception when sqlstate '22023' then null;
  end;
  if (select informe ->> 'sin_nit' from reps_cargas order by id desc limit 1) <> '2' then raise exception 'FALLA: informe'; end if;
  raise notice 'OK: informe de carga';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  perform reps_registrar_carga('{"prestadores": 1}');
  raise exception 'FALLA: el vendedor registró una carga';
exception when insufficient_privilege then raise notice 'OK: el vendedor no registra cargas';
end $$;

-- 6. Auditoría
reset role;
do $$ begin
  if (select count(*) from auditoria where tabla = 'reps_excluidos') <> 3 then raise exception 'FALLA: auditoría de excluidos'; end if;
  raise notice 'REPS DEPURACION OK';
end $$;
