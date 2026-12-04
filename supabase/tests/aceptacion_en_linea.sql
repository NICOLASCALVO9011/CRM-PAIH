-- Pruebas de la aceptación en línea. Correr con 20270120000000_aceptacion_en_linea.sql aplicada (después de reps.sql).
-- Usuarios de flujo.sql: ...001 administrador, ...002 vendedor (comercial), ...003 gerente comercial (director).
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
delete from avisos;

-- Escenario: dos entidades con gerente, una oportunidad cada una y su propuesta aprobada y enviada.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into entidades (nombre, nit, ciudad, departamento, municipio_codigo, camas) values
  ('Clínica Enlace', '901555777-1', 'Santiago de Cali', 'Valle del Cauca', '76001', 60),
  ('Clínica Regla', '901555888-4', 'Santiago de Cali', 'Valle del Cauca', '76001', 30);
insert into contactos (entidad_id, nombre, cargo, correo, es_gerente, rol_compra)
select id, 'Gerente ' || nombre, 'Gerente general', 'g' || left(md5(nombre), 6) || '@clinica.co', true, 'gerente' from entidades where nombre in ('Clínica Enlace', 'Clínica Regla');
insert into oportunidades (entidad_id, titulo, etapa)
select id, 'En línea ' || nombre, 'demo' from entidades where nombre in ('Clínica Enlace', 'Clínica Regla');
insert into tareas (oportunidad_id, titulo, vence) select id, 'Llamar', current_date + 1 from oportunidades where titulo like 'En línea %';
select count(*) from (
  select enviar_propuesta(o.id, null, '{"ent":{},"users":[],"rates":{"vigencia_dias":30}}',
    '{"paquete":"Esencial","usuarios":7,"implementacion":4000000,"mensual":900000,"primer_anio":14800000,"iva":false}')
  from oportunidades o where o.titulo like 'En línea %') x;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select count(*) from (select revisar_propuesta(p.id, true, '') from propuestas p join oportunidades o on o.id = p.oportunidad_id
  where o.titulo like 'En línea %' and p.estado = 'pendiente') x;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select count(*) from (select estado_cliente_propuesta(p.id, 'enviada') from propuestas p join oportunidades o on o.id = p.oportunidad_id
  where o.titulo like 'En línea %') x;

-- 1. El vendedor crea el enlace; pedirlo otra vez devuelve el mismo.
create temp table t_tok (nombre text, token text);
grant all on t_tok to authenticated, anon;
insert into t_tok select e.nombre, enlace_propuesta(p.id) from propuestas p join oportunidades o on o.id = p.oportunidad_id join entidades e on e.id = o.entidad_id
  where o.titulo like 'En línea %';
do $$ begin
  if (select count(*) from t_tok where token ~ '^[a-f0-9]{64}$') <> 2 then raise exception 'FALLA: token'; end if;
  if enlace_propuesta((select p.id from propuestas p join oportunidades o on o.id = p.oportunidad_id where o.titulo = 'En línea Clínica Enlace'))
     <> (select token from t_tok where nombre = 'Clínica Enlace') then raise exception 'FALLA: no reutiliza el enlace'; end if;
  if not exists (select 1 from propuesta_enlaces) then raise exception 'FALLA: no ve sus enlaces'; end if;
  begin update propuesta_enlaces set activo = false; raise exception 'FALLA: editó directo';
  exception when insufficient_privilege then null; end;
  raise notice 'OK: el vendedor crea el enlace';
end $$;

-- 2. Un visitante sin sesión ve la propuesta; la visita queda en el historial una vez por día.
set role anon;
set request.jwt.claim.sub = '';
do $$ declare r jsonb; t text := (select token from t_tok where nombre = 'Clínica Enlace'); begin
  r := propuesta_publica(t);
  if not (r->>'existe')::boolean or r->>'entidad' <> 'Clínica Enlace' or r->'cotizacion' is null or r->>'estado' <> 'aprobada' then
    raise exception 'FALLA: propuesta pública %', r;
  end if;
  if r->>'gerente' <> 'Gerente Clínica Enlace' then raise exception 'FALLA: gerente %', r->>'gerente'; end if;
  r := propuesta_publica(t);
  r := propuesta_publica('0000000000000000000000000000000000000000000000000000000000000000');
  if (r->>'existe')::boolean then raise exception 'FALLA: token inventado'; end if;
  raise notice 'OK: el cliente ve la propuesta con el enlace';
end $$;
do $$ begin perform 1 from propuesta_enlaces; raise exception 'FALLA: anónimo lee enlaces';
exception when insufficient_privilege then raise notice 'OK: el anónimo no lee la tabla de enlaces'; end $$;
do $$ begin perform enlace_propuesta((select gen_random_uuid())); raise exception 'FALLA: anónimo crea enlaces';
exception when insufficient_privilege then raise notice 'OK: el anónimo no crea enlaces'; end $$;
reset role;
do $$ begin
  if (select vistas from propuesta_enlaces e join t_tok t using (token) where t.nombre = 'Clínica Enlace') <> 2 then raise exception 'FALLA: vistas'; end if;
  if (select count(*) from eventos where detalle like '%la abrió en línea%') <> 1 then raise exception 'FALLA: eventos de vista'; end if;
  if (select count(*) from avisos where tipo = 'propuesta_vista') <> 1 then raise exception 'FALLA: aviso de vista'; end if;
  raise notice 'OK: visitas, historial y aviso de vista';
end $$;
-- Quien es del equipo no cuenta como visita.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select (propuesta_publica((select token from t_tok where nombre = 'Clínica Enlace'), false))->>'existe';
reset role;
do $$ begin
  if (select vistas from propuesta_enlaces e join t_tok t using (token) where t.nombre = 'Clínica Enlace') <> 2 then raise exception 'FALLA: el equipo contó como visita'; end if;
end $$;

-- 3. Pregunta del cliente: tarea y aviso para el responsable; máximo 5 por día.
set role anon;
do $$ declare t text := (select token from t_tok where nombre = 'Clínica Enlace'); begin
  begin perform propuesta_preguntar(t, ''); raise exception 'FALLA: pregunta vacía';
  exception when invalid_parameter_value then null; end;
  perform propuesta_preguntar(t, '¿Incluye capacitación presencial?', 'Dra. Gerente 3001234567');
  perform propuesta_preguntar(t, 'pregunta 2'); perform propuesta_preguntar(t, 'pregunta 3'); perform propuesta_preguntar(t, 'pregunta 4'); perform propuesta_preguntar(t, 'pregunta 5');
  begin perform propuesta_preguntar(t, 'pregunta 6'); raise exception 'FALLA: sin límite';
  exception when invalid_parameter_value then null; end;
  raise notice 'OK: preguntas con límite diario';
end $$;
reset role;
do $$ begin
  if not exists (select 1 from tareas where titulo like 'Responder la pregunta%capacitación presencial%' and responsable_id = '00000000-0000-0000-0000-000000000002' and not hecha) then
    raise exception 'FALLA: tarea de la pregunta';
  end if;
  if not exists (select 1 from avisos where tipo = 'propuesta_pregunta' and texto like '%capacitación presencial%') then raise exception 'FALLA: aviso de pregunta'; end if;
  raise notice 'OK: la pregunta llega como tarea y aviso';
end $$;

-- 4. Aceptar: pide nombre, cargo y confirmación; la oportunidad pasa a Ganada.
set role anon;
do $$ declare t text := (select token from t_tok where nombre = 'Clínica Enlace'); r jsonb; begin
  begin perform propuesta_aceptar(t, 'Ana', 'Gerente', false); raise exception 'FALLA: sin confirmar';
  exception when invalid_parameter_value then null; end;
  begin perform propuesta_aceptar(t, '', 'Gerente', true); raise exception 'FALLA: sin nombre';
  exception when invalid_parameter_value then null; end;
  r := propuesta_aceptar(t, 'Ana María Ruiz', 'Gerente general', true);
  if not (r->>'ok')::boolean or (r->>'ya')::boolean then raise exception 'FALLA: aceptar %', r; end if;
  r := propuesta_aceptar(t, 'Otra persona', 'Otro', true);
  if not (r->>'ya')::boolean then raise exception 'FALLA: doble aceptación'; end if;
  raise notice 'OK: el cliente acepta';
end $$;
reset role;
do $$ begin
  if (select estado_cliente from propuestas p join oportunidades o on o.id = p.oportunidad_id where o.titulo = 'En línea Clínica Enlace') <> 'aceptada' then raise exception 'FALLA: estado'; end if;
  if (select etapa from oportunidades where titulo = 'En línea Clínica Enlace') <> 'ganada' then raise exception 'FALLA: no quedó ganada'; end if;
  if (select aceptada_nombre from propuesta_enlaces e join t_tok t using (token) where t.nombre = 'Clínica Enlace') <> 'Ana María Ruiz' then raise exception 'FALLA: firma'; end if;
  if exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'En línea Clínica Enlace' and t.automatica and not t.hecha and t.titulo like '%seguimiento%') then
    raise exception 'FALLA: seguimientos abiertos';
  end if;
  if not exists (select 1 from eventos where detalle like '%aceptada en línea por Ana María Ruiz (Gerente general)%') then raise exception 'FALLA: historial'; end if;
  if not exists (select 1 from avisos where tipo = 'propuesta_aceptada') then raise exception 'FALLA: aviso de aceptación'; end if;
  raise notice 'OK: aceptada, ganada, seguimientos cerrados y aviso';
end $$;

-- 5. Si una regla impide pasar a Ganada, la aceptación se guarda y queda una tarea.
create function pg_temp.bloquear_ganada() returns trigger language plpgsql as $$
begin
  if new.titulo = 'En línea Clínica Regla' and new.etapa = 'ganada' then raise exception 'Regla de prueba: falta un dato'; end if;
  return new;
end $$;
create trigger prueba_bloquear_ganada before update of etapa on oportunidades for each row execute function pg_temp.bloquear_ganada();
set role anon;
select (propuesta_aceptar((select token from t_tok where nombre = 'Clínica Regla'), 'Luis Pérez', 'Gerente', true))->>'ok';
reset role;
do $$ begin
  if (select estado_cliente from propuestas p join oportunidades o on o.id = p.oportunidad_id where o.titulo = 'En línea Clínica Regla') <> 'aceptada' then raise exception 'FALLA: no guardó la aceptación'; end if;
  if (select etapa from oportunidades where titulo = 'En línea Clínica Regla') = 'ganada' then raise exception 'FALLA: no debía pasar'; end if;
  if not exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'En línea Clínica Regla' and t.titulo like 'Pasar a Ganada%' and not t.hecha) then
    raise exception 'FALLA: tarea para terminar';
  end if;
  raise notice 'OK: con regla pendiente queda la tarea para pasar a Ganada';
end $$;
drop trigger prueba_bloquear_ganada on oportunidades;

-- 6. Cambiar el enlace invalida el anterior; sin permiso «propuestas» no se crean enlaces.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ declare viejo text := (select token from t_tok where nombre = 'Clínica Regla'); nuevo text; begin
  nuevo := enlace_propuesta((select p.id from propuestas p join oportunidades o on o.id = p.oportunidad_id where o.titulo = 'En línea Clínica Regla'), true);
  if nuevo = viejo then raise exception 'FALLA: no cambió'; end if;
  if (propuesta_publica(viejo, false)->>'existe')::boolean then raise exception 'FALLA: el viejo sigue sirviendo'; end if;
  if not (propuesta_publica(nuevo, false)->>'existe')::boolean then raise exception 'FALLA: el nuevo no sirve'; end if;
  raise notice 'OK: cambiar el enlace';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update permisos_rol set permitido = false where rol = 'comercial' and permiso = 'propuestas';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform enlace_propuesta((select p.id from propuestas p join oportunidades o on o.id = p.oportunidad_id where o.titulo = 'En línea Clínica Regla'));
  raise exception 'FALLA: sin permiso creó enlace';
exception when insufficient_privilege then raise notice 'OK: sin permiso no crea enlaces'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update permisos_rol set permitido = true where rol = 'comercial' and permiso = 'propuestas';

reset role;
set request.jwt.claim.sub = '';
do $$ begin
  if not exists (select 1 from plantillas_correo where nombre = 'Envío de propuesta' and cuerpo like '%{{enlace_propuesta}}%') then
    raise exception 'FALLA: plantilla con enlace';
  end if;
end $$;
\echo ACEPTACION OK
