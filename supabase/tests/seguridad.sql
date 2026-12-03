-- Pruebas de seguridad. Correr después de flujo.sql (usa sus usuarios y datos).
-- Cada bloque intenta un abuso por la API y debe ser rechazado.
\set ON_ERROR_STOP on
reset role;

-- 1. Alguien se registra sin invitación (registro abierto encendido por error): queda inactivo.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'intruso@gmail.com');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000aa';
do $$ begin
  if (select count(*) from entidades) > 0 then raise exception 'FALLA: el intruso ve entidades'; end if;
  if (select count(*) from contactos) > 0 then raise exception 'FALLA: el intruso ve contactos'; end if;
  if public.es_miembro() then raise exception 'FALLA: el intruso es miembro'; end if;
  raise notice 'OK: registro sin invitación queda sin acceso';
end $$;
do $$ begin perform enviar_propuesta((select id from oportunidades limit 1), null, '{}', '{}'); raise exception 'FALLA: intruso envió propuesta';
exception when insufficient_privilege then raise notice 'OK: intruso no envía propuestas'; end $$;
reset role;

-- 2. El comercial no puede borrar entidades ni oportunidades (ni su historial).
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into entidades (nombre) values ('Para borrar');
insert into oportunidades (entidad_id, titulo, etapa) select id, 'Borrable', 'negociacion' from entidades where nombre = 'Para borrar';
do $$ begin
  delete from oportunidades where titulo = 'Borrable';
  if found then raise exception 'FALLA: el comercial borró una oportunidad'; end if;
  delete from entidades where nombre = 'Para borrar';
  if found then raise exception 'FALLA: el comercial borró una entidad'; end if;
  raise notice 'OK: el comercial no borra entidades ni oportunidades';
end $$;
-- El director sí puede.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  delete from entidades where nombre = 'Para borrar';
  if not found then raise exception 'FALLA: el director no pudo borrar'; end if;
  raise notice 'OK: el director borra';
end $$;

-- 3. Textos gigantes rechazados.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin insert into entidades (nombre, notas) values ('Grande', repeat('x', 6000000)); raise exception 'FALLA: aceptó 6 MB de notas';
exception when check_violation then raise notice 'OK: notas gigantes rechazadas'; end $$;
do $$ begin perform enviar_propuesta((select id from oportunidades where titulo = 'Ampliación'), null,
  jsonb_build_object('users', (select jsonb_agg(repeat('y', 1000)) from generate_series(1, 500))), '{}');
  raise exception 'FALLA: aceptó una cotización de 500 KB';
exception when check_violation then raise notice 'OK: cotización gigante rechazada'; end $$;

-- 4. Tarifas con código (XSS) rechazadas en la cotización y en la configuración.
do $$ begin perform enviar_propuesta((select id from oportunidades where titulo = 'Ampliación'), null,
  '{"rates":{"usu_esencial":"<img src=x onerror=alert(1)>"}}', '{}');
  raise exception 'FALLA: aceptó tarifas con código';
exception when check_violation then raise notice 'OK: tarifas con código rechazadas en la propuesta'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin update configuracion set tarifas = '{"usu_esencial":"<script>"}' where id = 1; raise exception 'FALLA: aceptó tarifas con código';
exception when check_violation then raise notice 'OK: tarifas con código rechazadas en configuración'; end $$;
update configuracion set tarifas = '{"usu_esencial":12,"desc_anual":10.5}' where id = 1;

-- 5. Nadie se sube el rol ni se activa solo.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000aa';
do $$ begin update perfiles set activo = true, rol = 'admin' where id = auth.uid();
  if found then raise exception 'FALLA: se activó solo'; end if; raise notice 'OK: no se activa solo';
exception when insufficient_privilege then raise notice 'OK: no se activa solo'; end $$;

-- 7. «Ganada» exige propuesta aceptada.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into oportunidades (entidad_id, titulo, etapa) select id, 'Sin propuesta', 'negociacion' from entidades limit 1;
do $$ begin update oportunidades set etapa = 'ganada' where titulo = 'Sin propuesta'; raise exception 'FALLA: ganada sin propuesta aceptada';
exception when check_violation then raise notice 'OK: ganada exige propuesta aceptada'; end $$;
do $$ begin insert into oportunidades (entidad_id, titulo, etapa) select id, 'Ganada directa', 'ganada' from entidades limit 1;
  raise exception 'FALLA: comercial creó una ganada';
exception when insufficient_privilege then raise notice 'OK: comercial no crea oportunidades ganadas'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
insert into oportunidades (entidad_id, titulo, etapa) select id, 'Cliente antiguo', 'ganada' from entidades limit 1;
do $$ begin if not exists (select 1 from oportunidades where titulo = 'Cliente antiguo' and etapa = 'ganada') then
  raise exception 'FALLA: el director no cargó un cliente antiguo'; end if; raise notice 'OK: director carga clientes ya ganados'; end $$;

-- 8. El director no aprueba su propia propuesta mientras haya otro aprobador.
select numero from enviar_propuesta((select id from oportunidades where titulo = 'Sin propuesta'), null, '{"rates":{}}', '{}');
do $$ begin perform revisar_propuesta((select id from propuestas where oportunidad_id = (select id from oportunidades where titulo = 'Sin propuesta')), true, '');
  raise exception 'FALLA: el director aprobó su propia propuesta';
exception when insufficient_privilege then raise notice 'OK: el director no aprueba la suya'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select estado from revisar_propuesta((select id from propuestas where oportunidad_id = (select id from oportunidades where titulo = 'Sin propuesta')), true, '');
reset role;

-- 6. Anónimo no ejecuta funciones.
reset role; set role anon;
do $$ begin perform public.es_miembro(); raise exception 'FALLA: anon ejecuta funciones';
exception when insufficient_privilege then raise notice 'OK: anon no ejecuta funciones'; end $$;
reset role;
\echo SEGURIDAD OK
