-- Plan estratégico de ventas (CRM › Plan anual). Ejecutar después de 20270405000000_nombre_en_todo.sql.
--
--  planes_venta: cada fila es un escenario del año (por ejemplo «4 vendedores» o «10 vendedores, 6 desde abril»),
--  con sus supuestos y su equipo guardados en JSON. El cálculo de la proyección NO está en la base: vive en
--  src/lib/planVentas.ts para que sea el mismo en cualquier ambiente (ver docs/plan-ventas.md).
--  Un solo escenario por año puede ser el «oficial»: es el que cargó las metas mensuales del pronóstico (tabla metas).
--  Solo quien tiene «Funciones de gerencia» lo ve y lo edita. Todo cambio queda en Seguridad › Auditoría.
--  Ventas nuevas y base instalada: las metas mensuales ganan dos columnas, cuánto valor mensual de su cartera debe
--  renovar cada comercial y cuánto debe venderle en ampliaciones. La vista pronostico_mensual separa los dos tipos:
--  las columnas de siempre cuentan solo ventas nuevas y las nuevas columnas, la base instalada.

create table if not exists public.planes_venta (
  id uuid primary key default gen_random_uuid(),
  anio integer not null check (anio between 2024 and 2100),
  nombre text not null check (length(trim(nombre)) between 2 and 80),
  descripcion text not null default '' check (length(descripcion) <= 1000),
  supuestos jsonb not null default '{}' check (jsonb_typeof(supuestos) = 'object' and length(supuestos::text) <= 5000),
  vendedores jsonb not null default '[]' check (jsonb_typeof(vendedores) = 'array' and jsonb_array_length(vendedores) <= 60
                                                 and length(vendedores::text) <= 60000),
  oficial boolean not null default false,
  aplicado_en timestamptz,
  aplicado_por uuid references public.perfiles (id) on delete set null,
  creado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_en timestamptz not null default now(),
  actualizado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  actualizado_en timestamptz not null default now(),
  constraint planes_venta_nombre unique (anio, nombre)
);
create unique index if not exists planes_venta_oficial on public.planes_venta (anio) where oficial;

create or replace function public.preparar_plan_venta()
returns trigger language plpgsql set search_path = public as $$
begin
  new.nombre := trim(new.nombre);
  new.actualizado_por := coalesce(auth.uid(), new.actualizado_por);
  new.actualizado_en := now();
  if tg_op = 'INSERT' then
    new.creado_por := coalesce(auth.uid(), new.creado_por);
    new.creado_en := now();
  else
    new.creado_por := old.creado_por;
    new.creado_en := old.creado_en;
  end if;
  return new;
end $$;
revoke execute on function public.preparar_plan_venta() from public, anon, authenticated;
drop trigger if exists preparar_plan_venta on public.planes_venta;
create trigger preparar_plan_venta before insert or update on public.planes_venta
  for each row execute function public.preparar_plan_venta();

alter table public.planes_venta enable row level security;
drop policy if exists planes_venta_leer on public.planes_venta;
create policy planes_venta_leer on public.planes_venta for select to authenticated using ((select public.puede_aprobar()));
drop policy if exists planes_venta_crear on public.planes_venta;
create policy planes_venta_crear on public.planes_venta for insert to authenticated with check ((select public.puede_aprobar()));
drop policy if exists planes_venta_editar on public.planes_venta;
create policy planes_venta_editar on public.planes_venta for update to authenticated
  using ((select public.puede_aprobar())) with check ((select public.puede_aprobar()));
drop policy if exists planes_venta_eliminar on public.planes_venta;
create policy planes_venta_eliminar on public.planes_venta for delete to authenticated using ((select public.puede_aprobar()));
revoke all on public.planes_venta from anon;
grant select, insert, update, delete on public.planes_venta to authenticated;

drop trigger if exists auditar on public.planes_venta;
create trigger auditar after insert or update or delete on public.planes_venta
  for each row execute function public.auditar('id');

comment on table public.planes_venta is
  'Escenarios del plan estratégico de ventas. Supuestos y vendedores en JSON; el cálculo vive en src/lib/planVentas.ts.';

-- ---------------------------------------------------------------------------
-- Metas de gestión de la cartera (clientes instalados)
-- ---------------------------------------------------------------------------
alter table public.metas
  add column if not exists renovacion_valor numeric(14, 0) not null default 0 check (renovacion_valor between 0 and 10000000000),
  add column if not exists ampliacion_valor numeric(14, 0) not null default 0 check (ampliacion_valor between 0 and 10000000000);
comment on column public.metas.renovacion_valor is 'Valor mensual de la cartera del comercial que debe renovarse en el mes (sale del plan anual).';
comment on column public.metas.ampliacion_valor is 'Valor mensual que el comercial debe venderle a su cartera en ampliaciones en el mes.';

-- Vista de 20261219000000_pronostico_metas.sql separada en dos tipos (decisión de Nicolas, 2026-12-15):
--   ventas nuevas: las columnas de siempre (meta, ganado, comprometido, mejor caso, embudo, ponderado, abiertas,
--     atrasadas) ahora cuentan solo oportunidades de tipo «nueva»;
--   base instalada: columnas nuevas al final con la meta y lo logrado en renovaciones y ampliaciones, lo que está
--     abierto de cada una y las atrasadas.
create or replace view public.pronostico_mensual
with (security_invoker = true) as
with mes_actual as (
  select date_trunc('month', (now() at time zone 'America/Bogota'))::date as mes
),
ops as (
  select o.responsable_id,
         case
           when o.etapa = 'ganada' then date_trunc('month', o.etapa_desde at time zone 'America/Bogota')::date
           when o.cierre_estimado is null then null
           else greatest(date_trunc('month', o.cierre_estimado)::date, (select mes from mes_actual))
         end as mes,
         public.categoria_efectiva(o.etapa, o.categoria_pronostico) as cat,
         o.valor_mensual,
         o.probabilidad,
         o.etapa <> 'ganada' and o.cierre_estimado < (select mes from mes_actual) as atrasada,
         o.tipo,
         coalesce(o.tipo, 'nueva') = 'nueva' as nueva
  from public.oportunidades o
  where o.etapa <> 'perdida'
),
agg as (
  select responsable_id, mes,
         coalesce(sum(valor_mensual) filter (where cat = 'ganada' and nueva), 0) as ganado,
         count(*) filter (where cat = 'ganada' and nueva) as ganadas,
         coalesce(sum(valor_mensual) filter (where cat = 'comprometido' and nueva), 0) as comprometido,
         coalesce(sum(valor_mensual) filter (where cat = 'mejor_caso' and nueva), 0) as mejor_caso,
         coalesce(sum(valor_mensual) filter (where cat = 'embudo' and nueva), 0) as embudo,
         coalesce(sum(valor_mensual * probabilidad / 100.0) filter (where cat in ('comprometido', 'mejor_caso', 'embudo') and nueva), 0) as ponderado,
         count(*) filter (where cat in ('comprometido', 'mejor_caso', 'embudo') and nueva) as abiertas,
         count(*) filter (where atrasada and cat <> 'omitir' and nueva) as atrasadas,
         coalesce(sum(valor_mensual) filter (where cat = 'ganada' and tipo = 'renovacion'), 0) as renovado,
         coalesce(sum(valor_mensual) filter (where cat = 'ganada' and tipo = 'ampliacion'), 0) as ampliado,
         coalesce(sum(valor_mensual) filter (where cat in ('comprometido', 'mejor_caso', 'embudo') and tipo = 'renovacion'), 0) as renovacion_abierta,
         coalesce(sum(valor_mensual) filter (where cat in ('comprometido', 'mejor_caso', 'embudo') and tipo = 'ampliacion'), 0) as ampliacion_abierta,
         count(*) filter (where atrasada and cat <> 'omitir' and not nueva) as base_atrasadas
  from ops
  group by 1, 2
)
select coalesce(a.responsable_id, m.perfil_id) as responsable_id,
       coalesce(a.mes, m.mes) as mes,
       coalesce(m.valor_mensual, 0)::numeric(14,0) as meta_valor,
       coalesce(m.ganadas, 0)::integer as meta_ganadas,
       coalesce(a.ganado, 0)::numeric(14,0) as ganado,
       coalesce(a.ganadas, 0)::integer as ganadas,
       coalesce(a.comprometido, 0)::numeric(14,0) as comprometido,
       coalesce(a.mejor_caso, 0)::numeric(14,0) as mejor_caso,
       coalesce(a.embudo, 0)::numeric(14,0) as embudo,
       round(coalesce(a.ponderado, 0))::numeric(14,0) as ponderado,
       coalesce(a.abiertas, 0)::integer as abiertas,
       coalesce(a.atrasadas, 0)::integer as atrasadas,
       coalesce(m.renovacion_valor, 0)::numeric(14,0) as meta_renovacion,
       coalesce(m.ampliacion_valor, 0)::numeric(14,0) as meta_ampliacion,
       coalesce(a.renovado, 0)::numeric(14,0) as renovado,
       coalesce(a.ampliado, 0)::numeric(14,0) as ampliado,
       coalesce(a.renovacion_abierta, 0)::numeric(14,0) as renovacion_abierta,
       coalesce(a.ampliacion_abierta, 0)::numeric(14,0) as ampliacion_abierta,
       coalesce(a.base_atrasadas, 0)::integer as base_atrasadas
from agg a
full join public.metas m on m.perfil_id = a.responsable_id and m.mes = a.mes;

grant select on public.pronostico_mensual to authenticated;
revoke all on public.pronostico_mensual from anon;
