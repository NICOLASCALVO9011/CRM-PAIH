-- Permisos por rol, administrables desde Configuración › Roles y permisos.
--
-- Roles (los mismos de siempre, con nombre visible nuevo):
--   admin     → Administrador: siempre tiene todos los permisos; no se guarda en la tabla.
--   director  → Gerente comercial.
--   comercial → Vendedor.
--
-- Cada permiso se aplica en la base de datos (RLS y funciones), no solo en la pantalla,
-- salvo «importar» y «exportar», que trabajan sobre datos que el usuario ya puede ver.
-- Ejecutar después de 20270101000000_comisiones.sql.

-- ---------------------------------------------------------------------------
-- 1. Catálogo de permisos y tabla rol × permiso
-- ---------------------------------------------------------------------------
create or replace function public.permisos_validos()
returns text[] language sql immutable as $$
  select array[
    'embudo', 'entidades', 'visitas', 'propuestas', 'tareas', 'pronostico', 'informes', 'comisiones', 'configuracion',
    'ver_todo', 'gerencia', 'eliminar', 'importar', 'exportar'
  ]
$$;

create table if not exists public.permisos_rol (
  rol public.rol_usuario not null check (rol <> 'admin'),
  permiso text not null check (permiso = any (public.permisos_validos())),
  permitido boolean not null default false,
  actualizado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  actualizado_en timestamptz not null default now(),
  primary key (rol, permiso)
);

-- Valores por defecto: el vendedor no ve comisiones, informes ni la configuración del negocio,
-- y solo ve sus propias oportunidades.
insert into public.permisos_rol (rol, permiso, permitido)
select r.rol::public.rol_usuario, p.permiso,
  case
    when r.rol = 'director' then true
    else p.permiso in ('embudo', 'entidades', 'visitas', 'propuestas', 'tareas', 'pronostico')
  end
from (values ('comercial'), ('director')) r(rol)
cross join unnest(public.permisos_validos()) p(permiso)
on conflict (rol, permiso) do nothing;

create or replace function public.sellar_permiso()
returns trigger language plpgsql set search_path = public as $$
begin
  new.actualizado_por := auth.uid();
  new.actualizado_en := now();
  return new;
end $$;
drop trigger if exists sellar_permiso on public.permisos_rol;
create trigger sellar_permiso before insert or update on public.permisos_rol
  for each row execute function public.sellar_permiso();

-- ---------------------------------------------------------------------------
-- 2. ¿Tengo este permiso?
-- ---------------------------------------------------------------------------
create or replace function public.tiene_permiso(p_permiso text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when pf.rol = 'admin' then true
                else coalesce((select pr.permitido from public.permisos_rol pr where pr.rol = pf.rol and pr.permiso = p_permiso), false) end
    from public.perfiles pf
    where pf.id = auth.uid() and pf.activo
  ), false)
$$;
revoke execute on function public.tiene_permiso(text) from public, anon;
grant execute on function public.tiene_permiso(text) to authenticated;

-- Lista de mis permisos, para que la interfaz muestre u oculte opciones.
create or replace function public.mis_permisos()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(p order by p), '{}') from unnest(public.permisos_validos()) p where public.tiene_permiso(p)
$$;
revoke execute on function public.mis_permisos() from public, anon;
grant execute on function public.mis_permisos() to authenticated;

-- «Funciones de gerencia» (aprobar propuestas, tarifas, metas, plantillas, reglas, pagos y liquidaciones)
-- era director o admin; ahora es el permiso «gerencia». Todas las reglas que ya usaban puede_aprobar() lo heredan.
create or replace function public.puede_aprobar()
returns boolean language sql stable security definer set search_path = public as $$
  select public.tiene_permiso('gerencia')
$$;

-- ¿Puedo ver esta oportunidad? Todas con «ver_todo»; si no, solo las que tengo a cargo.
create or replace function public.puede_ver_oportunidad(p_oportunidad uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.es_miembro() and (
    public.tiene_permiso('ver_todo')
    or exists (select 1 from public.oportunidades o where o.id = p_oportunidad and o.responsable_id = auth.uid())
  )
$$;
revoke execute on function public.puede_ver_oportunidad(uuid) from public, anon;
grant execute on function public.puede_ver_oportunidad(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Quién edita la tabla de permisos: solo el administrador
-- ---------------------------------------------------------------------------
alter table public.permisos_rol enable row level security;
drop policy if exists permisos_leer on public.permisos_rol;
create policy permisos_leer on public.permisos_rol for select to authenticated using ((select public.es_miembro()));
drop policy if exists permisos_editar on public.permisos_rol;
create policy permisos_editar on public.permisos_rol for update to authenticated
  using ((select public.mi_rol()) = 'admin') with check ((select public.mi_rol()) = 'admin');
revoke all on public.permisos_rol from anon;
revoke insert, delete, truncate on public.permisos_rol from authenticated;

-- ---------------------------------------------------------------------------
-- 4. Ver solo lo propio («ver_todo» apagado)
-- ---------------------------------------------------------------------------
drop policy if exists oportunidades_leer on public.oportunidades;
create policy oportunidades_leer on public.oportunidades for select to authenticated
  using ((select public.es_miembro()) and ((select public.tiene_permiso('ver_todo')) or responsable_id = (select auth.uid())));
drop policy if exists oportunidades_editar on public.oportunidades;
create policy oportunidades_editar on public.oportunidades for update to authenticated
  using ((select public.es_miembro()) and ((select public.tiene_permiso('ver_todo')) or responsable_id = (select auth.uid())))
  with check ((select public.es_miembro()));

drop policy if exists eventos_leer on public.eventos;
create policy eventos_leer on public.eventos for select to authenticated
  using (public.puede_ver_oportunidad(oportunidad_id));
drop policy if exists eventos_notas on public.eventos;
create policy eventos_notas on public.eventos for insert to authenticated
  with check (public.puede_ver_oportunidad(oportunidad_id) and tipo = 'nota' and autor_id = (select auth.uid()));

drop policy if exists propuestas_leer on public.propuestas;
create policy propuestas_leer on public.propuestas for select to authenticated
  using (public.puede_ver_oportunidad(oportunidad_id));
drop policy if exists versiones_leer on public.propuesta_versiones;
create policy versiones_leer on public.propuesta_versiones for select to authenticated
  using (exists (select 1 from public.propuestas p where p.id = propuesta_id));

drop policy if exists tareas_todo on public.tareas;
create policy tareas_todo on public.tareas for all to authenticated
  using ((select public.es_miembro()) and (
    (select public.tiene_permiso('ver_todo'))
    or responsable_id = (select auth.uid()) or creado_por = (select auth.uid())
    or (oportunidad_id is not null and public.puede_ver_oportunidad(oportunidad_id))))
  with check ((select public.es_miembro()));

drop policy if exists comite_todo on public.oportunidad_contactos;
create policy comite_todo on public.oportunidad_contactos for all to authenticated
  using (public.puede_ver_oportunidad(oportunidad_id)) with check (public.puede_ver_oportunidad(oportunidad_id));

drop policy if exists etapas_alcanzadas_leer on public.etapas_alcanzadas;
create policy etapas_alcanzadas_leer on public.etapas_alcanzadas for select to authenticated
  using (public.puede_ver_oportunidad(oportunidad_id));

drop policy if exists metas_leer on public.metas;
create policy metas_leer on public.metas for select to authenticated
  using ((select public.es_miembro()) and ((select public.tiene_permiso('ver_todo')) or perfil_id = (select auth.uid())));

-- ---------------------------------------------------------------------------
-- 5. Eliminar
-- ---------------------------------------------------------------------------
drop policy if exists entidades_eliminar on public.entidades;
create policy entidades_eliminar on public.entidades for delete to authenticated using ((select public.tiene_permiso('eliminar')));
drop policy if exists oportunidades_eliminar on public.oportunidades;
create policy oportunidades_eliminar on public.oportunidades for delete to authenticated using ((select public.tiene_permiso('eliminar')));

-- ---------------------------------------------------------------------------
-- 6. Comisiones: solo con el permiso «comisiones»
-- ---------------------------------------------------------------------------
drop policy if exists liquidaciones_leer on public.liquidaciones;
create policy liquidaciones_leer on public.liquidaciones for select to authenticated
  using ((select public.tiene_permiso('comisiones')));
drop policy if exists comisiones_leer on public.comisiones;
create policy comisiones_leer on public.comisiones for select to authenticated
  using ((select public.tiene_permiso('comisiones'))
         and ((select public.tiene_permiso('ver_todo')) or perfil_id = (select auth.uid())));

-- La función de cálculo original pasa al esquema «privado» (fuera de la API) y queda detrás de un guardián.
create schema if not exists privado;
revoke all on schema privado from public, anon;
grant usage on schema privado to authenticated;
do $$ begin
  if to_regprocedure('privado.calcular_comisiones_base(date)') is null then
    alter function public.calcular_comisiones(date) rename to calcular_comisiones_base;
    alter function public.calcular_comisiones_base(date) set schema privado;
  end if;
end $$;
revoke execute on function privado.calcular_comisiones_base(date) from public, anon, authenticated;

create or replace function public.calcular_comisiones(p_mes date)
returns table (
  estado text, oportunidad_id uuid, perfil_id uuid, entidad text, titulo text, tipo text,
  ganada_en date, pago_recibido date, valor_mensual numeric, valor_implementacion numeric,
  comision_implementacion numeric, comision_suscripcion numeric, bono numeric, total numeric, detalle text
) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.tiene_permiso('comisiones') then
    raise exception 'Su rol no tiene acceso a Comisiones.' using errcode = '42501';
  end if;
  return query select * from privado.calcular_comisiones_base(p_mes) c
    where public.tiene_permiso('ver_todo') or c.perfil_id = auth.uid();
end $$;
revoke execute on function public.calcular_comisiones(date) from public, anon;
grant execute on function public.calcular_comisiones(date) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Informes: solo con el permiso «informes»
-- ---------------------------------------------------------------------------
-- La versión original se mueve al esquema «privado», que Supabase no publica en la API: nadie la
-- llama directo. Es «security invoker», así que sigue respetando las reglas de cada tabla.
create schema if not exists privado;
revoke all on schema privado from public, anon;
grant usage on schema privado to authenticated;
do $$ begin
  if to_regprocedure('privado.informe_ventas_base(date, date, uuid)') is null then
    alter function public.informe_ventas(date, date, uuid) rename to informe_ventas_base;
    alter function public.informe_ventas_base(date, date, uuid) set schema privado;
  end if;
end $$;
revoke execute on function privado.informe_ventas_base(date, date, uuid) from public, anon;
grant execute on function privado.informe_ventas_base(date, date, uuid) to authenticated;

create or replace function public.informe_ventas(p_desde date, p_hasta date, p_responsable uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
begin
  if not public.tiene_permiso('informes') then
    raise exception 'Su rol no tiene acceso a Informes.' using errcode = '42501';
  end if;
  return privado.informe_ventas_base(p_desde, p_hasta, p_responsable);
end $$;
revoke execute on function public.informe_ventas(date, date, uuid) from public, anon;
grant execute on function public.informe_ventas(date, date, uuid) to authenticated;
