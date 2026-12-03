-- Pruebas de los avisos de seguimiento. Correr después de avisos.sql y actividades.sql,
-- con la migración 20261210000000_avisos_diarios.sql ya aplicada.
\set ON_ERROR_STOP on
reset role;
delete from avisos;
-- Correos para todos (flujo.sql crea perfiles con correo).
update perfiles set activo = true;

-- 1. Nadie llama la revisión diaria ni encola por la API.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform revision_diaria(); raise exception 'FALLA: el comercial corrió la revisión';
exception when insufficient_privilege then raise notice 'OK: solo la tarea programada revisa'; end $$;
do $$ begin perform encolar_aviso_unico(auth.uid(), 'prueba', 'x', 'x', 'x'); raise exception 'FALLA: encoló';
exception when insufficient_privilege then raise notice 'OK: el comercial no encola'; end $$;

-- 2. Propuesta por aprobar: aviso a director y administrador, no a quien la envía.
insert into oportunidades (entidad_id, titulo) select id, 'Avisos' from entidades where nombre = 'Clínica Prueba';
select numero from enviar_propuesta((select id from oportunidades where titulo = 'Avisos'), null,
  '{"ent":{},"users":[],"rates":{"vigencia_dias":30}}', '{"paquete":"Esencial","usuarios":5,"implementacion":3000000,"mensual":800000,"primer_anio":12600000,"iva":false}') \gset
reset role;
do $$ declare n int; begin
  select count(*) into n from avisos where tipo = 'propuesta_por_aprobar';
  if n <> 2 then raise exception 'FALLA: % avisos por aprobar (esperaba 2)', n; end if;
  if exists (select 1 from avisos where tipo = 'propuesta_por_aprobar' and perfil_id = '00000000-0000-0000-0000-000000000002') then
    raise exception 'FALLA: avisó a quien envió';
  end if;
  raise notice 'OK: propuesta por aprobar avisa a la dirección';
end $$;

-- 3. Rechazada: aviso al comercial con el comentario. Versión nueva: nuevo aviso por aprobar.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select estado from revisar_propuesta((select id from propuestas where numero = :'numero'), false, 'Revise el descuento');
reset role;
do $$ begin
  if not exists (select 1 from avisos where tipo = 'propuesta_revisada' and perfil_id = '00000000-0000-0000-0000-000000000002'
                 and asunto like '%rechazada%' and texto like '%Revise el descuento%') then
    raise exception 'FALLA: no avisó el rechazo';
  end if;
  raise notice 'OK: rechazo avisa al comercial con el comentario';
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select version from enviar_propuesta((select id from oportunidades where titulo = 'Avisos'), (select id from propuestas where numero = :'numero'),
  '{"ent":{},"users":[],"rates":{"vigencia_dias":30}}', '{"paquete":"Esencial","usuarios":5,"implementacion":3000000,"mensual":750000,"primer_anio":12000000,"iva":false}');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select estado from revisar_propuesta((select id from propuestas where numero = :'numero'), true, '');
reset role;
do $$ declare n int; begin
  select count(*) into n from avisos where tipo = 'propuesta_por_aprobar';
  if n <> 4 then raise exception 'FALLA: % avisos por aprobar tras la v2 (esperaba 4)', n; end if;
  if not exists (select 1 from avisos where tipo = 'propuesta_revisada' and asunto like '%aprobada%') then
    raise exception 'FALLA: no avisó la aprobación';
  end if;
  raise notice 'OK: versión nueva vuelve a avisar y la aprobación llega al comercial';
end $$;

-- 4. Propuesta enviada hace 6 días sin respuesta: un solo aviso aunque la revisión corra dos veces.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select estado_cliente from estado_cliente_propuesta((select id from propuestas where numero = :'numero'), 'enviada');
reset role;
alter table propuestas disable trigger user;
update propuestas set enviada_cliente_en = now() - interval '6 days' where numero = :'numero';
alter table propuestas enable trigger user;
select revision_diaria() >= 1 as encolo;
select revision_diaria() as segunda_vez_sin_sin_respuesta \gset
do $$ declare n int; begin
  select count(*) into n from avisos where tipo = 'propuesta_sin_respuesta';
  if n <> 1 then raise exception 'FALLA: % avisos sin respuesta (esperaba 1)', n; end if;
  raise notice 'OK: propuesta sin respuesta avisa una sola vez';
end $$;

-- 5. Oportunidad quieta 20 días: aviso al responsable y a la dirección; tarea de retomar si no tiene.
insert into oportunidades (entidad_id, titulo, responsable_id)
  select id, 'Quieta', '00000000-0000-0000-0000-000000000002' from entidades where nombre = 'Clínica Prueba';
alter table oportunidades disable trigger user;
update oportunidades set actualizado_en = now() - interval '20 days', etapa_desde = now() - interval '20 days',
  creado_en = now() - interval '20 days' where titulo = 'Quieta';
alter table oportunidades enable trigger user;
update eventos set creado_en = now() - interval '20 days' where oportunidad_id = (select id from oportunidades where titulo = 'Quieta');
select revision_diaria();
do $$ declare n int; begin
  select count(*) into n from avisos a join oportunidades o on a.clave like 'quieta:' || o.id || ':%' where o.titulo = 'Quieta';
  if n < 2 then raise exception 'FALLA: % avisos de quieta (esperaba responsable y dirección)', n; end if;
  if not exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Quieta' and t.automatica and t.titulo like 'Retomar contacto%') then
    raise exception 'FALLA: no creó la tarea de retomar contacto';
  end if;
  raise notice 'OK: oportunidad quieta avisa y crea la tarea';
end $$;
-- Corre otra vez: no repite.
select revision_diaria();
do $$ declare n int; begin
  select count(*) into n from avisos a join oportunidades o on a.clave like 'quieta:' || o.id || ':%' where o.titulo = 'Quieta';
  if n > 3 then raise exception 'FALLA: repitió avisos de quieta (%)', n; end if;
  raise notice 'OK: no repite el aviso de quieta';
end $$;

-- 6. Resumen del día: llega a quien tiene tareas, una vez por día, con las vencidas primero.
insert into tareas (titulo, vence, responsable_id) values ('Llamar a la ESE vencida', current_date - 2, '00000000-0000-0000-0000-000000000002');
delete from avisos where tipo = 'resumen_diario';
select revision_diaria();
do $$ declare t text; begin
  select texto into t from avisos where tipo = 'resumen_diario' and perfil_id = '00000000-0000-0000-0000-000000000002';
  if t is null then raise exception 'FALLA: sin resumen para el comercial'; end if;
  if t not like '%VENCIDA%Llamar a la ESE vencida%' then raise exception 'FALLA: el resumen no trae la vencida: %', t; end if;
  if position('VENCIDA' in t) > position('Hoy:' in t) and position('Hoy:' in t) > 0 then raise exception 'FALLA: orden'; end if;
  raise notice 'OK: resumen diario con vencidas';
end $$;
select revision_diaria();
do $$ begin
  if (select count(*) from avisos where tipo = 'resumen_diario' and perfil_id = '00000000-0000-0000-0000-000000000002') <> 1 then
    raise exception 'FALLA: repitió el resumen';
  end if;
  raise notice 'OK: un resumen por día';
end $$;

-- 7. Apagar un tipo de aviso lo detiene.
update configuracion set aviso_resumen = false;
delete from avisos where tipo = 'resumen_diario';
select revision_diaria();
do $$ begin
  if exists (select 1 from avisos where tipo = 'resumen_diario') then raise exception 'FALLA: resumen apagado salió'; end if;
  raise notice 'OK: avisos apagados no salen';
end $$;
update configuracion set aviso_resumen = true;

-- 8. revisar_inactividad (la que llama la app) sigue funcionando para el equipo.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select revisar_inactividad() >= 0 as ok;
reset role;
do $$ begin raise notice 'AVISOS DIARIOS OK'; end $$;
