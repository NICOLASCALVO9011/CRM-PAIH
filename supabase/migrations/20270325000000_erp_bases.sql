-- ERP, fase 0: bases comunes. Terceros y plan de cuentas.
-- Ejecutar después de 20270320000000_gestion_usuarios.sql.
--
--  1. Permisos nuevos «terceros» y «contabilidad» (gerente comercial sí, vendedor no; se cambian en
--     Seguridad › Roles y permisos).
--  2. terceros: clientes, proveedores y empleados del ERP. Un cliente que ya está en el CRM NO se copia:
--     el tercero guarda solo el vínculo a la entidad (entidad_id) y los datos tributarios que el CRM no
--     tiene (tipo de persona, régimen, responsabilidades del RUT, correo de facturación). Nombre, NIT,
--     ciudad y departamento se leen siempre de la entidad y se editan en Entidades.
--     Un tercero sin entidad (proveedor, empleado, cliente que no es clínica) tiene sus propios datos.
--  3. Cuando una entidad pasa a «cliente», se crea sola su ficha de tercero (solo el vínculo).
--  4. Vista terceros_lista: une los dos casos con las mismas columnas, para pantallas e informes.
--  5. cuentas_contables: plan de cuentas con la estructura del PUC (clase 1, grupo 2, cuenta 4, subcuenta 6,
--     auxiliar 8 o más dígitos). Se siembra una base de referencia que el contador revisa y completa.
--     El padre debe existir, la naturaleza se hereda de la clase y una cuenta con hijas no se borra.
--  Todo queda en Seguridad › Auditoría. La lógica es SQL estándar en funciones pequeñas, igual que
--  src/lib/erp/*.ts, para poder llevarla a otro motor (ver docs/erp.md).

-- ---------------------------------------------------------------------------
-- 1. Permisos
-- ---------------------------------------------------------------------------
do $$
declare
  v_lista text[] := public.permisos_validos();
begin
  if not 'terceros' = any (v_lista) then v_lista := array_append(v_lista, 'terceros'); end if;
  if not 'contabilidad' = any (v_lista) then v_lista := array_append(v_lista, 'contabilidad'); end if;
  execute format('create or replace function public.permisos_validos() returns text[] language sql immutable as %L',
                 'select ' || quote_literal(v_lista::text) || '::text[]');
end $$;
revoke execute on function public.permisos_validos() from public, anon;
grant execute on function public.permisos_validos() to authenticated;

insert into public.permisos_rol (rol, permiso, permitido)
values ('director', 'terceros', true), ('comercial', 'terceros', false),
       ('director', 'contabilidad', true), ('comercial', 'contabilidad', false)
on conflict (rol, permiso) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Terceros
-- ---------------------------------------------------------------------------
-- Responsabilidades del RUT que usa la factura electrónica (casilla 53).
create or replace function public.responsabilidades_rut_validas()
returns text[] language sql immutable as $$
  select array['O-13', 'O-15', 'O-23', 'O-47', 'R-99-PN']
$$;
revoke execute on function public.responsabilidades_rut_validas() from public, anon;
grant execute on function public.responsabilidades_rut_validas() to authenticated;

create table if not exists public.terceros (
  id uuid primary key default gen_random_uuid(),
  -- Cliente del CRM: solo el vínculo. Los datos básicos viven en la entidad.
  entidad_id uuid unique references public.entidades (id) on delete cascade,
  -- Datos propios, solo para terceros sin entidad.
  nombre text not null default '' check (length(nombre) <= 200),
  tipo_documento text not null default 'nit' check (tipo_documento in ('nit', 'cc', 'ce', 'pasaporte', 'nit_extranjero')),
  numero_documento text not null default '' check (numero_documento = '' or numero_documento ~ '^[0-9A-Za-z]{3,20}$'),
  dv integer check (dv between 0 and 9),
  municipio_codigo text check (municipio_codigo is null or municipio_codigo ~ '^[0-9]{5}$'),
  ciudad text not null default '' check (length(ciudad) <= 100),
  departamento text not null default '' check (length(departamento) <= 100),
  -- Datos del ERP (para todos).
  tipo_persona text not null default 'juridica' check (tipo_persona in ('juridica', 'natural')),
  es_cliente boolean not null default false,
  es_proveedor boolean not null default false,
  es_empleado boolean not null default false,
  responsable_iva boolean not null default false,
  responsabilidades text[] not null default '{}',
  correo_facturacion text not null default '' check (correo_facturacion = '' or correo_facturacion ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  telefono text not null default '' check (length(telefono) <= 30),
  direccion text not null default '' check (length(direccion) <= 200),
  activo boolean not null default true,
  notas text not null default '' check (length(notas) <= 2000),
  creado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  constraint terceros_con_un_rol check (es_cliente or es_proveedor or es_empleado),
  constraint terceros_responsabilidades check (responsabilidades <@ public.responsabilidades_rut_validas()),
  -- Con entidad no se repiten nombre ni documento; sin entidad son obligatorios.
  constraint terceros_sin_duplicar check (
    (entidad_id is not null and nombre = '' and numero_documento = '' and dv is null and municipio_codigo is null
       and ciudad = '' and departamento = '')
    or (entidad_id is null and length(trim(nombre)) >= 2 and numero_documento <> '')
  )
);
create unique index if not exists terceros_documento_idx on public.terceros (tipo_documento, numero_documento)
  where entidad_id is null;
create index if not exists terceros_nombre_idx on public.terceros (lower(nombre));

-- Limpia, calcula el DV del NIT (mismo algoritmo DIAN de dv_nit) y no deja repetir un NIT que ya tiene una entidad.
create or replace function public.preparar_tercero()
returns trigger language plpgsql set search_path = public as $$
begin
  new.nombre := trim(coalesce(new.nombre, ''));
  new.numero_documento := regexp_replace(coalesce(new.numero_documento, ''), '[.\s,-]', '', 'g');
  new.correo_facturacion := lower(trim(coalesce(new.correo_facturacion, '')));
  new.actualizado_en := now();
  if new.entidad_id is null and new.tipo_documento = 'nit' and new.numero_documento ~ '^[0-9]{5,15}$' then
    new.dv := public.dv_nit(new.numero_documento);
    if exists (select 1 from public.entidades e where e.nit <> '' and split_part(e.nit, '-', 1) = new.numero_documento) then
      raise exception 'Ese NIT ya es una entidad del CRM. Vincule la entidad en lugar de crearla otra vez.'
        using errcode = '23505';
    end if;
  elsif new.entidad_id is null and new.tipo_documento <> 'nit' then
    new.dv := null;
  end if;
  if new.entidad_id is not null then
    new.es_cliente := true;
  end if;
  return new;
end $$;
revoke execute on function public.preparar_tercero() from public, anon, authenticated;
drop trigger if exists preparar_tercero on public.terceros;
create trigger preparar_tercero before insert or update on public.terceros
  for each row execute function public.preparar_tercero();

alter table public.terceros enable row level security;
drop policy if exists terceros_leer on public.terceros;
create policy terceros_leer on public.terceros for select to authenticated
  using ((select public.tiene_permiso('terceros')) or (select public.tiene_permiso('contabilidad')));
drop policy if exists terceros_crear on public.terceros;
create policy terceros_crear on public.terceros for insert to authenticated
  with check ((select public.tiene_permiso('terceros')));
drop policy if exists terceros_editar on public.terceros;
create policy terceros_editar on public.terceros for update to authenticated
  using ((select public.tiene_permiso('terceros'))) with check ((select public.tiene_permiso('terceros')));
drop policy if exists terceros_borrar on public.terceros;
create policy terceros_borrar on public.terceros for delete to authenticated
  using ((select public.tiene_permiso('terceros')) and (select public.tiene_permiso('eliminar')));
revoke all on public.terceros from anon;
revoke truncate on public.terceros from authenticated;
grant select, insert, update, delete on public.terceros to authenticated;

drop trigger if exists auditar on public.terceros;
create trigger auditar after insert or update or delete on public.terceros
  for each row execute function public.auditar('id');

-- ---------------------------------------------------------------------------
-- 3. Una entidad que pasa a «cliente» queda como tercero (solo el vínculo)
-- ---------------------------------------------------------------------------
create or replace function public.tercero_desde_entidad()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.estado = 'cliente' and (tg_op = 'INSERT' or old.estado is distinct from 'cliente') then
    insert into public.terceros (entidad_id, es_cliente) values (new.id, true)
    on conflict (entidad_id) do nothing;
  end if;
  return new;
end $$;
revoke execute on function public.tercero_desde_entidad() from public, anon, authenticated;
drop trigger if exists tercero_desde_entidad on public.entidades;
create trigger tercero_desde_entidad after insert or update of estado on public.entidades
  for each row execute function public.tercero_desde_entidad();

-- Los clientes que ya existen.
insert into public.terceros (entidad_id, es_cliente)
select id, true from public.entidades where estado = 'cliente'
on conflict (entidad_id) do nothing;

-- ---------------------------------------------------------------------------
-- 4. Vista con los datos completos de cada tercero (de la entidad o propios)
-- ---------------------------------------------------------------------------
create or replace view public.terceros_lista with (security_invoker = true) as
select
  t.id,
  t.entidad_id,
  case when t.entidad_id is null then 'propio' else 'crm' end as origen,
  coalesce(e.nombre, t.nombre) as nombre,
  case when t.entidad_id is null then t.tipo_documento else 'nit' end as tipo_documento,
  case when t.entidad_id is null then t.numero_documento else split_part(coalesce(e.nit, ''), '-', 1) end as numero_documento,
  case when t.entidad_id is null then t.dv else nullif(split_part(coalesce(e.nit, ''), '-', 2), '')::int end as dv,
  case when t.entidad_id is null then t.municipio_codigo else e.municipio_codigo end as municipio_codigo,
  case when t.entidad_id is null then t.ciudad else coalesce(e.ciudad, '') end as ciudad,
  case when t.entidad_id is null then t.departamento else coalesce(e.departamento, '') end as departamento,
  t.tipo_persona, t.es_cliente, t.es_proveedor, t.es_empleado, t.responsable_iva, t.responsabilidades,
  t.correo_facturacion, t.telefono, t.direccion, t.activo, t.notas, t.creado_en, t.actualizado_en
from public.terceros t
left join public.entidades e on e.id = t.entidad_id;
revoke all on public.terceros_lista from anon;
grant select on public.terceros_lista to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Plan de cuentas
-- ---------------------------------------------------------------------------
-- Nivel según los dígitos del código: 1 clase, 2 grupo, 4 cuenta, 6 subcuenta, 8 o más auxiliar.
create or replace function public.nivel_cuenta(p_codigo text)
returns text language sql immutable as $$
  select case
    when p_codigo !~ '^[1-9][0-9]*$' then null
    when length(p_codigo) = 1 then 'clase'
    when length(p_codigo) = 2 then 'grupo'
    when length(p_codigo) = 4 then 'cuenta'
    when length(p_codigo) = 6 then 'subcuenta'
    when length(p_codigo) between 8 and 12 and length(p_codigo) % 2 = 0 then 'auxiliar'
  end
$$;
revoke execute on function public.nivel_cuenta(text) from public, anon;
grant execute on function public.nivel_cuenta(text) to authenticated;

-- Código del padre: la clase de un grupo, el grupo de una cuenta, la cuenta de una subcuenta...
create or replace function public.padre_cuenta(p_codigo text)
returns text language sql immutable as $$
  select case
    when length(p_codigo) <= 1 then null
    when length(p_codigo) = 2 then left(p_codigo, 1)
    else left(p_codigo, length(p_codigo) - 2)
  end
$$;
revoke execute on function public.padre_cuenta(text) from public, anon;
grant execute on function public.padre_cuenta(text) to authenticated;

-- Naturaleza por clase: activos, gastos y costos son débito; pasivo, patrimonio e ingresos son crédito.
create or replace function public.naturaleza_clase(p_codigo text)
returns text language sql immutable as $$
  select case left(p_codigo, 1) when '2' then 'credito' when '3' then 'credito' when '4' then 'credito'
                                when '9' then 'credito' else 'debito' end
$$;
revoke execute on function public.naturaleza_clase(text) from public, anon;
grant execute on function public.naturaleza_clase(text) to authenticated;

create table if not exists public.cuentas_contables (
  codigo text primary key check (public.nivel_cuenta(codigo) is not null),
  nombre text not null check (length(trim(nombre)) between 2 and 150),
  naturaleza text not null check (naturaleza in ('debito', 'credito')),
  exige_tercero boolean not null default false,
  activa boolean not null default true,
  descripcion text not null default '' check (length(descripcion) <= 500),
  actualizado_en timestamptz not null default now(),
  padre text generated always as (public.padre_cuenta(codigo)) stored
    references public.cuentas_contables (codigo) on delete restrict
);
create index if not exists cuentas_padre_idx on public.cuentas_contables (padre);

create or replace function public.preparar_cuenta()
returns trigger language plpgsql set search_path = public as $$
begin
  new.nombre := trim(new.nombre);
  new.naturaleza := coalesce(new.naturaleza, public.naturaleza_clase(new.codigo));
  new.actualizado_en := now();
  if tg_op = 'UPDATE' and new.codigo <> old.codigo then
    raise exception 'El código de una cuenta no se cambia. Cree la cuenta nueva y desactive la anterior.'
      using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' and not new.activa and old.activa
     and exists (select 1 from public.cuentas_contables h where h.padre = new.codigo and h.activa) then
    raise exception 'Primero desactive las cuentas que dependen de %.', new.codigo using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.preparar_cuenta() from public, anon, authenticated;
drop trigger if exists preparar_cuenta on public.cuentas_contables;
create trigger preparar_cuenta before insert or update on public.cuentas_contables
  for each row execute function public.preparar_cuenta();

alter table public.cuentas_contables enable row level security;
drop policy if exists cuentas_leer on public.cuentas_contables;
create policy cuentas_leer on public.cuentas_contables for select to authenticated
  using ((select public.tiene_permiso('contabilidad')));
drop policy if exists cuentas_crear on public.cuentas_contables;
create policy cuentas_crear on public.cuentas_contables for insert to authenticated
  with check ((select public.tiene_permiso('contabilidad')));
drop policy if exists cuentas_editar on public.cuentas_contables;
create policy cuentas_editar on public.cuentas_contables for update to authenticated
  using ((select public.tiene_permiso('contabilidad'))) with check ((select public.tiene_permiso('contabilidad')));
drop policy if exists cuentas_borrar on public.cuentas_contables;
create policy cuentas_borrar on public.cuentas_contables for delete to authenticated
  using ((select public.tiene_permiso('contabilidad')) and (select public.tiene_permiso('eliminar')));
revoke all on public.cuentas_contables from anon;
revoke truncate on public.cuentas_contables from authenticated;
grant select, insert, update, delete on public.cuentas_contables to authenticated;

drop trigger if exists auditar on public.cuentas_contables;
create trigger auditar after insert or update or delete on public.cuentas_contables
  for each row execute function public.auditar('codigo');

-- Vista con nivel y si recibe movimientos (subcuenta o auxiliar sin hijas activas).
create or replace view public.cuentas_lista with (security_invoker = true) as
select c.codigo, c.nombre, c.naturaleza, c.exige_tercero, c.activa, c.descripcion, c.padre,
       public.nivel_cuenta(c.codigo) as nivel,
       (length(c.codigo) >= 6 and c.activa
        and not exists (select 1 from public.cuentas_contables h where h.padre = c.codigo and h.activa)) as recibe_movimientos
from public.cuentas_contables c;
revoke all on public.cuentas_lista from anon;
grant select on public.cuentas_lista to authenticated;

-- Base de referencia (estructura del PUC, Decreto 2650 de 1993). El contador la revisa y la completa.
-- La naturaleza la pone preparar_cuenta() según la clase, salvo las cuentas correctoras que van explícitas.
insert into public.cuentas_contables (codigo, nombre, naturaleza) values
('1', 'Activo', null), ('2', 'Pasivo', null), ('3', 'Patrimonio', null), ('4', 'Ingresos', null),
('5', 'Gastos', null), ('6', 'Costos de ventas', null), ('7', 'Costos de producción o de operación', null),
('8', 'Cuentas de orden deudoras', null), ('9', 'Cuentas de orden acreedoras', null),
('11', 'Disponible', null), ('12', 'Inversiones', null), ('13', 'Deudores', null), ('14', 'Inventarios', null),
('15', 'Propiedades, planta y equipo', null), ('16', 'Intangibles', null), ('17', 'Diferidos', null),
('18', 'Otros activos', null),
('21', 'Obligaciones financieras', null), ('22', 'Proveedores', null), ('23', 'Cuentas por pagar', null),
('24', 'Impuestos, gravámenes y tasas', null), ('25', 'Obligaciones laborales', null),
('26', 'Pasivos estimados y provisiones', null), ('27', 'Diferidos', null), ('28', 'Otros pasivos', null),
('31', 'Capital social', null), ('33', 'Reservas', null), ('36', 'Resultados del ejercicio', null),
('37', 'Resultados de ejercicios anteriores', null),
('41', 'Operacionales', null), ('42', 'No operacionales', null),
('51', 'Operacionales de administración', null), ('52', 'Operacionales de ventas', null),
('53', 'No operacionales', null), ('54', 'Impuesto de renta y complementarios', null),
('61', 'Costo de ventas y de prestación de servicios', null),
('1105', 'Caja', null), ('1110', 'Bancos', null), ('1120', 'Cuentas de ahorro', null),
('1305', 'Clientes', null), ('1330', 'Anticipos y avances', null),
('1355', 'Anticipo de impuestos y contribuciones o saldos a favor', null),
('1365', 'Cuentas por cobrar a trabajadores', null), ('1380', 'Deudores varios', null),
('1399', 'Provisiones', 'credito'),
('1524', 'Equipo de oficina', null), ('1528', 'Equipo de computación y comunicación', null),
('1592', 'Depreciación acumulada', 'credito'),
('1635', 'Licencias', null), ('1705', 'Gastos pagados por anticipado', null),
('2105', 'Bancos nacionales', null), ('2205', 'Proveedores nacionales', null),
('2335', 'Costos y gastos por pagar', null), ('2365', 'Retención en la fuente', null),
('2367', 'Impuesto a las ventas retenido', null), ('2368', 'Impuesto de industria y comercio retenido', null),
('2370', 'Retenciones y aportes de nómina', null), ('2404', 'De renta y complementarios', null),
('2408', 'Impuesto sobre las ventas por pagar', null), ('2412', 'De industria y comercio', null),
('2505', 'Salarios por pagar', null), ('2510', 'Cesantías consolidadas', null),
('2515', 'Intereses sobre cesantías', null), ('2520', 'Prima de servicios', null),
('2525', 'Vacaciones consolidadas', null), ('2705', 'Ingresos recibidos por anticipado', null),
('2805', 'Anticipos y avances recibidos', null),
('3105', 'Capital suscrito y pagado', null), ('3605', 'Utilidad del ejercicio', null),
('3610', 'Pérdida del ejercicio', 'debito'), ('3705', 'Utilidades acumuladas', null),
('3710', 'Pérdidas acumuladas', 'debito'),
('4155', 'Actividades inmobiliarias, empresariales y de alquiler', null),
('4175', 'Devoluciones en ventas', 'debito'),
('4210', 'Financieros', null), ('4250', 'Recuperaciones', null),
('5105', 'Gastos de personal', null), ('5110', 'Honorarios', null), ('5115', 'Impuestos', null),
('5120', 'Arrendamientos', null), ('5130', 'Seguros', null), ('5135', 'Servicios', null),
('5140', 'Gastos legales', null), ('5145', 'Mantenimiento y reparaciones', null),
('5160', 'Depreciaciones', null), ('5195', 'Diversos', null),
('5205', 'Gastos de personal', null), ('5235', 'Servicios', null), ('5295', 'Diversos', null),
('5305', 'Financieros', null), ('5405', 'Impuesto de renta y complementarios', null),
('6155', 'Actividades inmobiliarias, empresariales y de alquiler', null),
('110505', 'Caja general', null), ('111005', 'Moneda nacional', null),
('130505', 'Nacionales', null), ('220505', 'Nacionales', null),
('11100501', 'Banco de Bogotá', null), ('11100502', 'Nequi', null)
on conflict (codigo) do nothing;

update public.cuentas_contables set exige_tercero = true
where codigo in ('130505', '220505') and not exige_tercero;
