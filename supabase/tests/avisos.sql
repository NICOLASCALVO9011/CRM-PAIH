-- Pruebas de las solicitudes de contacto y los avisos. Correr después de flujo.sql y seguridad.sql.
\set ON_ERROR_STOP on
reset role;

-- 1. Nadie del equipo (ni anónimos) puede registrar solicitudes ni procesar la cola directamente.
insert into vault.decrypted_secrets values ('contacto_clave', 'clave-del-formulario-de-prueba-123');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform registrar_solicitud_contacto('{"nombre":"X","entidad":"Y","correo":"a@b.co","autoriza_datos":true}', 'clave-del-formulario-de-prueba-123');
  raise exception 'FALLA: el comercial registró una solicitud';
exception when insufficient_privilege then raise notice 'OK: el equipo no registra solicitudes por la API'; end $$;
do $$ begin perform procesar_avisos(); raise exception 'FALLA: el comercial procesó avisos';
exception when insufficient_privilege then raise notice 'OK: solo la tarea programada envía'; end $$;
do $$ begin
  if (select count(*) from avisos) > 0 then raise exception 'FALLA: el comercial ve la cola'; end if;
  raise notice 'OK: el comercial no ve la cola de avisos';
end $$;
reset role;
set role anon;
do $$ begin perform registrar_solicitud_contacto('{"nombre":"X","entidad":"Y","correo":"a@b.co","autoriza_datos":true}', 'adivinada');
  raise exception 'FALLA: anónimo registró sin la clave';
exception when insufficient_privilege then raise notice 'OK: sin la clave del formulario no se registra nada'; end $$;
do $$ begin perform registrar_solicitud_contacto('{"nombre":"X","entidad":"Y","correo":"a@b.co","autoriza_datos":true}', null);
  raise exception 'FALLA: anónimo registró sin clave';
exception when insufficient_privilege then raise notice 'OK: sin clave no se registra nada'; end $$;
do $$ begin perform encolar_aviso(null, 'prueba', 'x', 'y'); raise exception 'FALLA: anónimo encoló';
exception when insufficient_privilege then raise notice 'OK: anónimo no encola avisos'; end $$;
reset role;

-- 2. Solicitud de una entidad nueva: crea entidad, contacto, oportunidad, tarea y aviso al admin.
set role anon;
reset request.jwt.claim.sub;
select registrar_solicitud_contacto('{"nombre":"Ana Ruiz","cargo":"Gerente","entidad":"Clínica Nueva","nit":"800.111.222","ciudad":"Pasto","correo":"Ana@Nueva.co","telefono":"300 123 4567","mensaje":"Queremos ver los tableros","autoriza_datos":true}', 'clave-del-formulario-de-prueba-123');
reset role;
do $$ declare v_e entidades; begin
  select * into v_e from entidades where nombre = 'Clínica Nueva';
  if v_e.id is null or v_e.origen <> 'web' or v_e.nit <> '800111222-' || dv_nit('800111222') then raise exception 'FALLA: entidad %', v_e; end if;
  if v_e.responsable_id <> '00000000-0000-0000-0000-000000000001' then raise exception 'FALLA: responsable %', v_e.responsable_id; end if;
  if not exists (select 1 from contactos where entidad_id = v_e.id and correo = 'ana@nueva.co') then raise exception 'FALLA: contacto'; end if;
  if not exists (select 1 from oportunidades where entidad_id = v_e.id and etapa = 'prospecto' and responsable_id = v_e.responsable_id) then raise exception 'FALLA: oportunidad'; end if;
  if not exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.entidad_id = v_e.id and not t.hecha) then raise exception 'FALLA: tarea'; end if;
  if not exists (select 1 from avisos where correo = 'admin@paih.co' and asunto like '%Clínica Nueva%' and estado = 'pendiente') then raise exception 'FALLA: aviso'; end if;
  raise notice 'OK: solicitud nueva crea entidad, contacto, oportunidad, tarea y aviso';
end $$;

-- 3. Solicitud de una entidad existente (por NIT): avisa al responsable de su oportunidad, sin duplicar.
create temp table antes as select count(*) n from oportunidades;
grant select on antes to anon;
set role anon;
select registrar_solicitud_contacto('{"nombre":"Dra. Gerente","entidad":"Otro nombre","nit":"900123456","correo":"gerente@prueba.co","autoriza_datos":true}', 'clave-del-formulario-de-prueba-123');
reset role;
do $$ begin
  if (select count(*) from entidades where nombre in ('Clínica Prueba', 'Otro nombre')) <> 1 then raise exception 'FALLA: duplicó la entidad'; end if;
  if (select count(*) from oportunidades) <> (select n from antes) then raise exception 'FALLA: creó otra oportunidad'; end if;
  if not exists (select 1 from avisos where asunto like '%Clínica Prueba%') then raise exception 'FALLA: sin aviso para entidad existente'; end if;
  raise notice 'OK: entidad existente se reconoce por NIT';
end $$;

-- 4. Validaciones y freno contra abuso.
set role anon;
do $$ begin perform registrar_solicitud_contacto('{"nombre":"X","entidad":"Y","correo":"a@b.co"}', 'clave-del-formulario-de-prueba-123'); raise exception 'FALLA: sin autorización de datos';
exception when invalid_parameter_value then raise notice 'OK: exige autorización de datos'; end $$;
do $$ begin perform registrar_solicitud_contacto('{"nombre":"X","entidad":"Y","autoriza_datos":true}', 'clave-del-formulario-de-prueba-123'); raise exception 'FALLA: sin correo ni teléfono';
exception when invalid_parameter_value then raise notice 'OK: exige correo o teléfono'; end $$;
select registrar_solicitud_contacto('{"nombre":"Spam","entidad":"Spam SAS","correo":"spam@x.co","autoriza_datos":true}', 'clave-del-formulario-de-prueba-123');
select registrar_solicitud_contacto('{"nombre":"Spam","entidad":"Spam SAS","correo":"spam@x.co","autoriza_datos":true}', 'clave-del-formulario-de-prueba-123');
select registrar_solicitud_contacto('{"nombre":"Spam","entidad":"Spam SAS","correo":"spam@x.co","autoriza_datos":true}', 'clave-del-formulario-de-prueba-123');
do $$ begin perform registrar_solicitud_contacto('{"nombre":"Spam","entidad":"Spam SAS","correo":"spam@x.co","autoriza_datos":true}', 'clave-del-formulario-de-prueba-123');
  raise exception 'FALLA: no frenó la cuarta solicitud';
exception when program_limit_exceeded then raise notice 'OK: máximo 3 solicitudes por correo al día'; end $$;
reset role;

-- 5. Envío: sin clave no sale nada; con clave sale por Resend y se marca enviado al responder 200.
do $$ begin
  if procesar_avisos() <> 0 then raise exception 'FALLA: envió sin clave'; end if;
  raise notice 'OK: sin clave los avisos esperan';
end $$;
insert into vault.decrypted_secrets values ('resend_api_key', 're_prueba');
do $$ declare n int := 0; k int; begin
  -- Salen hasta 20 por llamada: se llama hasta vaciar la cola.
  loop k := procesar_avisos(); n := n + k; exit when k < 20; end loop;
  if n = 0 or exists (select 1 from avisos where estado = 'pendiente') then raise exception 'FALLA: no envió (%)', n; end if;
  if not exists (select 1 from net.enviados where url = 'https://api.resend.com/emails' and headers ->> 'Authorization' = 'Bearer re_prueba'
                 and body -> 'to' ->> 0 = 'admin@paih.co') then raise exception 'FALLA: llamada a Resend'; end if;
  raise notice 'OK: % avisos enviados a Resend', n;
end $$;
insert into net._http_response (id, status_code, content) select request_id, 200, '{}' from avisos where estado = 'enviando' and correo = 'admin@paih.co';
insert into net._http_response (id, status_code, content) select request_id, 500, 'caído' from avisos where estado = 'enviando' and correo <> 'admin@paih.co';
select procesar_avisos();
do $$ begin
  if exists (select 1 from avisos where correo = 'admin@paih.co' and estado <> 'enviado') then raise exception 'FALLA: no marcó enviado'; end if;
  if (select intentos from avisos where correo <> 'admin@paih.co' limit 1) < 2 then raise exception 'FALLA: no reintentó el error'; end if;
  raise notice 'OK: enviado se marca y el error se reintenta';
end $$;

-- 6. Correo de prueba: solo director o administrador.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform probar_aviso(); raise exception 'FALLA: comercial probó avisos';
exception when insufficient_privilege then raise notice 'OK: comercial no prueba avisos'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select probar_aviso();
do $$ begin
  if not exists (select 1 from avisos where tipo = 'prueba') then raise exception 'FALLA: el director no ve su aviso de prueba'; end if;
  raise notice 'OK: el director encola y ve el aviso de prueba';
end $$;
reset role;
do $$ begin raise notice 'AVISOS OK'; end $$;
