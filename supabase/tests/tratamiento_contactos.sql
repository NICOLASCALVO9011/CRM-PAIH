-- Pruebas del tratamiento de los contactos. Correr con 20270416000000_tratamiento_contactos.sql aplicada (al final),
-- con los datos de flujo.sql, asistente_ia.sql y aceptacion_en_linea.sql.
\set ON_ERROR_STOP on
reset role;

-- 1. Los contactos que ya existían quedan sin tratamiento; la lista inicial trae Doctor, Doctora, Señor, Señora…
do $$ begin
  if exists (select 1 from contactos where tratamiento <> '') then raise exception 'FALLA: se llenó el tratamiento de contactos existentes'; end if;
  if jsonb_array_length((select tratamientos from configuracion where id = 1)) <> 8 then raise exception 'FALLA: lista inicial'; end if;
  raise notice 'OK: contactos existentes sin tratamiento y lista inicial';
end $$;

-- 2. Saludo concordado con el género; sin tratamiento, «Estimado(a)»; uno que ya no está en la lista se usa tal cual.
do $$ begin
  if saludo_contacto('Ana Pérez', 'Doctora') ->> 'saludo' <> 'Estimada Dra. Ana Pérez' then raise exception 'FALLA: doctora %', saludo_contacto('Ana Pérez', 'Doctora'); end if;
  if saludo_contacto('Luis Gómez', 'doctor') ->> 'saludo' <> 'Estimado Dr. Luis Gómez' then raise exception 'FALLA: doctor'; end if;
  if saludo_contacto('Luis Gómez', '') ->> 'saludo' <> 'Estimado(a) Luis Gómez' then raise exception 'FALLA: sin tratamiento'; end if;
  if saludo_contacto('Luis Gómez', 'Coronel') ->> 'saludo' <> 'Estimado(a) Coronel Luis Gómez' then raise exception 'FALLA: fuera de la lista'; end if;
  if saludo_contacto('Ana Pérez', 'Doctora') ->> 'abrev' <> 'Dra.' then raise exception 'FALLA: abreviatura'; end if;
  raise notice 'OK: saludo concordado';
end $$;

-- 3. La lista se valida: sin títulos repetidos ni vacíos, género f, m o vacío.
do $$ begin
  begin
    update configuracion set tratamientos = '[{"titulo":"Doctora","abrev":"Dra.","genero":"f"},{"titulo":"doctora","abrev":"Dra","genero":"f"}]' where id = 1;
    raise exception 'FALLA: aceptó repetidos';
  exception when check_violation then null; end;
  begin
    update configuracion set tratamientos = '[{"titulo":"Doctora","abrev":"Dra.","genero":"x"}]' where id = 1;
    raise exception 'FALLA: aceptó un género no válido';
  exception when check_violation then null; end;
  begin
    update configuracion set tratamientos = '[{"titulo":" ","abrev":"Dra.","genero":"f"}]' where id = 1;
    raise exception 'FALLA: aceptó un título vacío';
  exception when check_violation then null; end;
  begin
    update contactos set tratamiento = repeat('x', 31) where id = (select id from contactos limit 1);
    raise exception 'FALLA: aceptó un tratamiento larguísimo';
  exception when check_violation then null; end;
  raise notice 'OK: la lista se valida';
end $$;

-- 4. El vendedor no cambia la lista; el gerente comercial sí. El vendedor sí pone el tratamiento a un contacto.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
update configuracion set tratamientos = '[]' where id = 1;
update contactos set tratamiento = 'Doctora' where correo = 'gerente@clinicaprueba.co';
reset role;
do $$ begin
  if jsonb_array_length((select tratamientos from configuracion where id = 1)) <> 8 then raise exception 'FALLA: el vendedor cambió la lista'; end if;
  if (select tratamiento from contactos where correo = 'gerente@clinicaprueba.co') <> 'Doctora' then raise exception 'FALLA: el vendedor no puso el tratamiento'; end if;
  raise notice 'OK: permisos de la lista y del contacto';
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
update configuracion set tratamientos = tratamientos || '[{"titulo":"Magíster","abrev":"Mg.","genero":""}]' where id = 1;
reset role;
do $$ begin
  if jsonb_array_length((select tratamientos from configuracion where id = 1)) <> 9 then raise exception 'FALLA: el gerente comercial no cambió la lista'; end if;
  raise notice 'OK: el gerente comercial cambia la lista';
end $$;

-- 5. El asistente con IA recibe el tratamiento y el saludo del contacto.
update configuracion set asistente_activo = true, asistente_tope_dia = 500, asistente_tope_mes = 20000 where id = 1;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ declare r jsonb; c jsonb; begin
  r := asistente_iniciar((select id from oportunidades where titulo = 'Tableros ciclo de ingreso'), 'correo', '');
  select x into c from jsonb_array_elements(r -> 'datos' -> 'contactos') x where x ->> 'tratamiento' = 'Doctora';
  if c is null or c ->> 'saludo' not like 'Estimada Dra. %' then raise exception 'FALLA: asistente sin tratamiento %', r -> 'datos' -> 'contactos'; end if;
  raise notice 'OK: el asistente recibe el tratamiento';
end $$;
reset role;

-- 6. La propuesta en línea trae el tratamiento del gerente.
update contactos set tratamiento = 'Doctor' where es_gerente and entidad_id = (select id from entidades where nombre = 'Clínica Enlace');
do $$ begin
  perform set_config('prueba.token', (select e.token from propuesta_enlaces e join propuestas p on p.id = e.propuesta_id
    join oportunidades o on o.id = p.oportunidad_id where o.titulo = 'En línea Clínica Enlace' and e.activo limit 1), false);
end $$;
set role anon;
set request.jwt.claim.sub = '';
do $$ declare r jsonb; begin
  r := propuesta_publica(current_setting('prueba.token'), false);
  if r ->> 'gerente_tratamiento' <> 'Doctor' then raise exception 'FALLA: propuesta en línea sin tratamiento %', r; end if;
  raise notice 'OK: la propuesta en línea trae el tratamiento';
end $$;
reset role;

-- 7. Plantillas de fábrica: correos con {{saludo}}, WhatsApp de clientes con el nombre con tratamiento.
do $$ begin
  if exists (select 1 from plantillas_correo where cuerpo like 'Hola, {{gerente}}:%' or cuerpo like 'Buenos días, {{gerente}}:%') then raise exception 'FALLA: quedó un saludo de fábrica'; end if;
  if not exists (select 1 from plantillas_correo where cuerpo like '{{saludo}}:%') then raise exception 'FALLA: no hay plantillas con {{saludo}}'; end if;
  if exists (select 1 from whatsapp_plantillas where uso = 'clientes' and not activa and variables[1] = 'gerente' and cuerpo like 'Buen día {{1}}.%'
             and nombre in ('confirmar_reunion', 'seguimiento_propuesta', 'presentacion_paih')) then
    raise exception 'FALLA: WhatsApp de fábrica sin tratamiento';
  end if;
  raise notice 'OK: plantillas con el tratamiento';
end $$;
do $$ begin raise notice 'TRATAMIENTO CONTACTOS OK'; end $$;
