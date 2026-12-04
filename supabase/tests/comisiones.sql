-- Pruebas de comisiones. Correr con 20270101000000_comisiones.sql aplicada (después de flujo.sql).
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
update configuracion set comisiones = comisiones || '{"desde": "2020-01-01"}' where id = 1;

-- Escenario (fechas relativas al mes actual, que es el mes de pago):
--  Com 1: nueva, comercial, ganada el mes pasado y pagada el mes pasado. Implementación 3.000.000, mensual 900.000.
--  Com 2: renovación, comercial, ganada el mes pasado, el cliente no ha pagado.
--  Com 3: nueva, director, ganada hace dos meses y pagada el mes pasado (se paga este mes).
--  Com 4: nueva, comercial, ganada este mes (se paga el próximo).
--  Com 5: nueva, ganada antes de «desde».
create temporary table fechas as select date_trunc('month', now() at time zone 'America/Bogota')::date as mes;
grant select on fechas to authenticated;
insert into oportunidades (entidad_id, titulo, etapa, valor_mensual, responsable_id, tipo)
select e.id, t.titulo, 'ganada', t.valor, t.resp::uuid, t.tipo
from entidades e cross join (values
  ('Com 1', 900000, '00000000-0000-0000-0000-000000000002', 'nueva'),
  ('Com 2', 1000000, '00000000-0000-0000-0000-000000000002', 'renovacion'),
  ('Com 3', 500000, '00000000-0000-0000-0000-000000000003', 'nueva'),
  ('Com 4', 700000, '00000000-0000-0000-0000-000000000002', 'nueva'),
  ('Com 5', 800000, '00000000-0000-0000-0000-000000000002', 'nueva')) t(titulo, valor, resp, tipo)
where e.nombre = 'Clínica Prueba';
update oportunidades set etapa_desde = ((select mes from fechas) - interval '1 month' + interval '14 days') at time zone 'America/Bogota',
  pago_recibido = (select mes from fechas) - interval '1 month' + interval '20 days' where titulo = 'Com 1';
update oportunidades set etapa_desde = ((select mes from fechas) - interval '1 month' + interval '9 days') at time zone 'America/Bogota' where titulo = 'Com 2';
update oportunidades set etapa_desde = ((select mes from fechas) - interval '2 months' + interval '4 days') at time zone 'America/Bogota',
  pago_recibido = (select mes from fechas) - interval '1 month' + interval '1 day' where titulo = 'Com 3';
update oportunidades set etapa_desde = '2019-06-01' where titulo = 'Com 5';
-- Las demás ganadas de pruebas anteriores no entran: se ganaron este mes.
insert into propuestas (oportunidad_id, numero, estado, estado_cliente, valor_implementacion, valor_mensual, cotizacion)
select id, 'PAIH-COM-0001', 'aprobada', 'aceptada', 3000000, 900000, '{}' from oportunidades where titulo = 'Com 1';

-- 1. El comercial no puede marcar el pago del cliente.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin update oportunidades set pago_recibido = (now() at time zone 'America/Bogota')::date where titulo = 'Com 2'; raise exception 'FALLA: comercial marcó pago';
exception when insufficient_privilege then raise notice 'OK: solo el director marca el pago'; end $$;

-- 2. Liquidación de este mes vista por el director.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ declare r record; v_mes date := (select mes from fechas); begin
  select * into r from calcular_comisiones(v_mes) where titulo = 'Com 1';
  if r.estado <> 'a_pagar' or r.comision_implementacion <> 150000 or r.comision_suscripcion <> 540000 or r.total <> 690000 then
    raise exception 'FALLA: Com 1 %', row_to_json(r);
  end if;
  select * into r from calcular_comisiones(v_mes) where titulo = 'Com 2';
  if r.estado <> 'falta_pago' or r.total <> 300000 then raise exception 'FALLA: Com 2 %', row_to_json(r); end if;
  select * into r from calcular_comisiones(v_mes) where titulo = 'Com 3';
  if r.estado <> 'a_pagar' or r.total <> 300000 then raise exception 'FALLA: Com 3 %', row_to_json(r); end if;
  if exists (select 1 from calcular_comisiones(v_mes) where titulo in ('Com 4', 'Com 5')) then
    raise exception 'FALLA: entró algo de este mes o anterior a «desde»';
  end if;
  -- Com 3 se ganó hace dos meses pero el cliente pagó el mes pasado: no se liquidaba el mes pasado.
  if exists (select 1 from calcular_comisiones((v_mes - interval '1 month')::date) where titulo = 'Com 3' and estado = 'a_pagar') then
    raise exception 'FALLA: Com 3 se pagaba antes del pago del cliente';
  end if;
  if not exists (select 1 from calcular_comisiones((v_mes + interval '1 month')::date) where titulo = 'Com 4' and total = 420000) then
    raise exception 'FALLA: Com 4 el mes siguiente';
  end if;
  raise notice 'OK: cálculo 5%% del primer año, renovación 2,5%%, pago al mes siguiente';
end $$;

-- 3. El comercial no ve comisiones: ni el cálculo, ni las liquidaciones, ni las guardadas.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform * from calcular_comisiones((select mes from fechas)); raise exception 'FALLA: comercial ve comisiones';
exception when insufficient_privilege then raise notice 'OK: el comercial no ve comisiones'; end $$;
do $$ begin perform cerrar_liquidacion((select mes from fechas)); raise exception 'FALLA: comercial cerró';
exception when insufficient_privilege then raise notice 'OK: el comercial no cierra la liquidación'; end $$;
do $$ begin insert into comisiones (mes, tipo, ganada_en) values ((select mes from fechas), 'nueva', current_date); raise exception 'FALLA';
exception when insufficient_privilege then raise notice 'OK: comisiones no se escriben directo'; end $$;

-- 4. Bono por meta (apagado por defecto): con 10% y meta cumplida.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
update configuracion set comisiones = comisiones || '{"bono_meta_pct": 10}' where id = 1;
insert into metas (perfil_id, mes, valor_mensual) values ('00000000-0000-0000-0000-000000000003', (select mes from fechas) - interval '2 months', 400000);
do $$ begin
  if not exists (select 1 from calcular_comisiones((select mes from fechas)) where titulo = 'Com 3' and bono = 30000 and total = 330000) then
    raise exception 'FALLA: bono';
  end if;
  raise notice 'OK: bono por meta';
end $$;
update configuracion set comisiones = comisiones || '{"bono_meta_pct": 0}' where id = 1;
do $$ begin update configuracion set comisiones = comisiones || '{"pct_anio_nueva": 150}' where id = 1; raise exception 'FALLA';
exception when check_violation then raise notice 'OK: configuración validada'; end $$;

-- 5. Cerrar: queda la foto y cada oportunidad se paga una sola vez.
select cerrar_liquidacion((select mes from fechas)) as n \gset
do $$ begin
  if (select count(*) from comisiones) <> 2 then raise exception 'FALLA: cierre guardó %', (select count(*) from comisiones); end if;
  perform cerrar_liquidacion((select mes from fechas)); raise exception 'FALLA: cerró dos veces';
exception when unique_violation then raise notice 'OK: liquidación cerrada una vez';
end $$;
do $$ begin perform cerrar_liquidacion(((select mes from fechas) + interval '1 month')::date); raise exception 'FALLA: cerró futuro';
exception when check_violation then raise notice 'OK: no cierra un mes que no empieza'; end $$;
update configuracion set comisiones = comisiones || '{"pct_anio_nueva": 50}' where id = 1;
update oportunidades set pago_recibido = (now() at time zone 'America/Bogota')::date where titulo = 'Com 2';
do $$ declare v_mes date := (select mes from fechas); begin
  if (select sum(total) from calcular_comisiones(v_mes)) <> 990000 or exists (select 1 from calcular_comisiones(v_mes) where estado <> 'pagada') then
    raise exception 'FALLA: la liquidación cerrada cambió';
  end if;
  -- Com 2 (pagada este mes) se liquida el mes siguiente; Com 1 y Com 3 no se repiten.
  if exists (select 1 from calcular_comisiones((v_mes + interval '1 month')::date) where titulo in ('Com 1', 'Com 3'))
     or not exists (select 1 from calcular_comisiones((v_mes + interval '1 month')::date) where titulo = 'Com 2' and estado = 'a_pagar') then
    raise exception 'FALLA: el mes siguiente';
  end if;
  raise notice 'OK: liquidación cerrada no cambia y no se paga dos veces';
end $$;

-- 6. Reabrir la deshace.
select reabrir_liquidacion((select mes from fechas));
do $$ begin
  if exists (select 1 from comisiones) or not exists (select 1 from calcular_comisiones((select mes from fechas)) where estado = 'a_pagar') then
    raise exception 'FALLA: reabrir';
  end if;
  raise notice 'OK: reabrir';
end $$;
-- El comercial no lee liquidaciones ni comisiones guardadas.
select cerrar_liquidacion((select mes from fechas)) as n2 \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if exists (select 1 from comisiones) or exists (select 1 from liquidaciones) then raise exception 'FALLA: comercial lee liquidaciones'; end if;
  raise notice 'OK: el comercial no lee liquidaciones';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select reabrir_liquidacion((select mes from fechas));
reset role;
set request.jwt.claim.sub = '';
update configuracion set comisiones = comisiones || '{"pct_anio_nueva": 5}' where id = 1;
\echo COMISIONES OK
