-- Probabilidad según la conversión real del equipo.
--  1. Tabla etapas_alcanzadas: a qué etapas llegó cada oportunidad (desde ahora la llena un disparador;
--     las anteriores se reconstruyen con el historial).
--  2. Vista conversion_etapas: de las oportunidades cerradas en los últimos 24 meses que llegaron a cada
--     etapa, qué porcentaje terminó ganada. Se usa solo con 5 o más cerradas en esa etapa.
--  3. configuracion.probabilidad_real: si el director la enciende, al cambiar de etapa la probabilidad
--     sugerida sale de la conversión real (si hay datos suficientes) en vez de 10, 20, 40, 60 u 80.
--  4. aplicar_probabilidad_real(): pone la probabilidad real a todas las oportunidades abiertas.
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de las migraciones anteriores.

-- ---------------------------------------------------------------------------
-- 1. Etapas alcanzadas
-- ---------------------------------------------------------------------------
create table if not exists public.etapas_alcanzadas (
  oportunidad_id uuid not null references public.oportunidades (id) on delete cascade,
  etapa text not null check (etapa in ('prospecto', 'contacto', 'demo', 'propuesta', 'negociacion', 'ganada', 'perdida')),
  primera_vez timestamptz not null default now(),
  primary key (oportunidad_id, etapa)
);
alter table public.etapas_alcanzadas enable row level security;
drop policy if exists etapas_alcanzadas_leer on public.etapas_alcanzadas;
create policy etapas_alcanzadas_leer on public.etapas_alcanzadas for select to authenticated using ((select public.es_miembro()));
revoke insert, update, delete on public.etapas_alcanzadas from authenticated, anon;
revoke all on public.etapas_alcanzadas from anon;

create or replace function public.registrar_etapa_alcanzada()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.etapa is distinct from old.etapa then
    insert into public.etapas_alcanzadas (oportunidad_id, etapa) values (new.id, new.etapa)
    on conflict do nothing;
  end if;
  return null;
end $$;
revoke execute on function public.registrar_etapa_alcanzada() from public, anon, authenticated;

drop trigger if exists oportunidad_etapa_alcanzada on public.oportunidades;
create trigger oportunidad_etapa_alcanzada
  after insert or update of etapa on public.oportunidades
  for each row execute function public.registrar_etapa_alcanzada();

-- Reconstrucción: la etapa actual y cada etapa que aparece en el historial («Creada en X», «A → B»).
insert into public.etapas_alcanzadas (oportunidad_id, etapa, primera_vez)
select o.id, o.etapa, o.etapa_desde from public.oportunidades o
on conflict do nothing;
insert into public.etapas_alcanzadas (oportunidad_id, etapa, primera_vez)
select e.oportunidad_id, x.etapa, min(e.creado_en)
from public.eventos e
cross join (values ('prospecto'), ('contacto'), ('demo'), ('propuesta'), ('negociacion'), ('ganada'), ('perdida')) as x(etapa)
where e.tipo = 'etapa'
  and (e.detalle like 'Oportunidad creada en ' || public.etiqueta_etapa(x.etapa) || '%'
       or e.detalle like '%→ ' || public.etiqueta_etapa(x.etapa) || '%')
group by 1, 2
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Conversión real por etapa
-- ---------------------------------------------------------------------------
-- La probabilidad fija de siempre queda con otro nombre.
create or replace function public.prob_fija(p_etapa text)
returns integer language sql immutable as $$
  select case p_etapa
    when 'prospecto' then 10 when 'contacto' then 20 when 'demo' then 40
    when 'propuesta' then 60 when 'negociacion' then 80 when 'ganada' then 100 else 0 end
$$;

-- ---------------------------------------------------------------------------
create or replace view public.conversion_etapas
with (security_invoker = true) as
with cerradas as (
  select o.id, o.etapa = 'ganada' as ganada,
         coalesce((select max(public.orden_etapa(a.etapa)) from public.etapas_alcanzadas a
                    where a.oportunidad_id = o.id and a.etapa not in ('ganada', 'perdida')), 1) as max_orden
  from public.oportunidades o
  where o.etapa in ('ganada', 'perdida') and o.etapa_desde > now() - interval '24 months'
)
select x.etapa, x.orden,
       count(c.id)::integer as cerradas,
       count(c.id) filter (where c.ganada)::integer as ganadas,
       public.prob_fija(x.etapa) as probabilidad_fija,
       case when count(c.id) > 0 then round(100.0 * count(c.id) filter (where c.ganada) / count(c.id))::integer end as probabilidad_real,
       count(c.id) >= 5 as suficiente
from (values ('prospecto', 1), ('contacto', 2), ('demo', 3), ('propuesta', 4), ('negociacion', 5)) as x(etapa, orden)
left join cerradas c on c.ganada or c.max_orden >= x.orden
group by x.etapa, x.orden;

grant select on public.conversion_etapas to authenticated;
revoke all on public.conversion_etapas from anon;

-- ---------------------------------------------------------------------------
-- 3. Probabilidad sugerida: real si está encendida y hay datos suficientes; si no, la fija.
-- ---------------------------------------------------------------------------
alter table public.configuracion
  add column if not exists probabilidad_real boolean not null default false;

create or replace function public.prob_por_etapa(p_etapa text)
returns integer language plpgsql stable security definer set search_path = public as $$
declare
  v_real integer;
begin
  if p_etapa in ('ganada', 'perdida') or not coalesce((select probabilidad_real from public.configuracion where id = 1), false) then
    return public.prob_fija(p_etapa);
  end if;
  select greatest(1, least(99, c.probabilidad_real)) into v_real
    from public.conversion_etapas c where c.etapa = p_etapa and c.suficiente;
  return coalesce(v_real, public.prob_fija(p_etapa));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Aplicar la probabilidad sugerida a todas las oportunidades abiertas (director o administrador).
-- ---------------------------------------------------------------------------
create or replace function public.aplicar_probabilidad_real()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_n integer;
begin
  if not public.puede_aprobar() then
    raise exception 'Solo el director comercial puede cambiar las probabilidades.' using errcode = '42501';
  end if;
  update public.oportunidades o set probabilidad = public.prob_por_etapa(o.etapa)
   where o.etapa not in ('ganada', 'perdida') and o.probabilidad <> public.prob_por_etapa(o.etapa);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke execute on function public.prob_fija(text), public.prob_por_etapa(text), public.aplicar_probabilidad_real() from public, anon;
grant execute on function public.prob_fija(text), public.prob_por_etapa(text), public.aplicar_probabilidad_real() to authenticated;
