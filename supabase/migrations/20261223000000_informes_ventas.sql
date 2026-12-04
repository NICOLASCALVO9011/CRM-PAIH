-- Informes de ventas para un periodo: embudo de conversión, tiempo en cada etapa, ciclo de venta,
-- resultado (ganadas y perdidas), motivos de pérdida y actividades por comercial.
-- Usa la tabla etapas_alcanzadas de 20261221000000_probabilidad_real.sql.
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de las migraciones anteriores.

create or replace function public.informe_ventas(p_desde date, p_hasta date, p_responsable uuid default null)
returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare
  v_desde timestamptz;
  v_hasta timestamptz;
  v_res jsonb;
begin
  if not public.es_miembro() then
    raise exception 'No autorizado.' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'Elija un periodo válido.' using errcode = '22023';
  end if;
  if p_hasta - p_desde > 1100 then
    raise exception 'El periodo puede ser de máximo 3 años.' using errcode = '22023';
  end if;
  v_desde := (p_desde::timestamp at time zone 'America/Bogota');
  v_hasta := ((p_hasta + 1)::timestamp at time zone 'America/Bogota');

  with ops as (
    select o.* from public.oportunidades o
    where p_responsable is null or o.responsable_id = p_responsable
  ),
  -- Etapas abiertas alcanzadas dentro del periodo (una ganada cuenta como que pasó por todas).
  alc as (
    select a.oportunidad_id, a.etapa, public.orden_etapa(a.etapa) as orden, a.primera_vez
    from public.etapas_alcanzadas a join ops o on o.id = a.oportunidad_id
  ),
  max_orden as (
    select o.id, o.etapa,
           case when o.etapa = 'ganada' then 6
                else coalesce((select max(orden) from alc where alc.oportunidad_id = o.id and orden <= 5), 1) end as orden
    from ops o
  ),
  embudo as (
    select x.etapa, x.orden,
           count(distinct a.oportunidad_id) filter (where a.primera_vez >= v_desde and a.primera_vez < v_hasta) as llegaron,
           count(distinct a.oportunidad_id) filter (where a.primera_vez >= v_desde and a.primera_vez < v_hasta
                                                     and (select m.orden from max_orden m where m.id = a.oportunidad_id) > x.orden) as avanzaron
    from (values ('prospecto', 1), ('contacto', 2), ('demo', 3), ('propuesta', 4), ('negociacion', 5)) as x(etapa, orden)
    left join alc a on a.etapa = x.etapa
    group by x.etapa, x.orden
  ),
  -- Días entre llegar a una etapa y llegar a la siguiente que alcanzó (solo pasos terminados en el periodo).
  pasos as (
    select a.etapa, a.orden,
           extract(epoch from (n.siguiente - a.primera_vez)) / 86400.0 as dias
    from alc a
    cross join lateral (
      select min(b.primera_vez) as siguiente from alc b
      where b.oportunidad_id = a.oportunidad_id and b.orden > a.orden
    ) n
    where a.orden <= 5 and n.siguiente is not null and n.siguiente >= v_desde and n.siguiente < v_hasta
  ),
  cerradas as (
    select o.* from ops o
    where o.etapa in ('ganada', 'perdida') and o.etapa_desde >= v_desde and o.etapa_desde < v_hasta
  ),
  acts as (
    select e.autor_id, e.canal, e.resultado from public.eventos e
    join ops o on o.id = e.oportunidad_id
    where e.tipo = 'actividad' and e.creado_en >= v_desde and e.creado_en < v_hasta
      and (p_responsable is null or e.autor_id = p_responsable)
  )
  select jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta,
    'embudo', (select coalesce(jsonb_agg(jsonb_build_object('etapa', etapa, 'llegaron', llegaron, 'avanzaron', avanzaron) order by orden), '[]') from embudo),
    'tiempo_etapa', (select coalesce(jsonb_agg(jsonb_build_object('etapa', x.etapa, 'pasos', t.n, 'dias_promedio', t.prom, 'dias_mediana', t.med) order by x.orden), '[]')
                     from (values ('prospecto', 1), ('contacto', 2), ('demo', 3), ('propuesta', 4), ('negociacion', 5)) as x(etapa, orden)
                     left join lateral (select count(*) as n, round(avg(dias)::numeric, 1) as prom,
                                               round((percentile_cont(0.5) within group (order by dias))::numeric, 1) as med
                                        from pasos p where p.etapa = x.etapa) t on true),
    'resultado', (select jsonb_build_object(
        'ganadas', count(*) filter (where etapa = 'ganada'),
        'perdidas', count(*) filter (where etapa = 'perdida'),
        'valor_ganado', coalesce(sum(valor_mensual) filter (where etapa = 'ganada'), 0),
        'valor_perdido', coalesce(sum(valor_mensual) filter (where etapa = 'perdida'), 0),
        'tasa_cierre', case when count(*) > 0 then round(100.0 * count(*) filter (where etapa = 'ganada') / count(*)) end,
        'ciclo_dias', round(avg(extract(epoch from (etapa_desde - creado_en)) / 86400.0) filter (where etapa = 'ganada')::numeric),
        'ticket_promedio', round(avg(valor_mensual) filter (where etapa = 'ganada'))) from cerradas),
    'motivos', (select coalesce(jsonb_agg(jsonb_build_object('motivo', motivo, 'n', n, 'valor', valor) order by n desc), '[]')
                from (select motivo_perdida as motivo, count(*) as n, sum(valor_mensual) as valor from cerradas where etapa = 'perdida' group by 1) m),
    'competidores', (select coalesce(jsonb_agg(jsonb_build_object('competidor', competidor, 'n', n) order by n desc), '[]')
                from (select competidor, count(*) as n from cerradas where etapa = 'perdida' and coalesce(competidor, '') <> '' group by 1) c),
    'actividades', (select coalesce(jsonb_agg(jsonb_build_object('perfil_id', autor_id, 'total', total, 'por_canal', por_canal,
                                                                 'respuestas', respuestas) order by total desc), '[]')
                from (select autor_id, sum(n) as total,
                             jsonb_object_agg(coalesce(canal, 'otro'), n) as por_canal,
                             sum(n) - sum(sin) as respuestas
                      from (select autor_id, canal, count(*) as n, count(*) filter (where resultado = 'sin_respuesta') as sin
                            from acts group by 1, 2) g
                      group by autor_id) a),
    'ganadas_por_comercial', (select coalesce(jsonb_agg(jsonb_build_object('perfil_id', responsable_id, 'ganadas', g, 'perdidas', p, 'valor', v) order by v desc), '[]')
                from (select responsable_id, count(*) filter (where etapa = 'ganada') as g, count(*) filter (where etapa = 'perdida') as p,
                             coalesce(sum(valor_mensual) filter (where etapa = 'ganada'), 0) as v
                      from cerradas group by 1) r)
  ) into v_res;
  return v_res;
end $$;

revoke execute on function public.informe_ventas(date, date, uuid) from public, anon;
grant execute on function public.informe_ventas(date, date, uuid) to authenticated;
