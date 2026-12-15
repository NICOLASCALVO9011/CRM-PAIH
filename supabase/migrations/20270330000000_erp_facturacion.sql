-- ERP, fase 1: facturación con emisión manual en la solución gratuita de la DIAN.
-- Ejecutar después de 20270325000000_erp_bases.sql.
--
--  1. Permiso nuevo «facturacion» (gerente comercial sí, vendedor no).
--  2. erp_emisor: quién factura (hoy persona natural, mañana la empresa), su resolución de numeración, el día
--     de facturación y cómo se emite: «dian_gratuita» (a mano en el portal de la DIAN), «cuenta_cobro» (si no está
--     obligado a facturar) o «alegra» (por API, para más adelante). Cambiar de emisor no rehace nada.
--  3. contratos: lo que se cobra a cada cliente (mensualidad anticipada, implementación en cuotas, IVA, inicio y
--     duración del acompañamiento). Una oportunidad que pasa a «Ganada» crea sola su contrato en borrador con los
--     valores de la propuesta aceptada; una persona lo revisa y lo activa.
--  4. facturas y factura_items: cada mes se generan los borradores de los contratos activos. La persona emite
--     la factura en el portal de la DIAN y registra aquí el número, el CUFE y el PDF. Emitida, ya no se cambia:
--     se anula con el número de la nota crédito.
--  5. generar_facturas(periodo) a mano o sola cada mañana (pg_cron) desde el día de facturación del emisor.
--  6. Almacenamiento privado «facturas» para los PDF.
--  Todo queda en Seguridad › Auditoría. Cálculos iguales en src/lib/erp/facturacion.ts (ver docs/erp.md).

-- ---------------------------------------------------------------------------
-- 1. Permiso
-- ---------------------------------------------------------------------------
do $$
declare
  v_lista text[] := public.permisos_validos();
begin
  if not 'facturacion' = any (v_lista) then v_lista := array_append(v_lista, 'facturacion'); end if;
  execute format('create or replace function public.permisos_validos() returns text[] language sql immutable as %L',
                 'select ' || quote_literal(v_lista::text) || '::text[]');
end $$;
revoke execute on function public.permisos_validos() from public, anon;
grant execute on function public.permisos_validos() to authenticated;

insert into public.permisos_rol (rol, permiso, permitido)
values ('director', 'facturacion', true), ('comercial', 'facturacion', false)
on conflict (rol, permiso) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Emisor
-- ---------------------------------------------------------------------------
create table if not exists public.erp_emisor (
  id integer primary key default 1 check (id = 1),
  tipo_persona text not null default 'natural' check (tipo_persona in ('natural', 'juridica')),
  nombre text not null default '' check (length(nombre) <= 200),
  tipo_documento text not null default 'cc' check (tipo_documento in ('nit', 'cc', 'ce')),
  numero_documento text not null default '' check (numero_documento = '' or numero_documento ~ '^[0-9]{5,15}$'),
  dv integer check (dv between 0 and 9),
  responsable_iva boolean not null default false,
  responsabilidades text[] not null default '{R-99-PN}' check (responsabilidades <@ public.responsabilidades_rut_validas()),
  direccion text not null default '' check (length(direccion) <= 200),
  municipio_codigo text check (municipio_codigo is null or municipio_codigo ~ '^[0-9]{5}$'),
  correo text not null default '' check (correo = '' or correo ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  telefono text not null default '' check (length(telefono) <= 30),
  modo_emision text not null default 'dian_gratuita' check (modo_emision in ('dian_gratuita', 'cuenta_cobro', 'alegra')),
  prefijo text not null default '' check (prefijo ~ '^[A-Z0-9]{0,4}$'),
  resolucion_numero text not null default '' check (length(resolucion_numero) <= 30),
  resolucion_fecha date,
  rango_desde integer check (rango_desde > 0),
  rango_hasta integer check (rango_hasta > 0),
  resolucion_vence date,
  dia_facturacion integer not null default 1 check (dia_facturacion between 1 and 28),
  dias_vencimiento integer not null default 10 check (dias_vencimiento between 0 and 90),
  iva_porcentaje numeric(5, 2) not null default 19 check (iva_porcentaje between 0 and 100),
  facturacion_automatica boolean not null default true,
  nota_pie text not null default '' check (length(nota_pie) <= 1000),
  actualizado_en timestamptz not null default now(),
  constraint emisor_rango check (rango_desde is null or rango_hasta is null or rango_hasta >= rango_desde)
);
insert into public.erp_emisor (id) values (1) on conflict (id) do nothing;

create or replace function public.preparar_emisor()
returns trigger language plpgsql set search_path = public as $$
begin
  new.nombre := trim(new.nombre);
  new.correo := lower(trim(new.correo));
  new.prefijo := upper(trim(new.prefijo));
  new.dv := case when new.numero_documento ~ '^[0-9]{5,15}$' then public.dv_nit(new.numero_documento) end;
  new.actualizado_en := now();
  return new;
end $$;
revoke execute on function public.preparar_emisor() from public, anon, authenticated;
drop trigger if exists preparar_emisor on public.erp_emisor;
create trigger preparar_emisor before insert or update on public.erp_emisor
  for each row execute function public.preparar_emisor();

alter table public.erp_emisor enable row level security;
drop policy if exists emisor_leer on public.erp_emisor;
create policy emisor_leer on public.erp_emisor for select to authenticated
  using ((select public.tiene_permiso('facturacion')) or (select public.tiene_permiso('contabilidad')));
drop policy if exists emisor_editar on public.erp_emisor;
create policy emisor_editar on public.erp_emisor for update to authenticated
  using ((select public.tiene_permiso('facturacion'))) with check ((select public.tiene_permiso('facturacion')));
revoke all on public.erp_emisor from anon;
revoke insert, delete, truncate on public.erp_emisor from authenticated;
grant select, update on public.erp_emisor to authenticated;
drop trigger if exists auditar on public.erp_emisor;
create trigger auditar after insert or update or delete on public.erp_emisor
  for each row execute function public.auditar('id');

-- ---------------------------------------------------------------------------
-- 3. Contratos
-- ---------------------------------------------------------------------------
create table if not exists public.contratos (
  id uuid primary key default gen_random_uuid(),
  tercero_id uuid not null references public.terceros (id) on delete restrict,
  oportunidad_id uuid unique references public.oportunidades (id) on delete set null,
  propuesta_id uuid references public.propuestas (id) on delete set null,
  concepto text not null default 'Suscripción tableros PAIH' check (length(trim(concepto)) between 3 and 200),
  valor_mensual numeric(14, 0) not null default 0 check (valor_mensual >= 0),
  valor_implementacion numeric(14, 0) not null default 0 check (valor_implementacion >= 0),
  cuotas_implementacion integer not null default 1 check (cuotas_implementacion between 1 and 12),
  iva_porcentaje numeric(5, 2) not null default 0 check (iva_porcentaje between 0 and 100),
  fecha_inicio date,
  meses integer not null default 12 check (meses between 1 and 120),
  estado text not null default 'borrador' check (estado in ('borrador', 'activo', 'suspendido', 'terminado')),
  notas text not null default '' check (length(notas) <= 2000),
  creado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  constraint contrato_activo_completo check (
    estado = 'borrador' or (fecha_inicio is not null and (valor_mensual > 0 or valor_implementacion > 0)))
);
create index if not exists contratos_tercero_idx on public.contratos (tercero_id);

create or replace function public.preparar_contrato()
returns trigger language plpgsql set search_path = public as $$
begin
  new.concepto := trim(new.concepto);
  new.actualizado_en := now();
  if new.fecha_inicio is not null then
    new.fecha_inicio := date_trunc('month', new.fecha_inicio)::date;  -- se factura por mes calendario
  end if;
  if not exists (select 1 from public.terceros t where t.id = new.tercero_id and t.es_cliente) then
    raise exception 'El contrato debe ser con un tercero marcado como cliente.' using errcode = '23514';
  end if;
  return new;
end $$;
revoke execute on function public.preparar_contrato() from public, anon, authenticated;
drop trigger if exists preparar_contrato on public.contratos;
create trigger preparar_contrato before insert or update on public.contratos
  for each row execute function public.preparar_contrato();

alter table public.contratos enable row level security;
drop policy if exists contratos_leer on public.contratos;
create policy contratos_leer on public.contratos for select to authenticated
  using ((select public.tiene_permiso('facturacion')) or (select public.tiene_permiso('contabilidad')));
drop policy if exists contratos_crear on public.contratos;
create policy contratos_crear on public.contratos for insert to authenticated
  with check ((select public.tiene_permiso('facturacion')));
drop policy if exists contratos_editar on public.contratos;
create policy contratos_editar on public.contratos for update to authenticated
  using ((select public.tiene_permiso('facturacion'))) with check ((select public.tiene_permiso('facturacion')));
drop policy if exists contratos_borrar on public.contratos;
create policy contratos_borrar on public.contratos for delete to authenticated
  using ((select public.tiene_permiso('facturacion')) and (select public.tiene_permiso('eliminar')) and estado = 'borrador');
revoke all on public.contratos from anon;
revoke truncate on public.contratos from authenticated;
grant select, insert, update, delete on public.contratos to authenticated;
drop trigger if exists auditar on public.contratos;
create trigger auditar after insert or update or delete on public.contratos
  for each row execute function public.auditar('id');

-- Oportunidad ganada → contrato en borrador con los valores de la propuesta aceptada (o la última aprobada).
create or replace function public.contrato_desde_oportunidad()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_tercero uuid;
  p public.propuestas;
begin
  if new.etapa <> 'ganada' or old.etapa = 'ganada' then return new; end if;
  if exists (select 1 from public.contratos where oportunidad_id = new.id) then return new; end if;
  insert into public.terceros (entidad_id, es_cliente) values (new.entidad_id, true) on conflict (entidad_id) do nothing;
  select id into v_tercero from public.terceros where entidad_id = new.entidad_id;
  if not (select es_cliente from public.terceros where id = v_tercero) then
    update public.terceros set es_cliente = true where id = v_tercero;
  end if;
  select * into p from public.propuestas
   where oportunidad_id = new.id and estado = 'aprobada'
   order by (estado_cliente = 'aceptada') desc, version desc, creado_en desc limit 1;
  insert into public.contratos (tercero_id, oportunidad_id, propuesta_id, concepto, valor_mensual, valor_implementacion,
                                iva_porcentaje, notas)
  values (v_tercero, new.id, p.id,
          left(coalesce(nullif(trim(case when p.paquete <> '' then 'Suscripción tableros PAIH ' || p.paquete end), ''),
                        'Suscripción tableros PAIH'), 200),
          coalesce(p.valor_mensual, new.valor_mensual), coalesce(p.valor_implementacion, 0),
          case when coalesce(p.con_iva, false) then (select iva_porcentaje from public.erp_emisor where id = 1) else 0 end,
          'Creado al ganar la oportunidad «' || new.titulo || '». Revise fecha de inicio y duración antes de activarlo.');
  return new;
end $$;
revoke execute on function public.contrato_desde_oportunidad() from public, anon, authenticated;
drop trigger if exists contrato_desde_oportunidad on public.oportunidades;
create trigger contrato_desde_oportunidad after update of etapa on public.oportunidades
  for each row execute function public.contrato_desde_oportunidad();

-- ---------------------------------------------------------------------------
-- 4. Facturas
-- ---------------------------------------------------------------------------
create table if not exists public.facturas (
  id uuid primary key default gen_random_uuid(),
  tipo text not null default 'factura' check (tipo in ('factura', 'cuenta_cobro')),
  tercero_id uuid not null references public.terceros (id) on delete restrict,
  contrato_id uuid references public.contratos (id) on delete restrict,
  concepto text not null default 'otro' check (concepto in ('mensualidad', 'implementacion', 'otro')),
  periodo date check (periodo is null or periodo = date_trunc('month', periodo)::date),
  cuota integer not null default 0 check (cuota between 0 and 12),
  fecha_emision date not null default current_date,
  fecha_vencimiento date not null default current_date,
  subtotal numeric(14, 0) not null default 0,
  iva numeric(14, 0) not null default 0,
  total numeric(14, 0) not null default 0,
  estado text not null default 'borrador' check (estado in ('borrador', 'emitida', 'anulada')),
  prefijo text not null default '' check (prefijo ~ '^[A-Z0-9]{0,4}$'),
  numero text not null default '' check (numero = '' or numero ~ '^[0-9]{1,10}$'),
  cufe text not null default '' check (cufe = '' or cufe ~ '^[0-9a-f]{96}$'),
  pdf_ruta text not null default '' check (pdf_ruta = '' or pdf_ruta ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}\.pdf$'),
  emitida_por uuid references public.perfiles (id) on delete set null,
  emitida_en timestamptz,
  anulada_motivo text not null default '' check (length(anulada_motivo) <= 500),
  nota_credito text not null default '' check (length(nota_credito) <= 30),
  notas text not null default '' check (length(notas) <= 1000),
  creado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  constraint factura_vence_despues check (fecha_vencimiento >= fecha_emision),
  constraint factura_emitida_completa check (
    estado = 'borrador' or (numero <> '' and (tipo = 'cuenta_cobro' or cufe <> ''))),
  constraint factura_anulada_motivo check (estado <> 'anulada' or length(trim(anulada_motivo)) >= 3)
);
create unique index if not exists facturas_numero_idx on public.facturas (tipo, prefijo, numero) where numero <> '';
create unique index if not exists facturas_periodo_idx on public.facturas (contrato_id, concepto, periodo, cuota)
  where contrato_id is not null and estado <> 'anulada';
create index if not exists facturas_tercero_idx on public.facturas (tercero_id, fecha_emision desc);
create index if not exists facturas_estado_idx on public.facturas (estado, fecha_emision);

create table if not exists public.factura_items (
  id uuid primary key default gen_random_uuid(),
  factura_id uuid not null references public.facturas (id) on delete cascade,
  orden integer not null default 1 check (orden between 1 and 100),
  descripcion text not null check (length(trim(descripcion)) between 2 and 300),
  cantidad numeric(12, 2) not null default 1 check (cantidad > 0),
  valor_unitario numeric(14, 0) not null check (valor_unitario >= 0),
  iva_porcentaje numeric(5, 2) not null default 0 check (iva_porcentaje between 0 and 100),
  subtotal numeric(14, 0) generated always as (round(cantidad * valor_unitario)) stored,
  iva numeric(14, 0) generated always as (round(round(cantidad * valor_unitario) * iva_porcentaje / 100)) stored
);
create index if not exists factura_items_factura_idx on public.factura_items (factura_id, orden);

-- Totales de la factura = suma de sus líneas (mismo cálculo que totalesFactura() en TypeScript).
create or replace function public.recalcular_factura(p_factura uuid)
returns void language sql security definer set search_path = public as $$
  update public.facturas f
     set subtotal = coalesce(s.sub, 0), iva = coalesce(s.iva, 0), total = coalesce(s.sub, 0) + coalesce(s.iva, 0)
    from (select sum(subtotal) sub, sum(iva) iva from public.factura_items where factura_id = p_factura) s
   where f.id = p_factura and f.estado = 'borrador'
$$;
revoke execute on function public.recalcular_factura(uuid) from public, anon, authenticated;

create or replace function public.items_cambiaron()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := coalesce(new.factura_id, old.factura_id);
begin
  if (select estado from public.facturas where id = v_id) <> 'borrador' then
    raise exception 'La factura ya fue emitida: no se cambian sus líneas. Anúlela con una nota crédito.' using errcode = '22023';
  end if;
  perform public.recalcular_factura(v_id);
  if tg_op = 'UPDATE' and old.factura_id <> new.factura_id then perform public.recalcular_factura(old.factura_id); end if;
  return coalesce(new, old);
end $$;
revoke execute on function public.items_cambiaron() from public, anon, authenticated;
drop trigger if exists items_cambiaron on public.factura_items;
create trigger items_cambiaron after insert or update or delete on public.factura_items
  for each row execute function public.items_cambiaron();

-- Reglas de la factura: emitida no se cambia (salvo el PDF y la anulación), el número queda dentro de la
-- resolución y la cuenta de cobro toma su consecutivo sola.
create or replace function public.proteger_factura()
returns trigger language plpgsql set search_path = public as $$
declare
  e public.erp_emisor;
begin
  new.actualizado_en := now();
  new.cufe := lower(trim(new.cufe));
  new.numero := trim(new.numero);
  if tg_op = 'INSERT' then
    if new.estado <> 'borrador' then
      raise exception 'Una factura se crea en borrador y se emite después.' using errcode = '22023';
    end if;
    return new;
  end if;
  if old.estado = 'anulada' then
    raise exception 'Una factura anulada no se cambia.' using errcode = '22023';
  end if;
  if old.estado = 'emitida' then
    if new.estado = 'emitida' and (new.pdf_ruta is distinct from old.pdf_ruta or new.notas is distinct from old.notas)
       and (new.tipo, new.tercero_id, new.contrato_id, new.fecha_emision, new.fecha_vencimiento, new.subtotal, new.iva,
            new.total, new.prefijo, new.numero, new.cufe)
           is not distinct from
           (old.tipo, old.tercero_id, old.contrato_id, old.fecha_emision, old.fecha_vencimiento, old.subtotal, old.iva,
            old.total, old.prefijo, old.numero, old.cufe) then
      return new;
    end if;
    if new.estado = 'anulada' then
      if new.tipo = 'factura' and length(trim(new.nota_credito)) < 1 then
        raise exception 'Para anular una factura electrónica escriba el número de la nota crédito emitida en la DIAN.'
          using errcode = '22023';
      end if;
      return new;
    end if;
    raise exception 'La factura ya fue emitida: no se cambia. Anúlela con una nota crédito.' using errcode = '22023';
  end if;
  -- De borrador a emitida.
  if new.estado = 'emitida' then
    select * into e from public.erp_emisor where id = 1;
    if new.total <= 0 then raise exception 'La factura no tiene valor.' using errcode = '22023'; end if;
    if new.tipo = 'cuenta_cobro' and new.numero = '' then
      new.numero := (select coalesce(max(numero::bigint), 0) + 1 from public.facturas
                      where tipo = 'cuenta_cobro' and numero <> '')::text;
    end if;
    if new.tipo = 'factura' then
      new.prefijo := e.prefijo;
      if e.rango_desde is not null and e.rango_hasta is not null
         and (new.numero !~ '^[0-9]+$' or new.numero::bigint not between e.rango_desde and e.rango_hasta) then
        raise exception 'El número % está fuera del rango autorizado por la DIAN (% a %).', new.numero, e.rango_desde, e.rango_hasta
          using errcode = '22023';
      end if;
    end if;
    new.emitida_por := auth.uid();
    new.emitida_en := now();
  elsif new.estado = 'anulada' then
    -- Un borrador que no se va a emitir se anula sin nota crédito.
    null;
  end if;
  return new;
end $$;
revoke execute on function public.proteger_factura() from public, anon, authenticated;
drop trigger if exists proteger_factura on public.facturas;
create trigger proteger_factura before insert or update on public.facturas
  for each row execute function public.proteger_factura();

alter table public.facturas enable row level security;
drop policy if exists facturas_leer on public.facturas;
create policy facturas_leer on public.facturas for select to authenticated
  using ((select public.tiene_permiso('facturacion')) or (select public.tiene_permiso('contabilidad')));
drop policy if exists facturas_crear on public.facturas;
create policy facturas_crear on public.facturas for insert to authenticated
  with check ((select public.tiene_permiso('facturacion')));
drop policy if exists facturas_editar on public.facturas;
create policy facturas_editar on public.facturas for update to authenticated
  using ((select public.tiene_permiso('facturacion'))) with check ((select public.tiene_permiso('facturacion')));
drop policy if exists facturas_borrar on public.facturas;
create policy facturas_borrar on public.facturas for delete to authenticated
  using ((select public.tiene_permiso('facturacion')) and estado = 'borrador');
revoke all on public.facturas from anon;
revoke truncate on public.facturas from authenticated;
grant select, insert, update, delete on public.facturas to authenticated;
drop trigger if exists auditar on public.facturas;
create trigger auditar after insert or update or delete on public.facturas
  for each row execute function public.auditar('id');

alter table public.factura_items enable row level security;
drop policy if exists items_leer on public.factura_items;
create policy items_leer on public.factura_items for select to authenticated
  using ((select public.tiene_permiso('facturacion')) or (select public.tiene_permiso('contabilidad')));
drop policy if exists items_escribir on public.factura_items;
create policy items_escribir on public.factura_items for all to authenticated
  using ((select public.tiene_permiso('facturacion'))) with check ((select public.tiene_permiso('facturacion')));
revoke all on public.factura_items from anon;
revoke truncate on public.factura_items from authenticated;
grant select, insert, update, delete on public.factura_items to authenticated;
drop trigger if exists auditar on public.factura_items;
create trigger auditar after insert or update or delete on public.factura_items
  for each row execute function public.auditar('factura_id,orden');

-- ---------------------------------------------------------------------------
-- 5. Borradores del mes
-- ---------------------------------------------------------------------------
create or replace function public.nombre_mes(p date)
returns text language sql immutable as $$
  select (array['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre',
                'noviembre', 'diciembre'])[extract(month from p)::int] || ' de ' || extract(year from p)::int
$$;
revoke execute on function public.nombre_mes(date) from public, anon;
grant execute on function public.nombre_mes(date) to authenticated;

-- Crea los borradores de un mes: la mensualidad anticipada de cada contrato activo dentro de su duración y la
-- cuota de implementación que caiga en ese mes. No repite lo que ya existe. Devuelve cuántos creó.
create or replace function public.generar_facturas(p_periodo date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  e public.erp_emisor;
  c public.contratos;
  v_mes date := date_trunc('month', p_periodo)::date;
  v_emision date;
  v_tipo text;
  v_id uuid;
  v_cuota integer;
  v_valor numeric;
  v_n integer := 0;
begin
  if auth.uid() is not null and not public.tiene_permiso('facturacion') then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  select * into e from public.erp_emisor where id = 1;
  v_emision := v_mes + (e.dia_facturacion - 1);
  v_tipo := case when e.modo_emision = 'cuenta_cobro' then 'cuenta_cobro' else 'factura' end;
  for c in select * from public.contratos
            where estado = 'activo' and fecha_inicio <= v_mes order by creado_en loop
    -- Mensualidad (pago anticipado del mes).
    if c.valor_mensual > 0 and v_mes < (c.fecha_inicio + make_interval(months => c.meses))::date
       and not exists (select 1 from public.facturas f where f.contrato_id = c.id and f.concepto = 'mensualidad'
                         and f.periodo = v_mes and f.estado <> 'anulada') then
      insert into public.facturas (tipo, tercero_id, contrato_id, concepto, periodo, fecha_emision, fecha_vencimiento)
      values (v_tipo, c.tercero_id, c.id, 'mensualidad', v_mes, v_emision, v_emision + e.dias_vencimiento)
      returning id into v_id;
      insert into public.factura_items (factura_id, orden, descripcion, cantidad, valor_unitario, iva_porcentaje)
      values (v_id, 1, c.concepto || ' - ' || public.nombre_mes(v_mes), 1, c.valor_mensual, c.iva_porcentaje);
      v_n := v_n + 1;
    end if;
    -- Cuota de implementación de este mes.
    v_cuota := ((extract(year from v_mes) - extract(year from c.fecha_inicio)) * 12
                + extract(month from v_mes) - extract(month from c.fecha_inicio))::int + 1;
    if c.valor_implementacion > 0 and v_cuota between 1 and c.cuotas_implementacion
       and not exists (select 1 from public.facturas f where f.contrato_id = c.id and f.concepto = 'implementacion'
                         and f.cuota = v_cuota and f.estado <> 'anulada') then
      -- La última cuota absorbe el redondeo para que la suma dé exacto.
      v_valor := case when v_cuota < c.cuotas_implementacion then round(c.valor_implementacion / c.cuotas_implementacion)
                      else c.valor_implementacion - round(c.valor_implementacion / c.cuotas_implementacion) * (c.cuotas_implementacion - 1) end;
      insert into public.facturas (tipo, tercero_id, contrato_id, concepto, periodo, cuota, fecha_emision, fecha_vencimiento)
      values (v_tipo, c.tercero_id, c.id, 'implementacion', v_mes, v_cuota, v_emision, v_emision + e.dias_vencimiento)
      returning id into v_id;
      insert into public.factura_items (factura_id, orden, descripcion, cantidad, valor_unitario, iva_porcentaje)
      values (v_id, 1, 'Implementación ' || c.concepto
                       || case when c.cuotas_implementacion > 1 then ' - cuota ' || v_cuota || ' de ' || c.cuotas_implementacion else '' end,
              1, v_valor, c.iva_porcentaje);
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;
revoke execute on function public.generar_facturas(date) from public, anon;
grant execute on function public.generar_facturas(date) to authenticated;

-- Para pg_cron: desde el día de facturación del emisor, genera los borradores del mes (no repite).
create or replace function public.generar_facturas_programadas(p_ahora timestamptz default now())
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_hoy date := (p_ahora at time zone 'America/Bogota')::date;
  e public.erp_emisor;
begin
  select * into e from public.erp_emisor where id = 1;
  if not e.facturacion_automatica or extract(day from v_hoy) < e.dia_facturacion then return 0; end if;
  return public.generar_facturas(v_hoy);
end $$;
revoke execute on function public.generar_facturas_programadas(timestamptz) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'paih-facturacion';
    perform cron.schedule('paih-facturacion', '10 11 * * *', 'select public.generar_facturas_programadas()');  -- 6:10 a. m. Bogotá
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Vistas para las pantallas
-- ---------------------------------------------------------------------------
create or replace view public.contratos_lista with (security_invoker = true) as
select c.*, t.nombre as cliente, t.numero_documento, t.dv, t.entidad_id,
       case when c.fecha_inicio is null then null
            else ((c.fecha_inicio + make_interval(months => c.meses))::date - 1) end as fecha_fin,
       (select count(*) from public.facturas f where f.contrato_id = c.id and f.estado = 'emitida') as facturas_emitidas
from public.contratos c
join public.terceros_lista t on t.id = c.tercero_id;
revoke all on public.contratos_lista from anon;
grant select on public.contratos_lista to authenticated;

create or replace view public.facturas_lista with (security_invoker = true) as
select f.*, t.nombre as cliente, t.tipo_documento, t.numero_documento, t.dv, t.correo_facturacion,
       t.direccion, t.ciudad, t.departamento, t.tipo_persona, t.responsable_iva,
       case when f.numero = '' then '' else f.prefijo || f.numero end as numero_completo
from public.facturas f
join public.terceros_lista t on t.id = f.tercero_id;
revoke all on public.facturas_lista from anon;
grant select on public.facturas_lista to authenticated;

-- ---------------------------------------------------------------------------
-- 6. PDF de las facturas (privado; carpeta = id de la factura)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('facturas', 'facturas', false, 5242880, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['application/pdf'];

drop policy if exists facturas_pdf_leer on storage.objects;
drop policy if exists facturas_pdf_subir on storage.objects;
drop policy if exists facturas_pdf_cambiar on storage.objects;
create policy facturas_pdf_leer on storage.objects for select to authenticated
  using (bucket_id = 'facturas' and (public.tiene_permiso('facturacion') or public.tiene_permiso('contabilidad')));
create policy facturas_pdf_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'facturas' and public.tiene_permiso('facturacion')
              and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}\.pdf$');
create policy facturas_pdf_cambiar on storage.objects for update to authenticated
  using (bucket_id = 'facturas' and public.tiene_permiso('facturacion'))
  with check (bucket_id = 'facturas' and public.tiene_permiso('facturacion')
              and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}\.pdf$');
-- Los PDF no se borran desde el CRM (respaldo de lo emitido).
