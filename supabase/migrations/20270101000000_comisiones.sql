-- Comisiones de los comerciales.
--  1. Configuración editable por el director (configuracion.comisiones): porcentajes sobre la implementación
--     y sobre el valor del primer año (12 mensualidades), distintos para venta nueva, ampliación y renovación,
--     bono opcional por cumplir la meta del mes, y si se exige que el cliente haya pagado.
--  2. oportunidades.pago_recibido: fecha en que el cliente pagó (el servicio es mes anticipado).
--     Solo el director o el administrador la marcan.
--  3. calcular_comisiones(mes): la liquidación de un mes. Lo ganado en un mes se paga el mes siguiente;
--     si el cliente paga después, se paga el mes siguiente al pago. Lo que no se ha pagado queda pendiente
--     y entra solo en la liquidación que corresponda.
--  4. cerrar_liquidacion(mes) guarda la liquidación tal como quedó (no cambia si después se editan los
--     porcentajes o la oportunidad) y cada oportunidad se paga una sola vez. reabrir_liquidacion(mes) la deshace.
--  Las comisiones las ven solo el director comercial y el administrador (no los comerciales).
--  Todo pasa por puede_ver_comisiones(): es el único punto que hay que cambiar para conectarlo a permisos por rol.
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de las migraciones anteriores.

-- ---------------------------------------------------------------------------
-- 1. Configuración
-- ---------------------------------------------------------------------------
alter table public.configuracion
  add column if not exists comisiones jsonb not null default jsonb_build_object(
    'pct_implementacion', 5,
    'pct_anio_nueva', 5, 'mensualidades_nueva', 0,
    'pct_anio_ampliacion', 5, 'mensualidades_ampliacion', 0,
    'pct_anio_renovacion', 2.5, 'mensualidades_renovacion', 0,
    'bono_meta_pct', 0,
    'exigir_pago', true,
    -- Lo ganado antes de esta fecha no genera comisión (clientes que ya existían).
    'desde', to_char((now() at time zone 'America/Bogota')::date, 'YYYY-MM-DD'));

create or replace function public.comisiones_validas(p jsonb)
returns boolean language plpgsql immutable as $$
declare k text;
begin
  if jsonb_typeof(p) <> 'object' then return false; end if;
  foreach k in array array['pct_implementacion', 'pct_anio_nueva', 'pct_anio_ampliacion', 'pct_anio_renovacion', 'bono_meta_pct'] loop
    if jsonb_typeof(p -> k) <> 'number' or (p ->> k)::numeric not between 0 and 100 then return false; end if;
  end loop;
  foreach k in array array['mensualidades_nueva', 'mensualidades_ampliacion', 'mensualidades_renovacion'] loop
    if jsonb_typeof(p -> k) <> 'number' or (p ->> k)::numeric not between 0 and 12 then return false; end if;
  end loop;
  if jsonb_typeof(p -> 'exigir_pago') <> 'boolean' then return false; end if;
  if jsonb_typeof(p -> 'desde') <> 'string' or (p ->> 'desde') !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
  perform (p ->> 'desde')::date;
  return true;
exception when others then return false;
end $$;

alter table public.configuracion drop constraint if exists configuracion_comisiones;
alter table public.configuracion add constraint configuracion_comisiones check (public.comisiones_validas(comisiones));

-- Quién ve y maneja las comisiones. Hoy: director comercial y administrador.
create or replace function public.puede_ver_comisiones()
returns boolean language sql stable security definer set search_path = public as $$
  select public.puede_aprobar()
$$;
revoke execute on function public.puede_ver_comisiones() from public, anon;
grant execute on function public.puede_ver_comisiones() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Pago recibido del cliente
-- ---------------------------------------------------------------------------
alter table public.oportunidades add column if not exists pago_recibido date;
comment on column public.oportunidades.pago_recibido is
  'Fecha en que el cliente pagó el primer mes. La marca el director o el administrador; habilita la comisión.';

create or replace function public.proteger_pago_recibido()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.pago_recibido is distinct from (case when tg_op = 'UPDATE' then old.pago_recibido end)
     and auth.uid() is not null and not public.puede_ver_comisiones() then
    raise exception 'Solo el director comercial o el administrador marcan el pago del cliente.' using errcode = '42501';
  end if;
  if new.pago_recibido is not null and new.pago_recibido > (now() at time zone 'America/Bogota')::date then
    raise exception 'La fecha del pago no puede ser futura.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists oportunidad_pago_recibido on public.oportunidades;
create trigger oportunidad_pago_recibido before insert or update of pago_recibido on public.oportunidades
  for each row execute function public.proteger_pago_recibido();

-- ---------------------------------------------------------------------------
-- 3. Liquidaciones cerradas y comisiones pagadas (fotos que no cambian)
-- ---------------------------------------------------------------------------
create table if not exists public.liquidaciones (
  mes date primary key check (extract(day from mes) = 1),
  configuracion jsonb not null,
  cerrada_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  cerrada_en timestamptz not null default now()
);

create table if not exists public.comisiones (
  id uuid primary key default gen_random_uuid(),
  mes date not null references public.liquidaciones (mes) on delete cascade,
  oportunidad_id uuid unique references public.oportunidades (id) on delete set null,
  perfil_id uuid references public.perfiles (id) on delete set null,
  entidad text not null default '',
  titulo text not null default '',
  tipo text not null,
  ganada_en date not null,
  pago_recibido date,
  valor_mensual numeric(14, 0) not null default 0,
  valor_implementacion numeric(14, 0) not null default 0,
  comision_implementacion numeric(14, 0) not null default 0,
  comision_suscripcion numeric(14, 0) not null default 0,
  bono numeric(14, 0) not null default 0,
  total numeric(14, 0) not null default 0,
  detalle text not null default ''
);
create index if not exists comisiones_mes_idx on public.comisiones (mes);
create index if not exists comisiones_perfil_idx on public.comisiones (perfil_id);

alter table public.liquidaciones enable row level security;
alter table public.comisiones enable row level security;
drop policy if exists liquidaciones_leer on public.liquidaciones;
create policy liquidaciones_leer on public.liquidaciones for select to authenticated using ((select public.puede_ver_comisiones()));
drop policy if exists comisiones_leer on public.comisiones;
create policy comisiones_leer on public.comisiones for select to authenticated
  using ((select public.puede_ver_comisiones()));
-- Solo se escriben con cerrar_liquidacion / reabrir_liquidacion.
revoke all on public.liquidaciones, public.comisiones from anon;
revoke insert, update, delete, truncate on public.liquidaciones, public.comisiones from authenticated;

-- ---------------------------------------------------------------------------
-- 4. Cálculo de la liquidación de un mes (mes de pago)
--    estado: pagada (liquidación cerrada) · a_pagar · falta_pago (ganada, el cliente no ha pagado)
-- ---------------------------------------------------------------------------
create or replace function public.calcular_comisiones(p_mes date)
returns table (
  estado text, oportunidad_id uuid, perfil_id uuid, entidad text, titulo text, tipo text,
  ganada_en date, pago_recibido date, valor_mensual numeric, valor_implementacion numeric,
  comision_implementacion numeric, comision_suscripcion numeric, bono numeric, total numeric, detalle text
) language plpgsql stable security definer set search_path = public as $$
declare
  v_mes date := date_trunc('month', p_mes)::date;
  c jsonb;
begin
  if not public.puede_ver_comisiones() then
    raise exception 'Solo el director comercial o el administrador ven las comisiones.' using errcode = '42501';
  end if;

  if exists (select 1 from public.liquidaciones l where l.mes = v_mes) then
    return query
      select 'pagada'::text, k.oportunidad_id, k.perfil_id, k.entidad, k.titulo, k.tipo, k.ganada_en, k.pago_recibido,
             k.valor_mensual::numeric, k.valor_implementacion::numeric, k.comision_implementacion::numeric,
             k.comision_suscripcion::numeric, k.bono::numeric, k.total::numeric, k.detalle
      from public.comisiones k
      where k.mes = v_mes
      order by k.perfil_id, k.ganada_en;
    return;
  end if;

  select comisiones into c from public.configuracion where id = 1;

  return query
  with ops as (
    select o.id, o.responsable_id, e.nombre as entidad, o.titulo, o.tipo, o.valor_mensual, o.pago_recibido,
           (o.etapa_desde at time zone 'America/Bogota')::date as ganada_en,
           coalesce((select p.valor_implementacion from public.propuestas p
                     where p.oportunidad_id = o.id and p.estado = 'aprobada'
                     order by (p.estado_cliente = 'aceptada') desc, p.actualizado_en desc limit 1), 0) as impl
    from public.oportunidades o
    join public.entidades e on e.id = o.entidad_id
    where o.etapa = 'ganada'
      and (o.etapa_desde at time zone 'America/Bogota')::date >= (c ->> 'desde')::date
      and (o.etapa_desde at time zone 'America/Bogota')::date < v_mes
      and not exists (select 1 from public.comisiones k where k.oportunidad_id = o.id)
  ),
  conpago as (
    select ops.*,
           (c ->> 'exigir_pago')::boolean and (ops.pago_recibido is null or ops.pago_recibido >= v_mes) as falta,
           -- Mes en que se paga: el siguiente a ganar o, si se exige, el siguiente al pago del cliente.
           (date_trunc('month', case when (c ->> 'exigir_pago')::boolean and ops.pago_recibido is not null
                                     then greatest(ops.ganada_en, ops.pago_recibido) else ops.ganada_en end)
              + interval '1 month')::date as mes_pago
    from ops
  ),
  cumple as (
    -- Quien cumplió la meta de valor mensual en el mes en que ganó.
    select m.perfil_id, m.mes
    from public.metas m
    where m.valor_mensual > 0
      and m.valor_mensual <= (select coalesce(sum(o.valor_mensual), 0) from public.oportunidades o
                              where o.etapa = 'ganada' and o.responsable_id = m.perfil_id
                                and date_trunc('month', o.etapa_desde at time zone 'America/Bogota')::date = m.mes)
  ),
  calc as (
    select x.*,
           round(x.impl * (c ->> 'pct_implementacion')::numeric / 100) as c_impl,
           round(x.valor_mensual * (c ->> ('mensualidades_' || x.tipo))::numeric
                 + x.valor_mensual * 12 * (c ->> ('pct_anio_' || x.tipo))::numeric / 100) as c_sus,
           exists (select 1 from cumple u where u.perfil_id = x.responsable_id
                   and u.mes = date_trunc('month', x.ganada_en)::date) as con_meta
    from conpago x
    where x.falta or x.mes_pago <= v_mes
  )
  select case when x.falta then 'falta_pago' else 'a_pagar' end,
         x.id, x.responsable_id, x.entidad, x.titulo, x.tipo, x.ganada_en, x.pago_recibido,
         x.valor_mensual::numeric, x.impl::numeric, x.c_impl, x.c_sus,
         case when x.con_meta then round((x.c_impl + x.c_sus) * (c ->> 'bono_meta_pct')::numeric / 100) else 0 end,
         x.c_impl + x.c_sus
           + case when x.con_meta then round((x.c_impl + x.c_sus) * (c ->> 'bono_meta_pct')::numeric / 100) else 0 end,
         concat_ws(' + ',
           case when x.impl > 0 and (c ->> 'pct_implementacion')::numeric > 0
                then (c ->> 'pct_implementacion') || '% de la implementación' end,
           case when (c ->> ('pct_anio_' || x.tipo))::numeric > 0
                then (c ->> ('pct_anio_' || x.tipo)) || '% de 12 mensualidades' end,
           case when (c ->> ('mensualidades_' || x.tipo))::numeric > 0
                then (c ->> ('mensualidades_' || x.tipo)) || ' mensualidad(es)' end,
           case when x.con_meta and (c ->> 'bono_meta_pct')::numeric > 0
                then 'bono ' || (c ->> 'bono_meta_pct') || '% por cumplir la meta' end)
  from calc x
  order by x.responsable_id, x.ganada_en;
end $$;
revoke execute on function public.calcular_comisiones(date) from public, anon;
grant execute on function public.calcular_comisiones(date) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Cerrar y reabrir una liquidación
-- ---------------------------------------------------------------------------
create or replace function public.cerrar_liquidacion(p_mes date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_mes date := date_trunc('month', p_mes)::date;
  v_n integer;
begin
  if not public.puede_ver_comisiones() then
    raise exception 'Solo el director comercial o el administrador cierran la liquidación.' using errcode = '42501';
  end if;
  if v_mes > date_trunc('month', now() at time zone 'America/Bogota')::date then
    raise exception 'No se puede cerrar la liquidación de un mes que aún no empieza.' using errcode = '23514';
  end if;
  if exists (select 1 from public.liquidaciones where mes = v_mes) then
    raise exception 'La liquidación de ese mes ya está cerrada.' using errcode = '23505';
  end if;
  -- En una sola instrucción: el cálculo (en vivo) ve la base antes de que exista la liquidación cerrada.
  with l as (
    insert into public.liquidaciones (mes, configuracion)
    values (v_mes, (select comisiones from public.configuracion where id = 1))
    returning mes
  )
  insert into public.comisiones (mes, oportunidad_id, perfil_id, entidad, titulo, tipo, ganada_en, pago_recibido,
    valor_mensual, valor_implementacion, comision_implementacion, comision_suscripcion, bono, total, detalle)
  select l.mes, t.oportunidad_id, t.perfil_id, t.entidad, t.titulo, t.tipo, t.ganada_en, t.pago_recibido,
         t.valor_mensual, t.valor_implementacion, t.comision_implementacion, t.comision_suscripcion, t.bono, t.total, t.detalle
  from l cross join public.calcular_comisiones(v_mes) t where t.estado = 'a_pagar';
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.cerrar_liquidacion(date) from public, anon;
grant execute on function public.cerrar_liquidacion(date) to authenticated;

create or replace function public.reabrir_liquidacion(p_mes date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.puede_ver_comisiones() then
    raise exception 'Solo el director comercial o el administrador reabren la liquidación.' using errcode = '42501';
  end if;
  delete from public.liquidaciones where mes = date_trunc('month', p_mes)::date;
end $$;
revoke execute on function public.reabrir_liquidacion(date) from public, anon;
grant execute on function public.reabrir_liquidacion(date) to authenticated;
