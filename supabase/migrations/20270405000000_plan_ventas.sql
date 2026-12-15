-- Plan estratégico de ventas (CRM › Plan anual). Ejecutar después de 20270330000000_erp_facturacion.sql.
--
--  planes_venta: cada fila es un escenario del año (por ejemplo «4 vendedores» o «10 vendedores, 6 desde abril»),
--  con sus supuestos y su equipo guardados en JSON. El cálculo de la proyección NO está en la base: vive en
--  src/lib/planVentas.ts para que sea el mismo en cualquier ambiente (ver docs/plan-ventas.md).
--  Un solo escenario por año puede ser el «oficial»: es el que cargó las metas mensuales del pronóstico (tabla metas).
--  Solo quien tiene «Funciones de gerencia» lo ve y lo edita. Todo cambio queda en Seguridad › Auditoría.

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
