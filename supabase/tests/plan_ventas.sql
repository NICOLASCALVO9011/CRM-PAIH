-- Pruebas del plan estratégico de ventas (20270410000000_plan_ventas.sql).
-- Usuarios de flujo.sql: ...001 administrador, ...002 vendedor, ...003 gerente comercial.
\set ON_ERROR_STOP on
reset role;
set role authenticated;

-- 1. La gerencia crea escenarios; quedan sellados y auditados.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
insert into planes_venta (anio, nombre, supuestos, vendedores)
values (2030, ' 4 vendedores ', '{"ticket_mensual": 1500000}', '[{"id":"v1","nombre":"A","desde":"2030-01-01","entidades_mes":2}]'),
       (2030, '10 vendedores', '{}', '[]');
do $$ declare p planes_venta; begin
  select * into p from planes_venta where anio = 2030 and nombre = '4 vendedores';
  if p.id is null or p.creado_por <> '00000000-0000-0000-0000-000000000003' then raise exception 'FALLA: escenario sin sello %', row_to_json(p); end if;
  raise notice 'OK: la gerencia crea escenarios';
end $$;

-- 2. Un solo escenario oficial por año.
update planes_venta set oficial = true, aplicado_en = now(), aplicado_por = auth.uid() where anio = 2030 and nombre = '4 vendedores';
do $$ begin
  update planes_venta set oficial = true where anio = 2030 and nombre = '10 vendedores';
  raise exception 'FALLA: dejó dos escenarios oficiales';
exception when unique_violation then raise notice 'OK: un solo oficial por año'; end $$;
do $$ begin
  insert into planes_venta (anio, nombre) values (2030, '4 vendedores');
  raise exception 'FALLA: nombre repetido en el mismo año';
exception when unique_violation then raise notice 'OK: nombres únicos por año'; end $$;
do $$ begin
  insert into planes_venta (anio, nombre, vendedores) values (2030, 'Malo', '{"a":1}');
  raise exception 'FALLA: vendedores que no son lista';
exception when check_violation then raise notice 'OK: datos con forma inválida rechazados'; end $$;

-- 3. El vendedor no ve ni crea escenarios.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if exists (select 1 from planes_venta) then raise exception 'FALLA: el vendedor ve el plan'; end if;
  begin
    insert into planes_venta (anio, nombre) values (2030, 'Mío');
    raise exception 'FALLA: el vendedor creó un escenario';
  exception when insufficient_privilege then null; end;
  update planes_venta set nombre = 'x';
  delete from planes_venta;
  raise notice 'OK: el vendedor no ve ni cambia el plan';
end $$;

-- 4. Auditoría: el administrador ve quién creó y cambió el escenario.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin
  if (select count(*) from auditoria where tabla = 'planes_venta') < 3 then raise exception 'FALLA: el plan no quedó auditado'; end if;
  if not exists (select 1 from auditoria where tabla = 'planes_venta' and operacion = 'cambiar' and cambios ? 'oficial') then
    raise exception 'FALLA: no se auditó el cambio a oficial'; end if;
  raise notice 'OK: cambios del plan en la auditoría';
end $$;
delete from planes_venta where anio = 2030;
-- 5. Metas de cartera: la gerencia fija renovación y ampliación; la vista trae meta y lo logrado.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
insert into metas (perfil_id, mes, valor_mensual, ganadas, renovacion_valor, ampliacion_valor)
values ('00000000-0000-0000-0000-000000000002', '2031-05-01', 1000000, 1, 3000000, 400000);
do $$ declare r record; begin
  select * into r from pronostico_mensual where responsable_id = '00000000-0000-0000-0000-000000000002' and mes = '2031-05-01';
  if r.meta_renovacion <> 3000000 or r.meta_ampliacion <> 400000 or r.renovado <> 0 or r.meta_valor <> 1000000 then
    raise exception 'FALLA: metas de cartera en la vista %', row_to_json(r); end if;
  raise notice 'OK: metas de renovación y ampliación en el pronóstico';
end $$;
do $$ begin
  update metas set renovacion_valor = -1 where mes = '2031-05-01';
  raise exception 'FALLA: meta de renovación negativa';
exception when check_violation then raise notice 'OK: meta de renovación negativa rechazada'; end $$;
delete from metas where mes = '2031-05-01';

-- 6. Dos tipos: una renovación ganada cuenta en la base instalada, no en las ventas nuevas.
reset role;
insert into oportunidades (entidad_id, titulo, etapa, valor_mensual, probabilidad, cierre_estimado, responsable_id, tipo)
select id, 'Renov plan', 'prospecto', 700000, 50, (date_trunc('month', current_date) + interval '7 months')::date + 3,
       '00000000-0000-0000-0000-000000000002', 'renovacion'
from entidades where nombre = 'Clínica Prueba';
do $$ declare r record; begin
  select * into r from pronostico_mensual where responsable_id = '00000000-0000-0000-0000-000000000002'
     and mes = (date_trunc('month', current_date) + interval '7 months')::date;
  if r.renovacion_abierta <> 700000 or r.embudo <> 0 or r.abiertas <> 0 then
    raise exception 'FALLA: la renovación abierta se mezcló con las ventas nuevas %', row_to_json(r); end if;
  raise notice 'OK: renovación abierta separada de las ventas nuevas';
end $$;
select set_config('prueba.g0', coalesce((select ganado from pronostico_mensual where responsable_id = '00000000-0000-0000-0000-000000000002'
         and mes = date_trunc('month', (now() at time zone 'America/Bogota'))::date), 0)::text, false),
       set_config('prueba.r0', coalesce((select renovado from pronostico_mensual where responsable_id = '00000000-0000-0000-0000-000000000002'
         and mes = date_trunc('month', (now() at time zone 'America/Bogota'))::date), 0)::text, false);
set session_replication_role = replica;
update oportunidades set etapa = 'ganada', etapa_desde = now() where titulo = 'Renov plan';
set session_replication_role = origin;
do $$ declare r record; begin
  select * into r from pronostico_mensual where responsable_id = '00000000-0000-0000-0000-000000000002'
     and mes = date_trunc('month', (now() at time zone 'America/Bogota'))::date;
  if r.renovado <> current_setting('prueba.r0')::numeric + 700000 or r.ganado <> current_setting('prueba.g0')::numeric then
    raise exception 'FALLA: la renovación ganada no quedó en la base instalada %', row_to_json(r); end if;
  raise notice 'OK: renovación ganada en la base instalada, no en ventas nuevas';
end $$;
delete from oportunidades where titulo = 'Renov plan';
reset role;
do $$ begin raise notice 'PLAN VENTAS OK'; end $$;
