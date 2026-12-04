-- Pruebas de la vista «Mi día». Correr con 20261225000000_mi_dia.sql aplicada.
-- Usa un comercial nuevo para que lo creado por otras pruebas no cuente.
\set ON_ERROR_STOP on
reset role;
insert into auth.users (id, email, raw_user_meta_data, invited_at) values
 ('00000000-0000-0000-0000-000000000004', 'midia@paih.co', '{"nombre":"Comercial Mi Día"}', now());

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004';

-- 1. Sin nada asignado todo sale en cero y las listas vacías.
do $$ declare r jsonb := mi_dia(); begin
  if (r->'tareas'->>'vencidas')::int <> 0 or jsonb_array_length(r->'visitas_hoy') <> 0
     or jsonb_array_length(r->'cierres_mes') <> 0 or (r->'meta'->>'meta_valor')::numeric <> 0 then
    raise exception 'FALLA: vacío %', r;
  end if;
  raise notice 'OK: comercial sin datos';
end $$;

-- 2. Tareas vencidas, de hoy y de la semana; visita de hoy con su gerente.
insert into entidades (nombre, ciudad, departamento, camas) values ('Hospital Mi Día', 'Pasto', 'Nariño', 50);
insert into contactos (entidad_id, nombre, cargo, es_gerente, rol_compra, correo, telefono)
select id, 'Dra. Gerente', 'Gerente', true, 'gerente', 'gerente@midia.co', '3001234567' from entidades where nombre = 'Hospital Mi Día';
insert into oportunidades (entidad_id, titulo, valor_mensual, cierre_estimado)
select id, 'Mi Día 1', 900000, (now() at time zone 'America/Bogota')::date from entidades where nombre = 'Hospital Mi Día';
insert into tareas (oportunidad_id, titulo, tipo, vence)
select id, t.titulo, t.tipo, (now() at time zone 'America/Bogota')::date + t.d
from oportunidades, (values ('Llamar atrasado', 'llamada', -2), ('Visitar', 'visita', 0), ('Correo semana', 'correo', 4), ('Lejana', 'llamada', 20)) as t(titulo, tipo, d)
where oportunidades.titulo = 'Mi Día 1';
do $$ declare r jsonb := mi_dia(); begin
  if (r->'tareas'->>'vencidas')::int <> 1 or (r->'tareas'->>'hoy')::int <> 1 or (r->'tareas'->>'semana')::int <> 1 then
    raise exception 'FALLA: tareas %', r->'tareas';
  end if;
  if jsonb_array_length(r->'visitas_hoy') <> 1 or r->'visitas_hoy'->0->>'gerente' <> 'Dra. Gerente'
     or r->'visitas_hoy'->0->>'ciudad' <> 'Pasto' then
    raise exception 'FALLA: visitas %', r->'visitas_hoy';
  end if;
  raise notice 'OK: tareas y visita de hoy';
end $$;

-- 3. Cierres del mes con su categoría; una atrasada del mes pasado también aparece; las omitidas no.
insert into oportunidades (entidad_id, titulo, valor_mensual, cierre_estimado, categoria_pronostico)
select id, x.titulo, 500000, x.cierre, x.cat
from entidades,
     (values ('Mi Día atrasada', (date_trunc('month', now() at time zone 'America/Bogota') - interval '10 days')::date, null),
             ('Mi Día omitida', (now() at time zone 'America/Bogota')::date, 'omitir'),
             ('Mi Día próximo mes', (date_trunc('month', now() at time zone 'America/Bogota') + interval '40 days')::date, null)) as x(titulo, cierre, cat)
where entidades.nombre = 'Hospital Mi Día';
update oportunidades set categoria_pronostico = 'comprometido' where titulo = 'Mi Día 1';
do $$ declare r jsonb := mi_dia(); begin
  if jsonb_array_length(r->'cierres_mes') <> 2 then raise exception 'FALLA: cierres %', r->'cierres_mes'; end if;
  if r->'cierres_mes'->0->>'titulo' <> 'Mi Día atrasada' or (r->'cierres_mes'->0->>'atrasada')::boolean is not true then
    raise exception 'FALLA: la atrasada va primero %', r->'cierres_mes';
  end if;
  if r->'cierres_mes'->1->>'categoria' <> 'comprometido' then raise exception 'FALLA: categoría %', r->'cierres_mes'; end if;
  raise notice 'OK: cierres del mes';
end $$;

-- 4. Meta del mes contra lo comprometido.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
insert into metas (perfil_id, mes, valor_mensual, ganadas)
values ('00000000-0000-0000-0000-000000000004', date_trunc('month', now() at time zone 'America/Bogota')::date, 3000000, 2);
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004';
do $$ declare r jsonb := mi_dia(); begin
  if (r->'meta'->>'meta_valor')::numeric <> 3000000 or (r->'meta'->>'comprometido')::numeric <> 900000 or (r->'meta'->>'meta_ganadas')::int <> 2 then
    raise exception 'FALLA: meta %', r->'meta';
  end if;
  raise notice 'OK: meta del mes';
end $$;

-- 5. Propuesta enviada que vence en 7 días o menos.
update oportunidades set etapa = 'demo' where titulo = 'Mi Día 1';
select numero from enviar_propuesta((select id from oportunidades where titulo = 'Mi Día 1'), null,
  '{"ent":{},"users":[],"rates":{"vigencia_dias":30}}', '{"paquete":"Esencial","usuarios":5,"implementacion":3000000,"mensual":900000,"primer_anio":13800000,"iva":false}') \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select estado from revisar_propuesta((select id from propuestas where numero = :'numero'), true, '');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004';
select estado_cliente from estado_cliente_propuesta((select id from propuestas where numero = :'numero'), 'enviada');
do $$ declare r jsonb := mi_dia(); begin
  if jsonb_array_length(r->'propuestas_por_vencer') <> 0 then raise exception 'FALLA: con 30 días no vence pronto'; end if;
end $$;
reset role;
alter table propuestas disable trigger user;
update propuestas set vigente_hasta = (now() at time zone 'America/Bogota')::date + 4 where numero = :'numero';
alter table propuestas enable trigger user;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004';
do $$ declare r jsonb := mi_dia(); begin
  if jsonb_array_length(r->'propuestas_por_vencer') <> 1 or (r->'propuestas_por_vencer'->0->>'dias')::int <> 4 then
    raise exception 'FALLA: por vencer %', r->'propuestas_por_vencer';
  end if;
  raise notice 'OK: propuesta por vencer';
end $$;

-- 6. Actividades de la semana; el director puede ver el día de otro comercial.
select registrar_actividad((select id from oportunidades where titulo = 'Mi Día 1'), 'llamada', 'interesado', 'Habló con la gerente') is not null;
do $$ declare r jsonb := mi_dia(); begin
  if (r->>'actividades_semana')::int <> 1 then raise exception 'FALLA: actividades %', r->>'actividades_semana'; end if;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ declare r jsonb := mi_dia('00000000-0000-0000-0000-000000000004'); begin
  if (r->>'actividades_semana')::int <> 1 then raise exception 'FALLA: el director no ve el día del comercial'; end if;
  raise notice 'OK: actividades de la semana y vista del director';
end $$;

-- 7. Alguien sin rol no puede consultarlo.
reset role;
set role anon;
do $$ begin
  perform mi_dia('00000000-0000-0000-0000-000000000004');
  raise exception 'FALLA: anon';
exception when insufficient_privilege then raise notice 'OK: anon no tiene acceso';
end $$;
reset role;
select 'MI DIA OK';
