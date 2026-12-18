-- Cada persona ve solo las entidades a su cargo (Seguridad › Acceso › Entidades, o la casilla «Ver todas las entidades»
-- de Seguridad › Roles y permisos).
--
-- 1. Permiso nuevo «ver_entidades»: ver todas las entidades. Por defecto lo tienen el vendedor y el gerente comercial
--    (así nada cambia al aplicar esta actualización). Si el administrador se lo quita a un rol, esas personas solo
--    ven, editan y consultan las entidades a su cargo, con sus contactos.
-- 2. «A su cargo» = es el responsable de la entidad, o es el responsable de alguna oportunidad de esa entidad, o la
--    creó y aún no tiene responsable.
-- 3. La regla la cumple la base (RLS de entidades y contactos). El cambio del permiso queda en la Auditoría y la
--    Bitácora, como cualquier permiso.
-- 4. entidades_sin_responsable(): cuántas entidades no tienen responsable, para avisar antes de activar la regla.
--
-- Portabilidad: PostgreSQL estándar.

do $$
declare
  v text[] := public.permisos_validos();
begin
  if not ('ver_entidades' = any (v)) then
    v := v || array['ver_entidades'];
    execute format(
      'create or replace function public.permisos_validos() returns text[] language sql immutable as %L',
      'select ' || quote_literal(v::text) || '::text[]');
  end if;
end $$;
revoke execute on function public.permisos_validos() from public, anon;
grant execute on function public.permisos_validos() to authenticated;

insert into public.permisos_rol (rol, permiso, permitido)
values ('director', 'ver_entidades', true), ('comercial', 'ver_entidades', true)
on conflict (rol, permiso) do nothing;

-- ¿Puedo ver esta entidad?
create or replace function public.puede_ver_entidad(p_entidad uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.es_miembro() and (
    public.tiene_permiso('ver_entidades')
    or exists (select 1 from public.entidades e where e.id = p_entidad
               and (e.responsable_id = auth.uid() or (e.responsable_id is null and e.creado_por = auth.uid())))
    or exists (select 1 from public.oportunidades o where o.entidad_id = p_entidad and o.responsable_id = auth.uid())
  )
$$;

-- Las condiciones sobre la misma fila van escritas en la regla (así la entidad recién creada se ve al guardarla).
drop policy if exists entidades_leer on public.entidades;
create policy entidades_leer on public.entidades for select to authenticated
  using ((select public.es_miembro()) and (
    (select public.tiene_permiso('ver_entidades'))
    or responsable_id = (select auth.uid())
    or (responsable_id is null and creado_por = (select auth.uid()))
    or public.puede_ver_entidad(id)));
drop policy if exists entidades_editar on public.entidades;
create policy entidades_editar on public.entidades for update to authenticated
  using ((select public.es_miembro()) and (
    (select public.tiene_permiso('ver_entidades'))
    or responsable_id = (select auth.uid())
    or (responsable_id is null and creado_por = (select auth.uid()))
    or public.puede_ver_entidad(id)))
  with check ((select public.es_miembro()));

drop policy if exists contactos_todo on public.contactos;
create policy contactos_todo on public.contactos for all to authenticated
  using ((select public.es_miembro()) and ((select public.tiene_permiso('ver_entidades')) or public.puede_ver_entidad(entidad_id)))
  with check ((select public.es_miembro()) and ((select public.tiene_permiso('ver_entidades')) or public.puede_ver_entidad(entidad_id)));

-- Cuántas entidades no tienen responsable (solo el administrador).
create or replace function public.entidades_sin_responsable()
returns integer language plpgsql stable security definer set search_path = public as $$
begin
  if public.mi_rol() is distinct from 'admin' then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  return (select count(*) from public.entidades where responsable_id is null);
end $$;

revoke execute on function public.puede_ver_entidad(uuid) from public, anon;
revoke execute on function public.entidades_sin_responsable() from public, anon;
grant execute on function public.puede_ver_entidad(uuid), public.entidades_sin_responsable() to authenticated;
