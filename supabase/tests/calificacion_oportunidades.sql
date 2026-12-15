-- Pruebas de la calificación de oportunidades (20270315000000_calificacion_oportunidades.sql).
-- Usuarios de flujo.sql: ...001 administrador, ...002 vendedor, ...003 gerente comercial, ...004 otro vendedor.
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
insert into oportunidades (entidad_id, titulo, etapa, responsable_id, probabilidad)
select id, 'Calificación propia', 'prospecto', '00000000-0000-0000-0000-000000000002', 80 from entidades order by creado_en limit 1;
insert into oportunidades (entidad_id, titulo, etapa, responsable_id, probabilidad)
select id, 'Calificación ajena', 'prospecto', '00000000-0000-0000-0000-000000000004', 10 from entidades order by creado_en limit 1;
create temp table t_cal as
select (select id from oportunidades where titulo = 'Calificación propia') as propia,
       (select id from oportunidades where titulo = 'Calificación ajena') as ajena;
grant select on t_cal to authenticated;
set role authenticated;

-- 1. Criterios por defecto: 6 que suman 100. El vendedor no los cambia; el gerente comercial sí, y queda auditado.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if (select count(*) from calificacion_criterios where activo) <> 6 or (select sum(peso) from calificacion_criterios where activo) <> 100 then
    raise exception 'FALLA: criterios por defecto';
  end if;
  update calificacion_criterios set peso = 90 where id = 'dolor';  -- RLS: no ve filas para editar
  if (select peso from calificacion_criterios where id = 'dolor') <> 20 then raise exception 'FALLA: el vendedor cambió un peso'; end if;
  begin
    insert into calificacion_criterios (nombre, peso) values ('Intruso', 10);
    raise exception 'FALLA: el vendedor creó un criterio';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: 6 criterios que suman 100; el vendedor no los cambia';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
update calificacion_criterios set peso = 25 where id = 'dolor';
update calificacion_criterios set peso = 20 where id = 'dolor';
reset role;  -- la auditoría solo la lee el administrador
do $$ begin
  if not exists (select 1 from auditoria where tabla = 'calificacion_criterios' and registro_id = 'dolor'
                 and actor_id = '00000000-0000-0000-0000-000000000003' and cambios -> 'peso' ->> 1 = '25') then
    raise exception 'FALLA: el cambio de peso no quedó en auditoría';
  end if;
end $$;
set role authenticated;
do $$ begin
  begin
    delete from calificacion_criterios where id = 'dolor';
    raise exception 'FALLA: borró un criterio';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: el gerente comercial cambia pesos (auditado) y no borra criterios';
end $$;

-- 2. El vendedor califica lo suyo; «Sí» exige evidencia; no ve ni toca lo ajeno.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  begin
    insert into oportunidad_calificacion (oportunidad_id, criterio_id, estado) values ((select propia from t_cal), 'dolor', 'si');
    raise exception 'FALLA: aceptó «Sí» sin evidencia';
  exception when check_violation then null;
  end;
  begin
    insert into oportunidad_calificacion (oportunidad_id, criterio_id, estado) values ((select ajena from t_cal), 'dolor', 'no');
    raise exception 'FALLA: calificó una oportunidad ajena';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: «Sí» exige evidencia y no califica oportunidades ajenas';
end $$;
insert into oportunidad_calificacion (oportunidad_id, criterio_id, estado, evidencia)
values ((select propia from t_cal), 'dolor', 'si', '  Glosas del 9 % según la jefe de cartera  '),
       ((select propia from t_cal), 'aliado', 'parcial', '');
do $$ declare r record; begin
  if public.puntaje_criterios((select propia from t_cal)) <> 30 then
    raise exception 'FALLA: puntaje % (esperado 30)', public.puntaje_criterios((select propia from t_cal));
  end if;
  select * into r from oportunidad_calificacion where oportunidad_id = (select propia from t_cal) and criterio_id = 'dolor';
  if r.evidencia <> 'Glosas del 9 % según la jefe de cartera' or r.actualizado_por <> auth.uid() then raise exception 'FALLA: sello %', r; end if;
  if public.puntaje_criterios((select ajena from t_cal)) <> 0 then raise exception 'FALLA: vio el puntaje ajeno'; end if;
  if exists (select 1 from calificacion_oportunidades where oportunidad_id = (select ajena from t_cal)) then
    raise exception 'FALLA: el vendedor ve la calificación ajena';
  end if;
  raise notice 'OK: Sí = peso completo, A medias = la mitad; el vendedor solo ve lo suyo';
end $$;

-- 3. Vista: puntaje final, nivel, lectura de optimismo y lo que falta.
do $$ declare v record; begin
  select * into v from calificacion_oportunidades where oportunidad_id = (select propia from t_cal);
  if v.puntaje_criterios <> 30 then raise exception 'FALLA: vista criterios %', v.puntaje_criterios; end if;
  if v.puntaje <> round((75 * 30 + 25 * v.senales) / 100.0) then raise exception 'FALLA: puntaje final % (señales %)', v.puntaje, v.senales; end if;
  if v.nivel <> (case when v.puntaje >= 70 then 'cerca' when v.puntaje >= 40 then 'duda' else 'lejos' end) then raise exception 'FALLA: nivel %', v.nivel; end if;
  if v.probabilidad <> 80 or v.lectura <> 'optimista' then raise exception 'FALLA: lectura % con probabilidad % y puntaje %', v.lectura, v.probabilidad, v.puntaje; end if;
  if 'Dolor reconocido' = any (v.faltan) or not ('Gerente aliado' = any (v.faltan)) or v.respondidos <> 2 then
    raise exception 'FALLA: faltan %', v.faltan;
  end if;
  raise notice 'OK: vista con puntaje, nivel, optimismo y faltantes';
end $$;

-- 4. Regla de avance: apagada no frena; encendida exige el mínimo y explica qué falta; el gerente puede corregir.
update oportunidades set etapa = 'contacto' where id = (select propia from t_cal);
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  begin
    update configuracion set calificacion = calificacion || '{"exigir": true}' where id = 1;
  exception when insufficient_privilege then null;
  end;
  if (select (calificacion ->> 'exigir')::boolean from configuracion where id = 1) then raise exception 'FALLA: el vendedor encendió la regla'; end if;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  begin
    update configuracion set calificacion = calificacion || '{"duda": 90}' where id = 1;  -- duda mayor que cerca
    raise exception 'FALLA: aceptó umbrales al revés';
  exception when check_violation then null;
  end;
  begin
    update configuracion set calificacion = jsonb_set(calificacion, '{minimos,perdida}', '10') where id = 1;
    raise exception 'FALLA: aceptó mínimo para Perdida';
  exception when check_violation then null;
  end;
end $$;
update configuracion set calificacion = jsonb_set(calificacion || '{"exigir": true}', '{minimos,demo}', '40') where id = 1;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  begin
    update oportunidades set etapa = 'demo' where id = (select propia from t_cal);
    raise exception 'FALLA: avanzó sin el puntaje mínimo';
  exception when check_violation then
    if sqlerrm not like 'Para pasar a Demo%al menos 40 puntos y tiene 30%Quién firma%' then raise exception 'FALLA: mensaje %', sqlerrm; end if;
  end;
  raise notice 'OK: con la regla encendida no avanza sin el mínimo y dice qué falta';
end $$;
update oportunidad_calificacion set estado = 'si', evidencia = 'Le contó a la junta' where oportunidad_id = (select propia from t_cal) and criterio_id = 'aliado';
update oportunidades set etapa = 'demo' where id = (select propia from t_cal);
update oportunidades set etapa = 'perdida', motivo_perdida = 'otro' where id = (select propia from t_cal);
reset role;
do $$ begin
  if (select etapa from oportunidades where id = (select propia from t_cal)) <> 'perdida' then raise exception 'FALLA: etapa'; end if;
  if not exists (select 1 from auditoria where tabla = 'oportunidad_calificacion' and operacion = 'cambiar'
                 and cambios -> 'estado' ->> 1 = 'si') then raise exception 'FALLA: la calificación no quedó en auditoría'; end if;
  raise notice 'OK: con el puntaje avanza, Perdida nunca se frena y todo queda auditado';
end $$;

-- 5. Sin sesión (procesos internos) la regla no aplica; anon no lee nada.
set request.jwt.claim.sub = '';
update oportunidades set etapa = 'negociacion' where id = (select ajena from t_cal);
set role anon;
do $$ begin
  begin perform 1 from public.calificacion_oportunidades limit 1; raise exception 'FALLA: anon leyó la vista';
  exception when insufficient_privilege then null; end;
  begin perform public.puntaje_criterios(gen_random_uuid()); raise exception 'FALLA: anon ejecutó puntaje_criterios';
  exception when insufficient_privilege then null; end;
  raise notice 'OK: procesos internos no se frenan y anon no ve la calificación';
end $$;
reset role;
update configuracion set calificacion = calificacion || '{"exigir": false}' where id = 1;
do $$ begin raise notice 'CALIFICACION OK'; end $$;
