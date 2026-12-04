-- Vista «Mi día» en Inicio: en una sola consulta, lo que un comercial debe atender hoy.
--  · Tareas vencidas, de hoy y del resto de la semana.
--  · Visitas agendadas para hoy (con municipio y gerente).
--  · Propuestas enviadas que vencen en los próximos 7 días.
--  · Oportunidades que deberían cerrarse este mes y su categoría del pronóstico.
--  · Meta del mes contra lo ganado y lo comprometido.
--  · Actividades registradas esta semana y oportunidades en rojo o sin próximo paso.
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de 20261224000000_postventa.sql.

create or replace function public.mi_dia(p_perfil uuid default null)
returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare
  v_perfil uuid := coalesce(p_perfil, auth.uid());
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_mes date := date_trunc('month', (now() at time zone 'America/Bogota'))::date;
  v_lunes date := date_trunc('week', (now() at time zone 'America/Bogota'))::date;
  v_res jsonb;
begin
  if not public.es_miembro() then
    raise exception 'Solo los miembros del equipo pueden ver esta información';
  end if;
  if v_perfil is null then
    raise exception 'Falta el comercial';
  end if;

  select jsonb_build_object(
    'fecha', v_hoy,
    'tareas', (
      select jsonb_build_object(
        'vencidas', count(*) filter (where t.vence < v_hoy),
        'hoy', count(*) filter (where t.vence = v_hoy),
        'semana', count(*) filter (where t.vence > v_hoy and t.vence <= v_hoy + 7))
      from public.tareas t
      where not t.hecha and t.responsable_id = v_perfil),
    'visitas_hoy', coalesce((
      select jsonb_agg(jsonb_build_object(
               'tarea_id', t.id, 'titulo', t.titulo, 'entidad_id', e.id, 'entidad', e.nombre,
               'ciudad', e.ciudad, 'departamento', e.departamento, 'oportunidad_id', t.oportunidad_id,
               'gerente', g.nombre, 'telefono', g.telefono)
             order by e.ciudad, e.nombre)
      from public.tareas t
      join public.entidades e on e.id = t.entidad_id
      left join lateral (
        select c.nombre, c.telefono from public.contactos c
        where c.entidad_id = e.id order by c.es_gerente desc, c.nombre limit 1
      ) g on true
      where not t.hecha and t.tipo = 'visita' and t.vence <= v_hoy and t.responsable_id = v_perfil), '[]'::jsonb),
    'propuestas_por_vencer', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'numero', p.numero, 'oportunidad_id', o.id, 'entidad', e.nombre,
               'vigente_hasta', p.vigente_hasta, 'dias', p.vigente_hasta - v_hoy, 'valor_mensual', p.valor_mensual)
             order by p.vigente_hasta)
      from public.propuestas p
      join public.oportunidades o on o.id = p.oportunidad_id
      join public.entidades e on e.id = o.entidad_id
      where p.estado_cliente = 'enviada' and p.estado = 'aprobada'
        and p.vigente_hasta between v_hoy and v_hoy + 7
        and o.etapa not in ('ganada', 'perdida') and o.responsable_id = v_perfil), '[]'::jsonb),
    'cierres_mes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id, 'titulo', o.titulo, 'entidad', e.nombre, 'etapa', o.etapa,
               'cierre_estimado', o.cierre_estimado, 'valor_mensual', o.valor_mensual,
               'categoria', public.categoria_efectiva(o.etapa, o.categoria_pronostico),
               'atrasada', o.cierre_estimado < v_mes)
             order by o.cierre_estimado, o.valor_mensual desc)
      from public.oportunidades o
      join public.entidades e on e.id = o.entidad_id
      where o.etapa not in ('ganada', 'perdida') and o.responsable_id = v_perfil
        and o.cierre_estimado < (v_mes + interval '1 month')::date
        and public.categoria_efectiva(o.etapa, o.categoria_pronostico) <> 'omitir'), '[]'::jsonb),
    'meta', coalesce((
      select jsonb_build_object(
               'meta_valor', f.meta_valor, 'ganado', f.ganado, 'comprometido', f.comprometido,
               'mejor_caso', f.mejor_caso, 'meta_ganadas', f.meta_ganadas, 'ganadas', f.ganadas)
      from public.pronostico_mensual f
      where f.responsable_id = v_perfil and f.mes = v_mes),
      jsonb_build_object('meta_valor', 0, 'ganado', 0, 'comprometido', 0, 'mejor_caso', 0, 'meta_ganadas', 0, 'ganadas', 0)),
    'actividades_semana', (
      select count(*) from public.eventos ev
      where ev.tipo = 'actividad' and ev.autor_id = v_perfil
        and (ev.creado_en at time zone 'America/Bogota')::date >= v_lunes),
    'en_rojo', (
      select count(*) from public.salud_oportunidades s
      where s.responsable_id = v_perfil and s.nivel = 'rojo'),
    'sin_paso', (
      select count(*) from public.oportunidades_sin_proximo_paso x
      where x.responsable_id = v_perfil)
  ) into v_res;

  return v_res;
end $$;

revoke execute on function public.mi_dia(uuid) from public, anon;
grant execute on function public.mi_dia(uuid) to authenticated;
