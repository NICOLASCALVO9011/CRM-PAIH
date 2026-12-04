-- Plan de visitas por municipio (idea 11 del documento de mejoras).
-- 1. Vista visitas_candidatas: cada entidad con su municipio, gerente, oportunidad abierta,
--    último contacto, última visita y próxima visita agendada.
-- 2. RPC planear_visitas: agenda en un solo paso las visitas de una gira (una tarea «visita» por entidad).
-- Correr después de 20261214000000_avisos_diagnostico.sql.

create or replace view public.visitas_candidatas
with (security_invoker = true) as
select
  e.id,
  e.nombre,
  e.ciudad,
  e.departamento,
  e.municipio_codigo,
  e.tipo,
  e.complejidad,
  e.camas,
  e.sedes,
  e.estado,
  e.responsable_id,
  g.nombre as gerente,
  g.cargo as gerente_cargo,
  g.telefono as gerente_telefono,
  op.id as oportunidad_id,
  op.titulo as oportunidad,
  op.etapa,
  op.valor_mensual,
  act.ultimo_contacto,
  act.ultima_visita,
  vis.proxima_visita
from public.entidades e
left join lateral (
  select c.nombre, c.cargo, c.telefono from public.contactos c
  where c.entidad_id = e.id order by c.es_gerente desc, c.nombre limit 1
) g on true
left join lateral (
  select o.id, o.titulo, o.etapa, o.valor_mensual from public.oportunidades o
  where o.entidad_id = e.id and o.etapa not in ('ganada', 'perdida')
  order by o.actualizado_en desc limit 1
) op on true
left join lateral (
  select max(ev.creado_en) as ultimo_contacto,
         max(ev.creado_en) filter (where ev.canal = 'visita') as ultima_visita
  from public.eventos ev join public.oportunidades o on o.id = ev.oportunidad_id
  where o.entidad_id = e.id and ev.tipo = 'actividad'
) act on true
left join lateral (
  select min(t.vence) as proxima_visita from public.tareas t
  where t.entidad_id = e.id and t.tipo = 'visita' and not t.hecha
) vis on true;

grant select on public.visitas_candidatas to authenticated;

-- Agenda una visita por entidad para la fecha de la gira. Si la entidad tiene una oportunidad abierta,
-- la visita queda en ella (al cumplirla se registra el resultado y el próximo paso).
-- No duplica: si ya hay una visita pendiente ese día para la entidad, la salta.
create or replace function public.planear_visitas(
  p_entidades uuid[], p_fecha date, p_responsable uuid default null
) returns integer
language plpgsql security invoker set search_path = public as $$
declare
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_resp uuid := coalesce(p_responsable, auth.uid());
  v_n integer := 0;
  v_e record;
begin
  if not public.es_miembro() then
    raise exception 'No autorizado' using errcode = 'insufficient_privilege';
  end if;
  if p_fecha is null or p_fecha < v_hoy then
    raise exception 'La fecha de la gira debe ser de hoy en adelante.';
  end if;
  if p_fecha > v_hoy + 365 then
    raise exception 'La fecha de la gira debe estar dentro del próximo año.';
  end if;
  if coalesce(cardinality(p_entidades), 0) = 0 then
    raise exception 'Elija al menos una entidad.';
  end if;
  if cardinality(p_entidades) > 40 then
    raise exception 'Una gira puede tener máximo 40 visitas.';
  end if;
  if not exists (select 1 from public.perfiles where id = v_resp and activo) then
    raise exception 'El responsable no es un usuario activo.';
  end if;

  for v_e in
    select e.id, e.nombre,
      (select o.id from public.oportunidades o where o.entidad_id = e.id and o.etapa not in ('ganada', 'perdida')
        order by o.actualizado_en desc limit 1) as op,
      (select c.nombre from public.contactos c where c.entidad_id = e.id order by c.es_gerente desc, c.nombre limit 1) as gerente
    from public.entidades e
    where e.id = any (p_entidades)
  loop
    continue when exists (
      select 1 from public.tareas t
      where t.entidad_id = v_e.id and t.tipo = 'visita' and not t.hecha and t.vence = p_fecha
    );
    insert into public.tareas (entidad_id, oportunidad_id, titulo, tipo, vence, responsable_id)
    values (v_e.id, v_e.op,
      left('Visitar ' || coalesce('a ' || v_e.gerente || ' en ', '') || v_e.nombre, 300),
      'visita', p_fecha, v_resp);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke execute on function public.planear_visitas(uuid[], date, uuid) from public, anon;
grant execute on function public.planear_visitas(uuid[], date, uuid) to authenticated;
