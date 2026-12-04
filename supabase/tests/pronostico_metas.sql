-- Pruebas del pronóstico mensual y las metas. Correr con 20261219000000_pronostico_metas.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

-- Un mes lejano para no mezclarse con lo que dejaron otras pruebas.
select (date_trunc('month', current_date) + interval '6 months')::date as mes6 \gset

insert into oportunidades (entidad_id, titulo, etapa, valor_mensual, probabilidad, cierre_estimado)
select id, 'Pron ' || n, 'prospecto', v, 10, :'mes6'::date + 9
from entidades, (values (1, 1000000), (2, 2000000), (3, 3000000), (4, 4000000)) as x(n, v)
where nombre = 'Clínica Prueba';

-- 1. Sin elegir, todo cae en «Embudo» y el ponderado usa la probabilidad.
do $$ declare r record; begin
  select * into r from pronostico_mensual
   where responsable_id = '00000000-0000-0000-0000-000000000002' and mes = (date_trunc('month', current_date) + interval '6 months')::date;
  if r.embudo <> 10000000 or r.comprometido <> 0 or r.ponderado <> 1000000 or r.abiertas <> 4 then
    raise exception 'FALLA: pronóstico automático %', row_to_json(r);
  end if;
  raise notice 'OK: categoría automática = embudo';
end $$;

-- 2. El comercial elige categorías; «omitir» la saca del pronóstico.
update oportunidades set categoria_pronostico = 'comprometido' where titulo = 'Pron 1';
update oportunidades set categoria_pronostico = 'mejor_caso' where titulo = 'Pron 2';
update oportunidades set categoria_pronostico = 'omitir' where titulo = 'Pron 4';
do $$ declare r record; begin
  select * into r from pronostico_mensual
   where responsable_id = '00000000-0000-0000-0000-000000000002' and mes = (date_trunc('month', current_date) + interval '6 months')::date;
  if r.comprometido <> 1000000 or r.mejor_caso <> 2000000 or r.embudo <> 3000000 or r.abiertas <> 3 or r.ponderado <> 600000 then
    raise exception 'FALLA: categorías elegidas %', row_to_json(r);
  end if;
  raise notice 'OK: comprometido, mejor caso, embudo y omitir';
end $$;

do $$ begin update oportunidades set categoria_pronostico = 'seguro' where titulo = 'Pron 3'; raise exception 'FALLA';
exception when check_violation then raise notice 'OK: categoría inventada rechazada'; end $$;

-- 3. Negociación sin categoría elegida cuenta como «Mejor caso».
update oportunidades set etapa = 'negociacion', categoria_pronostico = null where titulo = 'Pron 3';
do $$ begin
  if (select categoria_efectiva(etapa, categoria_pronostico) from oportunidades where titulo = 'Pron 3') <> 'mejor_caso' then
    raise exception 'FALLA: negociación no es mejor caso';
  end if;
  raise notice 'OK: negociación = mejor caso';
end $$;

-- 4. Lo que pasó su fecha de cierre cuenta en el mes actual como atrasado.
select set_config('prueba.atr0', coalesce((select atrasadas from pronostico_mensual where responsable_id = '00000000-0000-0000-0000-000000000002'
                 and mes = date_trunc('month', (now() at time zone 'America/Bogota'))::date), 0)::text, false);
update oportunidades set cierre_estimado = current_date - 60 where titulo = 'Pron 2';
do $$ begin
  if (select atrasadas from pronostico_mensual where responsable_id = '00000000-0000-0000-0000-000000000002'
      and mes = date_trunc('month', (now() at time zone 'America/Bogota'))::date) <> current_setting('prueba.atr0')::int + 1 then
    raise exception 'FALLA: atrasada no pasó al mes actual';
  end if;
  raise notice 'OK: atrasadas cuentan en el mes actual';
end $$;

-- 5. Metas: el comercial no puede fijarlas; el director sí, y salen en el pronóstico.
do $$ begin
  insert into metas (perfil_id, mes, valor_mensual) values ('00000000-0000-0000-0000-000000000002', date_trunc('month', current_date)::date, 1);
  raise exception 'FALLA: el comercial fijó su meta';
exception when insufficient_privilege then raise notice 'OK: el comercial no fija metas'; end $$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
insert into metas (perfil_id, mes, valor_mensual, ganadas)
values ('00000000-0000-0000-0000-000000000002', :'mes6', 5000000, 3);
do $$ begin
  insert into metas (perfil_id, mes, valor_mensual) values ('00000000-0000-0000-0000-000000000002', date_trunc('month', current_date)::date + 1, 1);
  raise exception 'FALLA: mes que no empieza el día 1';
exception when check_violation then raise notice 'OK: el mes de la meta empieza el día 1'; end $$;
update metas set valor_mensual = 6000000 where mes = :'mes6';

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ declare r record; begin
  select * into r from pronostico_mensual
   where responsable_id = '00000000-0000-0000-0000-000000000002' and mes = (date_trunc('month', current_date) + interval '6 months')::date;
  if r.meta_valor <> 6000000 or r.meta_ganadas <> 3 then raise exception 'FALLA: meta en el pronóstico %', row_to_json(r); end if;
  if (select actualizado_por from metas where mes = (date_trunc('month', current_date) + interval '6 months')::date)
     <> '00000000-0000-0000-0000-000000000003' then raise exception 'FALLA: sin sello de quién la fijó'; end if;
  raise notice 'OK: meta del director en el pronóstico';
end $$;

-- Una meta sin oportunidades también aparece (para ver la brecha completa).
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
insert into metas (perfil_id, mes, valor_mensual) values ('00000000-0000-0000-0000-000000000001', :'mes6', 2000000);
do $$ begin
  if not exists (select 1 from pronostico_mensual where responsable_id = '00000000-0000-0000-0000-000000000001'
                 and mes = (date_trunc('month', current_date) + interval '6 months')::date and meta_valor = 2000000 and ganado = 0) then
    raise exception 'FALLA: meta sin oportunidades no aparece';
  end if;
  raise notice 'OK: meta sin oportunidades';
end $$;

-- 6. Ganar cuenta como ganado del mes en que se ganó y limpia la categoría.
select set_config('prueba.gan0', coalesce((select ganado from pronostico_mensual where responsable_id = '00000000-0000-0000-0000-000000000002'
                 and mes = date_trunc('month', (now() at time zone 'America/Bogota'))::date), 0)::text, false);
insert into oportunidades (entidad_id, titulo, etapa, valor_mensual, responsable_id, categoria_pronostico)
select id, 'Pron ganada', 'ganada', 750000, '00000000-0000-0000-0000-000000000002', 'comprometido' from entidades where nombre = 'Clínica Prueba';
do $$ begin
  if (select categoria_pronostico from oportunidades where titulo = 'Pron ganada') is not null then
    raise exception 'FALLA: la ganada conserva categoría';
  end if;
  if (select ganado from pronostico_mensual where responsable_id = '00000000-0000-0000-0000-000000000002'
      and mes = date_trunc('month', (now() at time zone 'America/Bogota'))::date) <> current_setting('prueba.gan0')::numeric + 750000 then
    raise exception 'FALLA: ganado del mes';
  end if;
  raise notice 'OK: ganada en el mes actual';
end $$;

-- 7. Anónimos no ven metas ni pronóstico.
reset role;
set role anon;
do $$ begin perform 1 from metas; raise exception 'FALLA: anónimo ve metas';
exception when insufficient_privilege then raise notice 'OK: anónimo sin metas'; end $$;
do $$ begin perform 1 from pronostico_mensual; raise exception 'FALLA: anónimo ve pronóstico';
exception when insufficient_privilege then raise notice 'OK: anónimo sin pronóstico'; end $$;
reset role;

\echo PRONOSTICO OK
