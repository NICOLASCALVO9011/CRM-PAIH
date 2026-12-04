-- Pronóstico mensual y metas por comercial.
--  1. Cada oportunidad abierta cae en una categoría del pronóstico. Por defecto la decide la etapa
--     (Negociación = «Mejor caso», las demás = «Embudo»), y el comercial puede marcarla
--     «Comprometido» (está seguro de cerrarla en su mes), «Mejor caso», «Embudo» o sacarla del pronóstico.
--  2. Tabla metas: el director fija por comercial y por mes cuánto valor mensual nuevo debe ganar
--     y cuántas entidades nuevas.
--  3. Vista pronostico_mensual: por comercial y por mes, la meta, lo ganado, lo comprometido,
--     el mejor caso, el embudo y el valor ponderado. Lo que pasó su fecha de cierre sin cerrarse
--     cuenta en el mes actual (y se marca como atrasado), para que no desaparezca del pronóstico.
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de las migraciones anteriores.

-- ---------------------------------------------------------------------------
-- 1. Categoría del pronóstico
-- ---------------------------------------------------------------------------
alter table public.oportunidades
  add column if not exists categoria_pronostico text
    check (categoria_pronostico in ('embudo', 'mejor_caso', 'comprometido', 'omitir'));

comment on column public.oportunidades.categoria_pronostico is
  'Vacío = automática según la etapa. comprometido / mejor_caso / embudo / omitir = elegida por el comercial.';

create or replace function public.categoria_efectiva(p_etapa text, p_categoria text)
returns text language sql immutable as $$
  select case
    when p_etapa = 'ganada' then 'ganada'
    when p_etapa = 'perdida' then 'perdida'
    when p_categoria is not null then p_categoria
    when p_etapa = 'negociacion' then 'mejor_caso'
    else 'embudo' end
$$;

-- Al cerrarse (ganada o perdida) la categoría elegida ya no aplica; si se reabre vuelve a ser automática.
create or replace function public.limpiar_categoria()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.etapa in ('ganada', 'perdida') then
    new.categoria_pronostico := null;
  end if;
  return new;
end $$;

drop trigger if exists oportunidad_categoria on public.oportunidades;
create trigger oportunidad_categoria
  before insert or update of etapa, categoria_pronostico on public.oportunidades
  for each row execute function public.limpiar_categoria();

-- ---------------------------------------------------------------------------
-- 2. Metas por comercial y mes
-- ---------------------------------------------------------------------------
create table if not exists public.metas (
  perfil_id uuid not null references public.perfiles (id) on delete cascade,
  mes date not null check (extract(day from mes) = 1),
  valor_mensual numeric(14, 0) not null default 0 check (valor_mensual between 0 and 10000000000),
  ganadas integer not null default 0 check (ganadas between 0 and 1000),
  actualizado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  actualizado_en timestamptz not null default now(),
  primary key (perfil_id, mes)
);

alter table public.metas enable row level security;
drop policy if exists metas_leer on public.metas;
create policy metas_leer on public.metas for select to authenticated using ((select public.es_miembro()));
drop policy if exists metas_crear on public.metas;
create policy metas_crear on public.metas for insert to authenticated with check ((select public.puede_aprobar()));
drop policy if exists metas_editar on public.metas;
create policy metas_editar on public.metas for update to authenticated
  using ((select public.puede_aprobar())) with check ((select public.puede_aprobar()));
drop policy if exists metas_eliminar on public.metas;
create policy metas_eliminar on public.metas for delete to authenticated using ((select public.puede_aprobar()));
revoke all on public.metas from anon;

create or replace function public.sellar_meta()
returns trigger language plpgsql set search_path = public as $$
begin
  new.actualizado_por := coalesce(auth.uid(), new.actualizado_por);
  new.actualizado_en := now();
  return new;
end $$;

drop trigger if exists meta_sello on public.metas;
create trigger meta_sello before insert or update on public.metas
  for each row execute function public.sellar_meta();

-- ---------------------------------------------------------------------------
-- 3. Pronóstico mensual por comercial
-- ---------------------------------------------------------------------------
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
         o.etapa <> 'ganada' and o.cierre_estimado < (select mes from mes_actual) as atrasada
  from public.oportunidades o
  where o.etapa <> 'perdida'
),
agg as (
  select responsable_id, mes,
         coalesce(sum(valor_mensual) filter (where cat = 'ganada'), 0) as ganado,
         count(*) filter (where cat = 'ganada') as ganadas,
         coalesce(sum(valor_mensual) filter (where cat = 'comprometido'), 0) as comprometido,
         coalesce(sum(valor_mensual) filter (where cat = 'mejor_caso'), 0) as mejor_caso,
         coalesce(sum(valor_mensual) filter (where cat = 'embudo'), 0) as embudo,
         coalesce(sum(valor_mensual * probabilidad / 100.0) filter (where cat in ('comprometido', 'mejor_caso', 'embudo')), 0) as ponderado,
         count(*) filter (where cat in ('comprometido', 'mejor_caso', 'embudo')) as abiertas,
         count(*) filter (where atrasada and cat <> 'omitir') as atrasadas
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
       coalesce(a.atrasadas, 0)::integer as atrasadas
from agg a
full join public.metas m on m.perfil_id = a.responsable_id and m.mes = a.mes;

grant select on public.pronostico_mensual to authenticated;
revoke all on public.pronostico_mensual from anon;

revoke execute on function public.categoria_efectiva(text, text) from public, anon;
grant execute on function public.categoria_efectiva(text, text) to authenticated;
revoke execute on function public.limpiar_categoria(), public.sellar_meta() from public, anon, authenticated;
