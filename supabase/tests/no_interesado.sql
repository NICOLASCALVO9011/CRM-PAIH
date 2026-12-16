-- Pruebas de «No está interesado» (20270415100000_no_interesado.sql).
-- Usuarios de flujo.sql: ...001 administrador, ...002 vendedor, ...003 gerente comercial.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

insert into oportunidades (entidad_id, titulo, valor_mensual)
  select id, 'No interesado 1', 800000 from entidades where nombre = 'Clínica Prueba';
insert into tareas (oportunidad_id, titulo, tipo, vence, responsable_id)
  select id, 'Llamar al gerente', 'llamada', current_date + 2, '00000000-0000-0000-0000-000000000002'
  from oportunidades where titulo = 'No interesado 1';
insert into tareas (oportunidad_id, titulo, tipo, vence, responsable_id)
  select id, 'Enviar información', 'correo', current_date + 5, '00000000-0000-0000-0000-000000000002'
  from oportunidades where titulo = 'No interesado 1';

-- 1. Sin motivo: no deja cerrar.
do $$ begin
  perform registrar_no_interesado((select id from oportunidades where titulo = 'No interesado 1'),
    'correo', 'Dijo que no le interesa', null, null, '{}'::jsonb);
  raise exception 'FALLA: cerró sin motivo';
exception when raise_exception then
  if sqlerrm not like 'Elija por qué no está interesado%' then raise; end if;
  raise notice 'OK: exige motivo';
end $$;

-- 2. Cumplir la tarea con «No está interesado»: no pide próximo paso, pierde la oportunidad,
--    cierra las demás tareas y agenda «Reactivar» en la fecha elegida.
select registrar_no_interesado((select id from oportunidades where titulo = 'No interesado 1'),
  'correo', 'El gerente dice que este año no hay presupuesto', null,
  (select id from tareas where titulo = 'Llamar al gerente'),
  jsonb_build_object('motivo', 'presupuesto', 'reactivar_en', current_date + 180)) is not null as cerrada;
do $$ declare o oportunidades; begin
  select * into o from oportunidades where titulo = 'No interesado 1';
  if o.etapa <> 'perdida' or o.motivo_perdida <> 'presupuesto' or o.reactivar_en <> current_date + 180 then
    raise exception 'FALLA: no quedó perdida %', row_to_json(o);
  end if;
  if o.comentario_perdida <> 'El gerente dice que este año no hay presupuesto' then raise exception 'FALLA: sin comentario'; end if;
  if not exists (select 1 from eventos where oportunidad_id = o.id and tipo = 'actividad' and resultado = 'no_interesado') then
    raise exception 'FALLA: sin actividad';
  end if;
  if (select resultado from tareas where titulo = 'Llamar al gerente') <> 'El gerente dice que este año no hay presupuesto' then
    raise exception 'FALLA: la tarea no quedó cumplida con el resumen';
  end if;
  if exists (select 1 from tareas where oportunidad_id = o.id and not hecha and titulo not like 'Reactivar %') then
    raise exception 'FALLA: quedaron tareas pendientes';
  end if;
  if (select resultado from tareas where titulo = 'Enviar información') not like '%se marcó como perdida%' then
    raise exception 'FALLA: la otra tarea no tiene la nota';
  end if;
  if (select count(*) from tareas where oportunidad_id = o.id and not hecha and titulo like 'Reactivar %' and vence = current_date + 180) <> 1 then
    raise exception 'FALLA: no agendó la reactivación';
  end if;
  raise notice 'OK: no interesado cierra como perdida, cierra tareas y agenda reactivar';
end $$;

-- 3. Sin fecha para volver a intentar: no queda ninguna tarea pendiente.
insert into oportunidades (entidad_id, titulo) select id, 'No interesado 2' from entidades where nombre = 'Clínica Prueba';
select registrar_no_interesado((select id from oportunidades where titulo = 'No interesado 2'),
  'llamada', 'Ya trabaja con otro proveedor', null, null,
  jsonb_build_object('motivo', 'otro_proveedor', 'competidor', ' Analítica ABC ', 'comentario', 'Contrato hasta 2028')) is not null;
do $$ begin
  if exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'No interesado 2' and not t.hecha) then
    raise exception 'FALLA: quedó una tarea pendiente';
  end if;
  if (select competidor from oportunidades where titulo = 'No interesado 2') <> 'Analítica ABC' then raise exception 'FALLA: competidor'; end if;
  raise notice 'OK: sin fecha no agenda nada';
end $$;

-- 4. Ya perdida: no se puede repetir.
do $$ begin
  perform registrar_no_interesado((select id from oportunidades where titulo = 'No interesado 2'),
    'llamada', 'Otra vez', null, null, '{"motivo":"otro"}'::jsonb);
  raise exception 'FALLA: cerró dos veces';
exception when raise_exception then
  if sqlerrm not like 'La oportunidad ya está cerrada%' then raise; end if;
  raise notice 'OK: no cierra dos veces';
end $$;

-- 5. Marcar perdida desde el embudo también cierra las tareas pendientes (las automáticas se borran).
insert into oportunidades (entidad_id, titulo) select id, 'No interesado 3' from entidades where nombre = 'Clínica Prueba';
insert into tareas (oportunidad_id, titulo, tipo, vence) select id, 'Agendar demo', 'llamada', current_date + 3 from oportunidades where titulo = 'No interesado 3';
reset role;
insert into tareas (oportunidad_id, titulo, tipo, vence, automatica)
  select id, 'Retomar contacto automático', 'llamada', current_date, true from oportunidades where titulo = 'No interesado 3';
set role authenticated;
update oportunidades set etapa = 'perdida', motivo_perdida = 'no_prioridad' where titulo = 'No interesado 3';
do $$ begin
  if exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'No interesado 3' and not t.hecha) then
    raise exception 'FALLA: el embudo dejó tareas pendientes';
  end if;
  if exists (select 1 from tareas where titulo = 'Retomar contacto automático') then raise exception 'FALLA: no borró la automática'; end if;
  raise notice 'OK: perder desde el embudo cierra las tareas';
end $$;

-- 6. Otro vendedor no puede cerrar una oportunidad ajena (sin «ver todo»).
reset role;
insert into auth.users (id, email, raw_user_meta_data, invited_at)
values ('00000000-0000-0000-0000-0000000000a7', 'otro.noint@paih.co', '{}', now()) on conflict do nothing;
insert into oportunidades (entidad_id, titulo, responsable_id)
  select id, 'No interesado 4', '00000000-0000-0000-0000-000000000002' from entidades where nombre = 'Clínica Prueba';
select set_config('prueba.op_ajena', id::text, false) from oportunidades where titulo = 'No interesado 4';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a7';
do $$ begin
  if public.tiene_permiso('ver_todo') then raise notice 'OK: (omitido: el vendedor ve todo en esta configuración)'; return; end if;
  perform registrar_no_interesado(current_setting('prueba.op_ajena')::uuid,
    'llamada', 'No le interesa', null, null, '{"motivo":"otro"}'::jsonb);
  raise exception 'FALLA: cerró una oportunidad ajena';
exception when insufficient_privilege then raise notice 'OK: no cierra oportunidades ajenas';
end $$;

reset role;
do $$ begin raise notice 'NO INTERESADO OK'; end $$;
