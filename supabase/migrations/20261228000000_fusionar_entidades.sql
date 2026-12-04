-- Entidades duplicadas (mejora «Importar desde Excel y exportar»):
--  · fusionar_entidades(conservar, eliminar): pasa a la que se conserva los contactos, oportunidades,
--    tareas y solicitudes de la otra, completa los datos que le falten (sin reemplazar los que ya tiene)
--    y borra la duplicada. Solo el director o el administrador.
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de 20261227000000_formulario_contacto.sql.

create or replace function public.fusionar_entidades(p_conservar uuid, p_eliminar uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a public.entidades;   -- se conserva
  b public.entidades;   -- se elimina
  v_contactos integer;
  v_ops integer;
  v_tareas integer;
begin
  if not public.puede_aprobar() then
    raise exception 'Solo el director o el administrador puede fusionar entidades' using errcode = '42501';
  end if;
  if p_conservar is null or p_eliminar is null or p_conservar = p_eliminar then
    raise exception 'Elija dos entidades distintas' using errcode = '22023';
  end if;
  select * into a from public.entidades where id = p_conservar for update;
  select * into b from public.entidades where id = p_eliminar for update;
  if a.id is null or b.id is null then
    raise exception 'No encontré una de las dos entidades' using errcode = '22023';
  end if;
  if a.nit <> '' and b.nit <> '' and split_part(a.nit, '-', 1) <> split_part(b.nit, '-', 1) then
    raise exception 'Tienen NIT distintos (% y %): no parecen la misma entidad', a.nit, b.nit using errcode = '22023';
  end if;

  -- Contactos: si las dos tienen gerente, se queda el de la que se conserva y el otro pasa como decisor.
  if exists (select 1 from public.contactos where entidad_id = a.id and es_gerente) then
    update public.contactos set es_gerente = false, rol_compra = case when rol_compra = 'gerente' then 'decisor' else rol_compra end
     where entidad_id = b.id and es_gerente;
  end if;
  -- Contactos repetidos (mismo correo o mismo nombre): se borra el de la duplicada.
  delete from public.contactos cb
   where cb.entidad_id = b.id
     and exists (select 1 from public.contactos ca where ca.entidad_id = a.id
                 and ((ca.correo <> '' and lower(ca.correo) = lower(cb.correo)) or lower(trim(ca.nombre)) = lower(trim(cb.nombre))));
  update public.contactos set entidad_id = a.id where entidad_id = b.id;
  get diagnostics v_contactos = row_count;
  update public.oportunidades set entidad_id = a.id where entidad_id = b.id;
  get diagnostics v_ops = row_count;
  update public.tareas set entidad_id = a.id where entidad_id = b.id;
  get diagnostics v_tareas = row_count;
  update public.solicitudes_contacto set entidad_id = a.id where entidad_id = b.id;

  -- Completar lo que le falte a la que se conserva. El NIT de la duplicada se libera antes.
  update public.entidades set nit = '' where id = b.id;
  update public.entidades set
    nit = case when a.nit = '' then b.nit else a.nit end,
    municipio_codigo = coalesce(a.municipio_codigo, b.municipio_codigo),
    ciudad = case when a.municipio_codigo is null and b.municipio_codigo is not null then b.ciudad
                  when a.ciudad = '' then b.ciudad else a.ciudad end,
    departamento = case when a.municipio_codigo is null and b.municipio_codigo is not null then b.departamento
                        when a.departamento = '' then b.departamento else a.departamento end,
    camas = coalesce(a.camas, b.camas),
    sedes = greatest(a.sedes, b.sedes),
    origen = case when a.origen = '' then b.origen else a.origen end,
    responsable_id = coalesce(a.responsable_id, b.responsable_id),
    estado = case when 'cliente' in (a.estado, b.estado) then 'cliente'
                  when 'negociacion' in (a.estado, b.estado) then 'negociacion'
                  else a.estado end,
    sistema_informacion = case when a.sistema_informacion = '' then b.sistema_informacion else a.sistema_informacion end,
    sistema_version = case when a.sistema_version = '' then b.sistema_version else a.sistema_version end,
    informes_actuales = case when a.informes_actuales = '' then b.informes_actuales else a.informes_actuales end,
    informes_vencen = coalesce(a.informes_vencen, b.informes_vencen),
    mes_presupuesto = coalesce(a.mes_presupuesto, b.mes_presupuesto),
    ultimo_contacto = greatest(a.ultimo_contacto, b.ultimo_contacto),
    notas = left(trim(both E'\n' from concat_ws(E'\n\n', nullif(a.notas, ''), nullif(b.notas, ''),
              'Se fusionó con «' || b.nombre || '» el ' || to_char(now() at time zone 'America/Bogota', 'DD/MM/YYYY') || '.')), 4000)
  where id = a.id;

  delete from public.entidades where id = b.id;

  return jsonb_build_object('contactos', v_contactos, 'oportunidades', v_ops, 'tareas', v_tareas);
end $$;

revoke execute on function public.fusionar_entidades(uuid, uuid) from public, anon;
grant execute on function public.fusionar_entidades(uuid, uuid) to authenticated;
