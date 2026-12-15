-- Pruebas del resumen diario y el informe semanal. Correr con 20270310000000_resumenes_automaticos.sql aplicada.
\set ON_ERROR_STOP on
reset role;
delete from avisos;
delete from automatizaciones_envios;
update perfiles set activo = true where id in ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003');
insert into auth.users (id, email, raw_user_meta_data, invited_at) values
 ('00000000-0000-0000-0000-000000000010', 'resumen@paih.co', '{"nombre":"Vendedora Resumen"}', now());
update perfiles set activo = true where id = '00000000-0000-0000-0000-000000000010';

-- Datos de la vendedora: una visita hoy, una tarea vencida y una oportunidad sin próximo paso (en rojo).
insert into entidades (nombre, ciudad, departamento, camas, responsable_id)
values ('Clínica Resumen', 'Tunja', 'Boyacá', 40, '00000000-0000-0000-0000-000000000010'),
       ('Hospital Riesgo', 'Duitama', 'Boyacá', 80, '00000000-0000-0000-0000-000000000010');
insert into contactos (entidad_id, nombre, cargo, es_gerente, rol_compra, correo, telefono)
select id, 'Dr. Resumen', 'Gerente', true, 'gerente', 'gerente@resumen.co', '3100000000' from entidades where nombre = 'Clínica Resumen';
insert into oportunidades (entidad_id, titulo, valor_mensual, responsable_id)
select id, 'Resumen 1', 700000, '00000000-0000-0000-0000-000000000010' from entidades where nombre = 'Clínica Resumen';
insert into oportunidades (entidad_id, titulo, valor_mensual, responsable_id)
select id, 'Riesgo 1', 1200000, '00000000-0000-0000-0000-000000000010' from entidades where nombre = 'Hospital Riesgo';
delete from tareas where oportunidad_id = (select id from oportunidades where titulo = 'Riesgo 1');
update oportunidades set etapa_desde = now() - interval '90 days' where titulo = 'Riesgo 1';
insert into tareas (oportunidad_id, titulo, tipo, vence, responsable_id)
select o.id, t.titulo, t.tipo, (now() at time zone 'America/Bogota')::date + t.d, '00000000-0000-0000-0000-000000000010'
from oportunidades o, (values ('Visita de presentación', 'visita', 0), ('Llamar por la demo', 'llamada', -3)) t(titulo, tipo, d)
where o.titulo = 'Resumen 1';
-- Una ganada y una perdida (para el informe; la base les pone la fecha de hoy).
insert into oportunidades (entidad_id, titulo, valor_mensual, responsable_id, etapa)
select id, 'Ganada semana', 950000, '00000000-0000-0000-0000-000000000010', 'ganada' from entidades where nombre = 'Clínica Resumen';
insert into oportunidades (entidad_id, titulo, valor_mensual, responsable_id, etapa, motivo_perdida, competidor)
select id, 'Perdida semana', 400000, '00000000-0000-0000-0000-000000000010', 'perdida', 'precio', 'Competidor X' from entidades where nombre = 'Hospital Riesgo';

-- 1. Nadie corre los envíos ni lee resúmenes ajenos por la API; la vista previa es solo de gerencia.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform procesar_automatizaciones(); raise exception 'FALLA: el vendedor corrió los envíos';
exception when insufficient_privilege then raise notice 'OK: solo la tarea programada envía'; end $$;
do $$ begin perform texto_resumen_diario('00000000-0000-0000-0000-000000000010', current_date); raise exception 'FALLA: leyó el resumen de otra persona';
exception when insufficient_privilege then raise notice 'OK: nadie lee el resumen de otro'; end $$;
do $$ begin perform texto_informe_semanal(current_date); raise exception 'FALLA: el vendedor leyó el informe';
exception when insufficient_privilege then raise notice 'OK: el vendedor no lee el informe'; end $$;
do $$ begin perform vista_previa_automatizacion('informe_semanal'); raise exception 'FALLA: vista previa sin gerencia';
exception when insufficient_privilege then raise notice 'OK: vista previa solo para gerencia'; end $$;
do $$ begin update configuracion set informe_hora = 3 where id = 1;
  if exists (select 1 from configuracion where informe_hora = 3) then raise exception 'FALLA: el vendedor cambió la configuración'; end if;
  raise notice 'OK: el vendedor no cambia la configuración';
end $$;

-- 2. El gerente comercial ve la vista previa y cambia la configuración; queda en la auditoría.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ declare t text := vista_previa_automatizacion('informe_semanal'); begin
  if t not like 'Semana del %GANADAS: %PERDIDAS: %PRONÓSTICO DE %' then raise exception 'FALLA: vista previa %', t; end if;
  raise notice 'OK: vista previa del informe';
end $$;
update configuracion set resumen_hora = 6, actualizado_en = now() where id = 1;
reset role;
do $$ begin
  if not exists (select 1 from auditoria where tabla = 'configuracion' and cambios ? 'resumen_hora'
                 and actor_id = '00000000-0000-0000-0000-000000000003') then
    raise exception 'FALLA: el cambio de hora no quedó en la auditoría';
  end if;
  raise notice 'OK: los cambios quedan en la auditoría';
end $$;
do $$ declare t text := texto_informe_semanal((now() at time zone 'America/Bogota')::date + 1); begin
  if t not like '%Ganada semana: $ 950.000 mensuales (Vendedora Resumen)%' or t not like '%Perdida semana: precio (Competidor X)%' then
    raise exception 'FALLA: informe %', t;
  end if;
  if t ilike '%comisi%' then raise exception 'FALLA: el informe habla de comisiones'; end if;
  raise notice 'OK: el informe trae ganadas y perdidas con motivo';
end $$;
-- Reglas de la configuración.
do $$ begin update configuracion set resumen_hora = 30 where id = 1; raise exception 'FALLA: aceptó hora 30';
exception when check_violation then raise notice 'OK: hora válida'; end $$;
do $$ begin update configuracion set resumen_roles = '{jefe}' where id = 1; raise exception 'FALLA: aceptó rol inválido';
exception when check_violation then raise notice 'OK: roles válidos'; end $$;

-- 3. Texto del resumen: solo lo de la persona.
do $$ declare t text := texto_resumen_diario('00000000-0000-0000-0000-000000000010', (now() at time zone 'America/Bogota')::date); begin
  if t not like '%VISITAS DE HOY (1)%' or t not like '%Clínica Resumen (Tunja) — Dr. Resumen, 3100000000%' then raise exception 'FALLA: visitas %', t; end if;
  if t not like '%TAREAS VENCIDAS (1)%' or t not like '%Llamar por la demo%' then raise exception 'FALLA: vencidas %', t; end if;
  if t not like '%OPORTUNIDADES EN RIESGO%Hospital Riesgo — Riesgo 1%' then raise exception 'FALLA: riesgo %', t; end if;
  if t like '%Hospital Mi Día%' or t like '%Clínica Prueba%' then raise exception 'FALLA: mostró oportunidades de otra persona %', t; end if;
  raise notice 'OK: el resumen trae visitas, vencidas y riesgo, solo de la persona';
end $$;

-- 4. El programador: a la hora configurada envía una vez; antes de la hora o fuera de los días, nada.
update configuracion set resumen_hora = 7, resumen_dias = '{1,2,3,4,5,6,7}', informe_semanal = true, informe_hora = 7,
  informe_dia = extract(isodow from (now() at time zone 'America/Bogota'))::smallint, informe_destinatarios = '{}' where id = 1;
do $$
declare
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  n int;
begin
  n := procesar_automatizaciones((v_hoy + time '06:50') at time zone 'America/Bogota');
  if n <> 0 then raise exception 'FALLA: envió antes de la hora (%)', n; end if;
  n := procesar_automatizaciones((v_hoy + time '07:05') at time zone 'America/Bogota');
  if n = 0 then raise exception 'FALLA: no envió a la hora'; end if;
  if not exists (select 1 from avisos where tipo = 'resumen_diario' and perfil_id = '00000000-0000-0000-0000-000000000010'
                 and texto like 'Buenos días, Vendedora.%VISITAS DE HOY%') then
    raise exception 'FALLA: no le llegó el resumen a la vendedora';
  end if;
  n := procesar_automatizaciones((v_hoy + time '07:20') at time zone 'America/Bogota');
  if n <> 0 then raise exception 'FALLA: envió dos veces (%)', n; end if;
  if (select count(*) from avisos where tipo = 'resumen_diario' and perfil_id = '00000000-0000-0000-0000-000000000010') <> 1 then
    raise exception 'FALLA: resumen repetido';
  end if;
  if (select enviados from automatizaciones_envios where tipo = 'resumen_diario' and fecha = v_hoy) < 1 then
    raise exception 'FALLA: no quedó el registro del envío';
  end if;
  raise notice 'OK: resumen diario a la hora, una sola vez';
end $$;

-- 5. Informe semanal: solo a quien tiene permiso de gerencia (admin y gerente comercial), nunca al vendedor.
do $$ begin
  if not exists (select 1 from avisos where tipo = 'informe_semanal' and perfil_id = '00000000-0000-0000-0000-000000000003') then
    raise exception 'FALLA: el gerente comercial no recibió el informe';
  end if;
  if not exists (select 1 from avisos where tipo = 'informe_semanal' and perfil_id = '00000000-0000-0000-0000-000000000001') then
    raise exception 'FALLA: el administrador no recibió el informe';
  end if;
  if exists (select 1 from avisos a join perfiles p on p.id = a.perfil_id where a.tipo = 'informe_semanal' and p.rol = 'comercial') then
    raise exception 'FALLA: un vendedor recibió el informe';
  end if;
  raise notice 'OK: informe semanal solo a la gerencia';
end $$;

-- 6. Destinatarios elegidos: solo esos, y un vendedor elegido por error no lo recibe.
delete from avisos; delete from automatizaciones_envios;
update configuracion set aviso_resumen = false,
  informe_destinatarios = '{00000000-0000-0000-0000-000000000003,00000000-0000-0000-0000-000000000002}' where id = 1;
do $$
declare v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  perform procesar_automatizaciones((v_hoy + time '08:00') at time zone 'America/Bogota');
  if exists (select 1 from avisos where tipo = 'resumen_diario') then raise exception 'FALLA: resumen apagado y se envió'; end if;
  if (select array_agg(perfil_id) from avisos where tipo = 'informe_semanal') <> '{00000000-0000-0000-0000-000000000003}'::uuid[] then
    raise exception 'FALLA: destinatarios %', (select array_agg(perfil_id) from avisos where tipo = 'informe_semanal');
  end if;
  raise notice 'OK: destinatarios elegidos y apagado respetados';
end $$;

-- 7. Fuera de la ventana de 3 horas no se pone al día; la revisión diaria ya no manda el resumen.
delete from avisos; delete from automatizaciones_envios;
update configuracion set aviso_resumen = true where id = 1;
do $$
declare v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if procesar_automatizaciones((v_hoy + time '15:00') at time zone 'America/Bogota') <> 0 then raise exception 'FALLA: envió a las 3 p. m.'; end if;
  perform revision_diaria();
  if exists (select 1 from avisos where tipo = 'resumen_diario') then raise exception 'FALLA: la revisión diaria mandó el resumen'; end if;
  raise notice 'OK: ventana de envío y revisión diaria sin resumen';
end $$;

-- 8. Prueba a mí mismo (gerencia), con freno.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select probar_automatizacion('informe_semanal');
reset role;
do $$ begin
  if not exists (select 1 from avisos where perfil_id = '00000000-0000-0000-0000-000000000003' and asunto like '[Prueba] Informe semanal%') then
    raise exception 'FALLA: no llegó la prueba';
  end if;
  raise notice 'OK: prueba a mi correo';
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform probar_automatizacion('resumen_diario'); raise exception 'FALLA: el vendedor envió pruebas';
exception when insufficient_privilege then raise notice 'OK: el vendedor no envía pruebas'; end $$;
do $$ begin perform 1 from automatizaciones_envios;
  if exists (select 1 from automatizaciones_envios) then raise exception 'FALLA: el vendedor ve el registro de envíos'; end if;
end $$;
reset role;

-- 9. Ninguna función nueva queda abierta a anónimos ni a PUBLIC; los envíos no los corre nadie con sesión.
do $$
declare v text;
begin
  select string_agg(p.oid::regprocedure::text, ', ') into v from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in ('perfil_tiene_permiso', 'texto_pesos', 'texto_resumen_diario', 'texto_informe_semanal', 'enviar_resumen_diario',
                      'destinatarios_informe_semanal', 'enviar_informe_semanal', 'procesar_automatizaciones', 'vista_previa_automatizacion',
                      'probar_automatizacion', 'estado_automatizaciones')
    and (has_function_privilege('anon', p.oid, 'execute') or p.proacl is null
         or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0)
         or (has_function_privilege('authenticated', p.oid, 'execute')
             and p.proname not in ('vista_previa_automatizacion', 'probar_automatizacion', 'estado_automatizaciones')));
  if v is not null then raise exception 'FALLA: funciones abiertas: %', v; end if;
  raise notice 'RESUMENES AUTOMATICOS OK';
end $$;
