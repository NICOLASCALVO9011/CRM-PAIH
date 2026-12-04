-- Pruebas de la probabilidad según la conversión real. Correr con 20261221000000_probabilidad_real.sql aplicada.
\set ON_ERROR_STOP on
reset role;
-- Base limpia de cerradas para medir: se archivan las cerradas de otras pruebas fuera de la ventana de 24 meses.
alter table oportunidades disable trigger user;
update oportunidades set etapa_desde = now() - interval '30 months' where etapa in ('ganada', 'perdida');
alter table oportunidades enable trigger user;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';

-- 10 oportunidades que llegaron a Demo: 4 ganadas y 6 perdidas. Otras 10 perdidas en Prospecto.
insert into oportunidades (entidad_id, titulo, etapa) select e.id, 'Conv ' || g, 'prospecto' from entidades e, generate_series(1, 20) g where e.nombre = 'Clínica Prueba';
update oportunidades set etapa = 'contacto' where titulo in (select 'Conv ' || g from generate_series(1, 10) g);
update oportunidades set etapa = 'demo' where titulo in (select 'Conv ' || g from generate_series(1, 10) g);
update oportunidades set etapa = 'perdida', motivo_perdida = 'precio' where titulo in (select 'Conv ' || g from generate_series(5, 20) g);
reset role;
-- Ganar exige propuesta aceptada: para la prueba se marcan ganadas directamente.
alter table oportunidades disable trigger oportunidad_ganada;
alter table oportunidades disable trigger oportunidad_datos_para_proponer;
update oportunidades set etapa = 'ganada' where titulo in ('Conv 1', 'Conv 2', 'Conv 3', 'Conv 4');
alter table oportunidades enable trigger oportunidad_ganada;
alter table oportunidades enable trigger oportunidad_datos_para_proponer;
set role authenticated;

-- 1. Etapas alcanzadas registradas por el disparador.
do $$ begin
  if (select count(*) from etapas_alcanzadas a join oportunidades o on o.id = a.oportunidad_id where o.titulo = 'Conv 1') <> 4 then
    raise exception 'FALLA: etapas alcanzadas';
  end if;
  raise notice 'OK: etapas alcanzadas';
end $$;

-- 2. Conversión: desde Prospecto 4 de 20 (20 %), desde Demo 4 de 10 (40 %), desde Propuesta 4 de 4 sin datos suficientes... 4 < 5.
do $$ declare r record; begin
  select * into r from conversion_etapas where etapa = 'prospecto';
  if r.cerradas <> 20 or r.probabilidad_real <> 20 or not r.suficiente then raise exception 'FALLA: prospecto %', row_to_json(r); end if;
  select * into r from conversion_etapas where etapa = 'demo';
  if r.cerradas <> 10 or r.probabilidad_real <> 40 then raise exception 'FALLA: demo %', row_to_json(r); end if;
  select * into r from conversion_etapas where etapa = 'propuesta';
  if r.cerradas <> 4 or r.suficiente then raise exception 'FALLA: propuesta %', row_to_json(r); end if;
  raise notice 'OK: conversión por etapa';
end $$;

-- 3. Apagada: probabilidad fija. Encendida: la real cuando hay datos, la fija cuando no.
do $$ begin
  if prob_por_etapa('demo') <> 40 or prob_por_etapa('contacto') <> 20 then raise exception 'FALLA: apagada'; end if;
  raise notice 'OK: apagada usa la fija';
end $$;
update configuracion set probabilidad_real = true where id = 1;
do $$ begin
  if prob_por_etapa('prospecto') <> 20 or prob_por_etapa('demo') <> 40 or prob_por_etapa('propuesta') <> 60 then
    raise exception 'FALLA: encendida % % %', prob_por_etapa('prospecto'), prob_por_etapa('demo'), prob_por_etapa('propuesta');
  end if;
  raise notice 'OK: encendida usa la real con datos suficientes';
end $$;

-- 4. Una oportunidad nueva en Prospecto toma la probabilidad real.
insert into oportunidades (entidad_id, titulo) select id, 'Conv nueva' from entidades where nombre = 'Clínica Prueba';
do $$ begin
  if (select probabilidad from oportunidades where titulo = 'Conv nueva') <> 20 then raise exception 'FALLA: nueva'; end if;
  raise notice 'OK: nueva con probabilidad real';
end $$;

-- 5. Aplicar a las abiertas: solo director; cambia las que difieren.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform aplicar_probabilidad_real(); raise exception 'FALLA: comercial aplicó';
exception when insufficient_privilege then raise notice 'OK: el comercial no aplica'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ declare n int; begin
  n := aplicar_probabilidad_real();
  if n < 1 or exists (select 1 from oportunidades where etapa = 'prospecto' and probabilidad <> 20) then raise exception 'FALLA: aplicar (%)', n; end if;
  raise notice 'OK: aplicada a % abiertas', n;
end $$;

reset role;
update configuracion set probabilidad_real = false where id = 1;
\echo PROBABILIDAD OK
