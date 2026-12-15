-- ERP, fase 2: tesorería y cartera.
-- Ejecutar después de 20270410000000_plan_ventas.sql (y de la fase 1, 20270330000000_erp_facturacion.sql).
--
--  1. Permiso nuevo «tesoreria» (gerente comercial sí, vendedor no).
--  2. tesoreria_cuentas: dónde está la plata (Banco de Bogotá, Nequi, caja), con su saldo inicial y su cuenta del
--     plan de cuentas para la contabilidad de la fase 4.
--  3. tesoreria_movimientos: cada ingreso y egreso, con categoría, tercero y referencia. Un ingreso puede abonar a
--     una factura (recaudo), con la retención que descontó el cliente. Los traslados entre cuentas son dos
--     movimientos enlazados (registrar_traslado).
--  4. cartera_facturas: cuánto debe cada factura emitida, días de vencida y edad de la cartera.
--  5. tesoreria_conciliaciones: por cuenta y mes, se marcan los movimientos que aparecen en el extracto y se cierra
--     cuando cuadra; un mes cerrado ya no se puede cambiar.
--  6. Vista de saldos por cuenta. El flujo de caja se calcula en src/lib/erp/tesoreria.ts con estos datos.
--  El sistema solo registra: nunca mueve dinero. Todo queda en Seguridad › Auditoría. Ver docs/erp.md.

-- ---------------------------------------------------------------------------
-- 1. Permiso
-- ---------------------------------------------------------------------------
do $$
declare
  v_lista text[] := public.permisos_validos();
begin
  if not 'tesoreria' = any (v_lista) then v_lista := array_append(v_lista, 'tesoreria'); end if;
  execute format('create or replace function public.permisos_validos() returns text[] language sql immutable as %L',
                 'select ' || quote_literal(v_lista::text) || '::text[]');
end $$;
revoke execute on function public.permisos_validos() from public, anon;
grant execute on function public.permisos_validos() to authenticated;

insert into public.permisos_rol (rol, permiso, permitido)
values ('director', 'tesoreria', true), ('comercial', 'tesoreria', false)
on conflict (rol, permiso) do nothing;

-- Categorías de los movimientos. Lista fija para que los informes y el flujo de caja sean comparables mes a mes.
create or replace function public.categorias_tesoreria(p_tipo text)
returns text[] language sql immutable as $$
  select case p_tipo
    when 'ingreso' then array['recaudo', 'aporte', 'prestamo', 'rendimientos', 'traslado', 'otro_ingreso']
    when 'egreso' then array['proveedores', 'licencias', 'nomina', 'impuestos', 'gastos_bancarios', 'arriendo_servicios',
                             'retiro', 'prestamo_pago', 'traslado', 'otro_egreso']
    else array[]::text[] end
$$;
revoke execute on function public.categorias_tesoreria(text) from public, anon;
grant execute on function public.categorias_tesoreria(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Cuentas de tesorería
-- ---------------------------------------------------------------------------
create table if not exists public.tesoreria_cuentas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(trim(nombre)) between 2 and 80),
  tipo text not null default 'banco' check (tipo in ('banco', 'billetera', 'caja')),
  entidad_financiera text not null default '' check (length(entidad_financiera) <= 80),
  -- Solo los últimos dígitos: el número completo no hace falta aquí.
  numero text not null default '' check (numero ~ '^[0-9]{0,6}$'),
  cuenta_contable text references public.cuentas_contables (codigo) on update cascade on delete restrict,
  saldo_inicial numeric(16,2) not null default 0,
  fecha_saldo_inicial date not null default date_trunc('month', current_date)::date,
  activa boolean not null default true,
  orden int not null default 0,
  notas text not null default '' check (length(notas) <= 1000),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index if not exists tesoreria_cuentas_nombre on public.tesoreria_cuentas (lower(nombre));

-- ---------------------------------------------------------------------------
-- 5. Conciliaciones (la tabla va antes porque los movimientos la consultan)
-- ---------------------------------------------------------------------------
create table if not exists public.tesoreria_conciliaciones (
  id uuid primary key default gen_random_uuid(),
  cuenta_id uuid not null references public.tesoreria_cuentas (id) on delete restrict,
  periodo date not null check (periodo = date_trunc('month', periodo)::date),
  saldo_extracto numeric(16,2),
  -- Se guardan al cerrar, como constancia.
  saldo_libros numeric(16,2),
  pendientes numeric(16,2),
  cerrada boolean not null default false,
  cerrada_por uuid references public.perfiles (id) on delete set null,
  cerrada_en timestamptz,
  notas text not null default '' check (length(notas) <= 1000),
  creado_en timestamptz not null default now(),
  unique (cuenta_id, periodo)
);

insert into public.tesoreria_cuentas (nombre, tipo, entidad_financiera, cuenta_contable, orden)
select v.nombre, v.tipo, v.entidad, case when exists (select 1 from public.cuentas_contables where codigo = v.codigo) then v.codigo end, v.orden
from (values ('Banco de Bogotá', 'banco', 'Banco de Bogotá', '11100501', 1),
             ('Nequi', 'billetera', 'Nequi (Bancolombia)', '11100502', 2),
             ('Caja general', 'caja', '', '110505', 3)) as v(nombre, tipo, entidad, codigo, orden)
where not exists (select 1 from public.tesoreria_cuentas);

create or replace function public.preparar_cuenta_tesoreria()
returns trigger language plpgsql set search_path = public as $$
begin
  new.actualizado_en := now();
  new.nombre := trim(new.nombre);
  if tg_op = 'UPDATE' and (new.saldo_inicial is distinct from old.saldo_inicial
                           or new.fecha_saldo_inicial is distinct from old.fecha_saldo_inicial)
     and exists (select 1 from public.tesoreria_conciliaciones c where c.cuenta_id = new.id and c.cerrada) then
    raise exception 'La cuenta ya tiene meses conciliados: el saldo inicial no se puede cambiar.' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.preparar_cuenta_tesoreria() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Movimientos
-- ---------------------------------------------------------------------------
create table if not exists public.tesoreria_movimientos (
  id uuid primary key default gen_random_uuid(),
  cuenta_id uuid not null references public.tesoreria_cuentas (id) on delete restrict,
  fecha date not null default current_date,
  tipo text not null check (tipo in ('ingreso', 'egreso')),
  categoria text not null,
  -- Siempre positivo: el tipo dice si entra o sale.
  valor numeric(16,2) not null check (valor > 0),
  tercero_id uuid references public.terceros (id) on delete restrict,
  -- Recaudo: la factura que se abona. Retención = lo que el cliente descontó (retención en la fuente, ICA) y
  -- también abona la factura aunque no entre a la cuenta.
  factura_id uuid references public.facturas (id) on delete restrict,
  retencion numeric(16,2) not null default 0 check (retencion >= 0),
  descripcion text not null default '' check (length(descripcion) <= 300),
  referencia text not null default '' check (length(referencia) <= 80),
  traslado_id uuid,
  conciliado boolean not null default false,
  -- Mes del extracto en que apareció. Un cheque de octubre que sale en el extracto de noviembre se concilia en
  -- noviembre, aunque octubre ya esté cerrado.
  conciliado_en date,
  creado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  constraint movimiento_categoria check (categoria = any (public.categorias_tesoreria(tipo))),
  constraint movimiento_factura_solo_recaudo check (factura_id is null or (tipo = 'ingreso' and categoria = 'recaudo')),
  constraint movimiento_retencion_con_factura check (retencion = 0 or factura_id is not null),
  constraint movimiento_traslado check ((categoria = 'traslado') = (traslado_id is not null)),
  constraint movimiento_conciliado check (conciliado = (conciliado_en is not null)
                                          and (conciliado_en is null or conciliado_en = date_trunc('month', conciliado_en)::date))
);
create index if not exists tesoreria_movimientos_cuenta on public.tesoreria_movimientos (cuenta_id, fecha);
create index if not exists tesoreria_movimientos_factura on public.tesoreria_movimientos (factura_id) where factura_id is not null;
create index if not exists tesoreria_movimientos_traslado on public.tesoreria_movimientos (traslado_id) where traslado_id is not null;

-- ¿El mes de esta fecha ya está conciliado y cerrado en esa cuenta?
create or replace function public.mes_cerrado(p_cuenta uuid, p_fecha date)
returns boolean language sql stable set search_path = public as $$
  select exists (select 1 from public.tesoreria_conciliaciones c
                 where c.cuenta_id = p_cuenta and c.cerrada and c.periodo = date_trunc('month', p_fecha)::date)
$$;
revoke execute on function public.mes_cerrado(uuid, date) from public, anon;
grant execute on function public.mes_cerrado(uuid, date) to authenticated;

-- Lo abonado a una factura (valor recibido + retención), sin contar un movimiento dado.
create or replace function public.abonado_factura(p_factura uuid, p_sin uuid default null)
returns numeric language sql stable set search_path = public as $$
  select coalesce(sum(m.valor + m.retencion), 0) from public.tesoreria_movimientos m
  where m.factura_id = p_factura and (p_sin is null or m.id <> p_sin)
$$;
revoke execute on function public.abonado_factura(uuid, uuid) from public, anon;
grant execute on function public.abonado_factura(uuid, uuid) to authenticated;

create or replace function public.preparar_movimiento()
returns trigger language plpgsql set search_path = public as $$
declare
  f public.facturas;
  v_abonado numeric;
begin
  -- Marcar o desmarcar en el extracto de un mes abierto se permite aunque el mes del movimiento ya esté cerrado.
  if tg_op = 'UPDATE' then
    if new.conciliado and new.conciliado_en is null then
      new.conciliado_en := greatest(date_trunc('month', new.fecha)::date, coalesce(
        (select (max(c.periodo) + interval '1 month')::date from public.tesoreria_conciliaciones c
         where c.cuenta_id = new.cuenta_id and c.cerrada), date_trunc('month', new.fecha)::date));
    elsif not new.conciliado then
      new.conciliado_en := null;
    end if;
    if new.conciliado_en is distinct from old.conciliado_en then
      if old.conciliado_en is not null and public.mes_cerrado(old.cuenta_id, old.conciliado_en) then
        raise exception 'Ese movimiento ya quedó conciliado en un mes cerrado.' using errcode = '22023';
      end if;
      if new.conciliado_en is not null and (public.mes_cerrado(new.cuenta_id, new.conciliado_en) or new.conciliado_en < date_trunc('month', new.fecha)) then
        raise exception 'No se puede conciliar en ese mes.' using errcode = '22023';
      end if;
    end if;
    if public.mes_cerrado(old.cuenta_id, old.fecha)
       and (to_jsonb(new) - array['conciliado', 'conciliado_en', 'actualizado_en']) = (to_jsonb(old) - array['conciliado', 'conciliado_en', 'actualizado_en']) then
      new.actualizado_en := now();
      return new;
    end if;
  end if;
  if tg_op in ('UPDATE', 'DELETE') and public.mes_cerrado(old.cuenta_id, old.fecha) then
    raise exception 'El mes % de esta cuenta ya está conciliado y cerrado: no se puede cambiar.', to_char(old.fecha, 'MM/YYYY')
      using errcode = '22023';
  end if;
  if tg_op = 'DELETE' then return old; end if;

  if public.mes_cerrado(new.cuenta_id, new.fecha) then
    raise exception 'El mes % de esta cuenta ya está conciliado y cerrado: registre el movimiento en un mes abierto.', to_char(new.fecha, 'MM/YYYY')
      using errcode = '22023';
  end if;
  if not (select activa from public.tesoreria_cuentas where id = new.cuenta_id) and tg_op = 'INSERT' then
    raise exception 'La cuenta está inactiva.' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' then
    new.conciliado_en := case when new.conciliado then coalesce(new.conciliado_en, date_trunc('month', new.fecha)::date) end;
  end if;
  new.actualizado_en := now();
  new.descripcion := trim(new.descripcion);
  new.referencia := trim(new.referencia);
  if tg_op = 'UPDATE' and old.traslado_id is not null
     and (new.valor <> old.valor or new.fecha <> old.fecha or new.tipo <> old.tipo or new.cuenta_id <> old.cuenta_id) then
    raise exception 'Un traslado no se edita: elimínelo y regístrelo de nuevo.' using errcode = '22023';
  end if;

  if new.factura_id is not null then
    select * into f from public.facturas where id = new.factura_id;
    if f.estado <> 'emitida' then
      raise exception 'Solo se abona a facturas emitidas (esta está «%»).', f.estado using errcode = '22023';
    end if;
    -- El tercero del recaudo es siempre el cliente de la factura.
    new.tercero_id := f.tercero_id;
    v_abonado := public.abonado_factura(new.factura_id, case when tg_op = 'UPDATE' then new.id end);
    if v_abonado + new.valor + new.retencion > f.total then
      raise exception 'El abono supera el saldo de la factura: le quedan % por pagar.', '$ ' || to_char(f.total - v_abonado, 'FM999G999G999G990')
        using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.preparar_movimiento() from public, anon, authenticated;

-- Borrar un lado de un traslado borra el otro.
create or replace function public.borrar_traslado()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.traslado_id is not null and pg_trigger_depth() = 1 then
    delete from public.tesoreria_movimientos where traslado_id = old.traslado_id and id <> old.id;
  end if;
  return old;
end $$;
revoke execute on function public.borrar_traslado() from public, anon, authenticated;

-- Traslado entre cuentas propias (por ejemplo de Nequi al Banco de Bogotá): dos movimientos enlazados.
create or replace function public.registrar_traslado(p_origen uuid, p_destino uuid, p_fecha date, p_valor numeric,
                                                      p_descripcion text default '', p_referencia text default '')
returns uuid language plpgsql set search_path = public as $$
declare
  v_id uuid := gen_random_uuid();
begin
  if not public.tiene_permiso('tesoreria') then
    raise exception 'Su rol no tiene permiso de tesorería.' using errcode = '42501';
  end if;
  if p_origen = p_destino then
    raise exception 'El origen y el destino deben ser cuentas distintas.' using errcode = '22023';
  end if;
  insert into public.tesoreria_movimientos (cuenta_id, fecha, tipo, categoria, valor, descripcion, referencia, traslado_id)
  values (p_origen, p_fecha, 'egreso', 'traslado', p_valor, coalesce(p_descripcion, ''), coalesce(p_referencia, ''), v_id),
         (p_destino, p_fecha, 'ingreso', 'traslado', p_valor, coalesce(p_descripcion, ''), coalesce(p_referencia, ''), v_id);
  return v_id;
end $$;
revoke execute on function public.registrar_traslado(uuid, uuid, date, numeric, text, text) from public, anon;
grant execute on function public.registrar_traslado(uuid, uuid, date, numeric, text, text) to authenticated;

-- Una factura con abonos no se anula: primero se eliminan los abonos (o se registra la devolución).
create or replace function public.factura_con_abonos()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.estado = 'anulada' and old.estado <> 'anulada' and public.abonado_factura(new.id) > 0 then
    raise exception 'La factura tiene pagos registrados en Tesorería: elimínelos antes de anularla.' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.factura_con_abonos() from public, anon, authenticated;
drop trigger if exists factura_con_abonos on public.facturas;
create trigger factura_con_abonos before update of estado on public.facturas
  for each row execute function public.factura_con_abonos();

drop trigger if exists preparar_cuenta_tesoreria on public.tesoreria_cuentas;
create trigger preparar_cuenta_tesoreria before update on public.tesoreria_cuentas
  for each row execute function public.preparar_cuenta_tesoreria();
drop trigger if exists preparar_movimiento on public.tesoreria_movimientos;
create trigger preparar_movimiento before insert or update or delete on public.tesoreria_movimientos
  for each row execute function public.preparar_movimiento();
drop trigger if exists borrar_traslado on public.tesoreria_movimientos;
create trigger borrar_traslado after delete on public.tesoreria_movimientos
  for each row execute function public.borrar_traslado();

-- Saldo en libros de una cuenta al final de un día.
create or replace function public.saldo_cuenta(p_cuenta uuid, p_hasta date)
returns numeric language sql stable set search_path = public as $$
  select c.saldo_inicial + coalesce((
    select sum(case when m.tipo = 'ingreso' then m.valor else -m.valor end)
    from public.tesoreria_movimientos m
    where m.cuenta_id = c.id and m.fecha >= c.fecha_saldo_inicial and m.fecha <= p_hasta), 0)
  from public.tesoreria_cuentas c where c.id = p_cuenta
$$;
revoke execute on function public.saldo_cuenta(uuid, date) from public, anon;
grant execute on function public.saldo_cuenta(uuid, date) to authenticated;

-- Cerrar la conciliación de un mes: el saldo del extracto debe ser igual al saldo en libros menos lo que aún no
-- aparece en el extracto (movimientos sin marcar hasta ese mes).
create or replace function public.cerrar_conciliacion(p_cuenta uuid, p_periodo date, p_saldo_extracto numeric, p_notas text default '')
returns public.tesoreria_conciliaciones language plpgsql security definer set search_path = public as $$
declare
  v_periodo date := date_trunc('month', p_periodo)::date;
  v_fin date := (date_trunc('month', p_periodo) + interval '1 month - 1 day')::date;
  v_libros numeric;
  v_pend numeric;
  r public.tesoreria_conciliaciones;
begin
  if not public.tiene_permiso('tesoreria') then
    raise exception 'Su rol no tiene permiso de tesorería.' using errcode = '42501';
  end if;
  if v_fin >= current_date then
    raise exception 'Solo se cierran meses terminados.' using errcode = '22023';
  end if;
  if exists (select 1 from public.tesoreria_conciliaciones c join public.tesoreria_cuentas t on t.id = c.cuenta_id
             where c.cuenta_id = p_cuenta and not c.cerrada and c.periodo < v_periodo
               and c.periodo >= date_trunc('month', t.fecha_saldo_inicial)) then
    raise exception 'Hay un mes anterior abierto: ciérrelo primero.' using errcode = '22023';
  end if;
  v_libros := public.saldo_cuenta(p_cuenta, v_fin);
  select coalesce(sum(case when m.tipo = 'ingreso' then m.valor else -m.valor end), 0) into v_pend
  from public.tesoreria_movimientos m join public.tesoreria_cuentas t on t.id = m.cuenta_id
  where m.cuenta_id = p_cuenta and m.fecha >= t.fecha_saldo_inicial and m.fecha <= v_fin
    and (not m.conciliado or m.conciliado_en > v_periodo);
  if p_saldo_extracto is null or v_libros - v_pend <> p_saldo_extracto then
    raise exception 'No cuadra: libros % menos pendientes % = %, y el extracto dice %.',
      v_libros, v_pend, v_libros - v_pend, coalesce(p_saldo_extracto::text, '(vacío)') using errcode = '22023';
  end if;
  insert into public.tesoreria_conciliaciones (cuenta_id, periodo, saldo_extracto, saldo_libros, pendientes, cerrada,
                                               cerrada_por, cerrada_en, notas)
  values (p_cuenta, v_periodo, p_saldo_extracto, v_libros, v_pend, true, auth.uid(), now(), coalesce(p_notas, ''))
  on conflict (cuenta_id, periodo) do update
    set saldo_extracto = excluded.saldo_extracto, saldo_libros = excluded.saldo_libros, pendientes = excluded.pendientes,
        cerrada = true, cerrada_por = excluded.cerrada_por, cerrada_en = excluded.cerrada_en, notas = excluded.notas
  returning * into r;
  return r;
end $$;
revoke execute on function public.cerrar_conciliacion(uuid, date, numeric, text) from public, anon;
grant execute on function public.cerrar_conciliacion(uuid, date, numeric, text) to authenticated;

-- Reabrir un mes (solo el último cerrado de la cuenta, y solo quien puede eliminar).
create or replace function public.reabrir_conciliacion(p_cuenta uuid, p_periodo date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.tiene_permiso('tesoreria') and public.tiene_permiso('eliminar')) then
    raise exception 'Solo quien tiene los permisos de tesorería y de eliminar puede reabrir un mes.' using errcode = '42501';
  end if;
  if exists (select 1 from public.tesoreria_conciliaciones where cuenta_id = p_cuenta and cerrada
             and periodo > date_trunc('month', p_periodo)::date) then
    raise exception 'Hay meses posteriores cerrados: reabra primero el más reciente.' using errcode = '22023';
  end if;
  update public.tesoreria_conciliaciones set cerrada = false, cerrada_por = null, cerrada_en = null
  where cuenta_id = p_cuenta and periodo = date_trunc('month', p_periodo)::date;
end $$;
revoke execute on function public.reabrir_conciliacion(uuid, date) from public, anon;
grant execute on function public.reabrir_conciliacion(uuid, date) to authenticated;


-- ---------------------------------------------------------------------------
-- 4 y 6. Vistas
-- ---------------------------------------------------------------------------
create or replace view public.tesoreria_saldos with (security_invoker = true) as
select c.*, cc.nombre as cuenta_contable_nombre,
       c.saldo_inicial + coalesce(sum(case when m.tipo = 'ingreso' then m.valor else -m.valor end)
                                  filter (where m.fecha >= c.fecha_saldo_inicial and m.fecha <= current_date), 0) as saldo,
       coalesce(sum(m.valor) filter (where m.tipo = 'ingreso' and m.fecha >= date_trunc('month', current_date)
                                     and m.fecha <= current_date), 0) as ingresos_mes,
       coalesce(sum(m.valor) filter (where m.tipo = 'egreso' and m.fecha >= date_trunc('month', current_date)
                                     and m.fecha <= current_date), 0) as egresos_mes,
       count(m.id) filter (where not m.conciliado and m.fecha >= c.fecha_saldo_inicial) as sin_conciliar,
       (select max(k.periodo) from public.tesoreria_conciliaciones k where k.cuenta_id = c.id and k.cerrada) as ultimo_mes_conciliado
from public.tesoreria_cuentas c
left join public.cuentas_contables cc on cc.codigo = c.cuenta_contable
left join public.tesoreria_movimientos m on m.cuenta_id = c.id
group by c.id, cc.nombre;
revoke all on public.tesoreria_saldos from anon;
grant select on public.tesoreria_saldos to authenticated;

create or replace view public.tesoreria_movimientos_lista with (security_invoker = true) as
select m.*, c.nombre as cuenta, t.nombre as tercero,
       case when f.id is null then '' else f.prefijo || f.numero end as factura_numero,
       p.nombre as creado_por_nombre,
       public.mes_cerrado(m.cuenta_id, m.fecha) as cerrado
from public.tesoreria_movimientos m
join public.tesoreria_cuentas c on c.id = m.cuenta_id
left join public.terceros_lista t on t.id = m.tercero_id
left join public.facturas f on f.id = m.factura_id
left join public.perfiles p on p.id = m.creado_por;
revoke all on public.tesoreria_movimientos_lista from anon;
grant select on public.tesoreria_movimientos_lista to authenticated;

-- Cartera: facturas emitidas con su saldo. Edad por días desde el vencimiento.
create or replace view public.cartera_facturas with (security_invoker = true) as
select f.id, f.tipo, f.tercero_id, f.contrato_id, f.concepto, f.periodo, f.cuota, f.fecha_emision, f.fecha_vencimiento,
       f.total, f.prefijo || f.numero as numero_completo, t.nombre as cliente, t.correo_facturacion, t.entidad_id,
       coalesce(a.pagado, 0) as pagado, coalesce(a.retenido, 0) as retenido,
       f.total - coalesce(a.pagado, 0) - coalesce(a.retenido, 0) as saldo,
       a.ultimo_pago,
       greatest(current_date - f.fecha_vencimiento, 0) as dias_vencida,
       case when f.total - coalesce(a.pagado, 0) - coalesce(a.retenido, 0) <= 0 then 'pagada'
            when current_date <= f.fecha_vencimiento then 'al_dia'
            when current_date - f.fecha_vencimiento <= 30 then '1_30'
            when current_date - f.fecha_vencimiento <= 60 then '31_60'
            when current_date - f.fecha_vencimiento <= 90 then '61_90'
            else 'mas_90' end as edad
from public.facturas f
join public.terceros_lista t on t.id = f.tercero_id
left join lateral (
  select sum(m.valor) as pagado, sum(m.retencion) as retenido, max(m.fecha) as ultimo_pago
  from public.tesoreria_movimientos m where m.factura_id = f.id
) a on true
where f.estado = 'emitida';
revoke all on public.cartera_facturas from anon;
grant select on public.cartera_facturas to authenticated;

-- ---------------------------------------------------------------------------
-- Seguridad (RLS) y auditoría
-- ---------------------------------------------------------------------------
alter table public.tesoreria_cuentas enable row level security;
alter table public.tesoreria_movimientos enable row level security;
alter table public.tesoreria_conciliaciones enable row level security;

drop policy if exists tes_cuentas_leer on public.tesoreria_cuentas;
create policy tes_cuentas_leer on public.tesoreria_cuentas for select to authenticated
  using ((select public.tiene_permiso('tesoreria')) or (select public.tiene_permiso('contabilidad')));
drop policy if exists tes_cuentas_crear on public.tesoreria_cuentas;
create policy tes_cuentas_crear on public.tesoreria_cuentas for insert to authenticated
  with check ((select public.tiene_permiso('tesoreria')));
drop policy if exists tes_cuentas_editar on public.tesoreria_cuentas;
create policy tes_cuentas_editar on public.tesoreria_cuentas for update to authenticated
  using ((select public.tiene_permiso('tesoreria'))) with check ((select public.tiene_permiso('tesoreria')));
drop policy if exists tes_cuentas_borrar on public.tesoreria_cuentas;
create policy tes_cuentas_borrar on public.tesoreria_cuentas for delete to authenticated
  using ((select public.tiene_permiso('tesoreria')) and (select public.tiene_permiso('eliminar')));

-- Cartera: quien factura también ve los pagos de las facturas.
drop policy if exists tes_mov_leer on public.tesoreria_movimientos;
create policy tes_mov_leer on public.tesoreria_movimientos for select to authenticated
  using ((select public.tiene_permiso('tesoreria')) or (select public.tiene_permiso('contabilidad'))
         or (factura_id is not null and (select public.tiene_permiso('facturacion'))));
drop policy if exists tes_mov_crear on public.tesoreria_movimientos;
create policy tes_mov_crear on public.tesoreria_movimientos for insert to authenticated
  with check ((select public.tiene_permiso('tesoreria')));
drop policy if exists tes_mov_editar on public.tesoreria_movimientos;
create policy tes_mov_editar on public.tesoreria_movimientos for update to authenticated
  using ((select public.tiene_permiso('tesoreria'))) with check ((select public.tiene_permiso('tesoreria')));
drop policy if exists tes_mov_borrar on public.tesoreria_movimientos;
create policy tes_mov_borrar on public.tesoreria_movimientos for delete to authenticated
  using ((select public.tiene_permiso('tesoreria')) and (select public.tiene_permiso('eliminar')));

-- Conciliaciones: se leen; se escriben solo con cerrar_conciliacion y reabrir_conciliacion, que revisan el permiso.
drop policy if exists tes_conc_leer on public.tesoreria_conciliaciones;
create policy tes_conc_leer on public.tesoreria_conciliaciones for select to authenticated
  using ((select public.tiene_permiso('tesoreria')) or (select public.tiene_permiso('contabilidad')));
revoke all on public.tesoreria_cuentas, public.tesoreria_movimientos, public.tesoreria_conciliaciones from anon;
grant select, insert, update, delete on public.tesoreria_cuentas, public.tesoreria_movimientos to authenticated;
-- Directo a la tabla solo se lee; cerrar y reabrir pasan por las funciones.
revoke insert, update, delete, truncate on public.tesoreria_conciliaciones from authenticated;
grant select on public.tesoreria_conciliaciones to authenticated;

drop trigger if exists auditar on public.tesoreria_cuentas;
create trigger auditar after insert or update or delete on public.tesoreria_cuentas
  for each row execute function public.auditar('id');
drop trigger if exists auditar on public.tesoreria_movimientos;
create trigger auditar after insert or update or delete on public.tesoreria_movimientos
  for each row execute function public.auditar('id');
drop trigger if exists auditar on public.tesoreria_conciliaciones;
create trigger auditar after insert or update or delete on public.tesoreria_conciliaciones
  for each row execute function public.auditar('id');
