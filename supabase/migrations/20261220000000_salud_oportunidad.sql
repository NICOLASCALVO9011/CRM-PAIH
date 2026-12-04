-- Semáforo de salud de cada oportunidad abierta (verde, amarillo o rojo) con sus razones.
-- Parte de 100 puntos y resta por cada señal de riesgo:
--   sin próximo paso (-30) o próximo paso vencido (-15);
--   días en la etapa: más del máximo (-10) o el doble (-25) (Configuración › Reglas comerciales);
--   sin actividad registrada en 30 días o nunca (-20), en 15 días (-10);
--   desde Demo en adelante, un solo contacto en el comité de compra (-15);
--   quien decide o firma está en contra (-15);
--   en Propuesta o Negociación: sin propuesta enviada (-10) o propuesta vencida (-20);
--   cierre estimado ya pasado (-10).
-- Verde 70 o más, amarillo de 40 a 69, rojo menos de 40.
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de las migraciones anteriores.

create or replace view public.salud_oportunidades
with (security_invoker = true) as
with base as (
  select o.id, o.entidad_id, o.titulo, o.etapa, o.valor_mensual, o.responsable_id, o.cierre_estimado,
         public.orden_etapa(o.etapa) as orden,
         greatest(0, ((now() at time zone 'America/Bogota')::date - (o.etapa_desde at time zone 'America/Bogota')::date)) as dias_etapa,
         coalesce((c.limites_etapa ->> o.etapa)::int, 15) as limite,
         (now() at time zone 'America/Bogota')::date as hoy,
         (select min(t.vence) from public.tareas t where t.oportunidad_id = o.id and not t.hecha) as proximo_vence,
         (select max(e.creado_en) from public.eventos e where e.oportunidad_id = o.id and e.tipo = 'actividad') as ultima_actividad,
         (select count(*) from public.oportunidad_contactos oc where oc.oportunidad_id = o.id) as comite,
         exists (select 1 from public.oportunidad_contactos oc where oc.oportunidad_id = o.id
                 and oc.papel in ('decide', 'firma') and oc.postura = 'en_contra') as decisor_en_contra,
         (select p.vigente_hasta from public.propuestas p
           where p.oportunidad_id = o.id and p.estado_cliente = 'enviada'
           order by p.enviada_cliente_en desc nulls last limit 1) as propuesta_vence,
         exists (select 1 from public.propuestas p where p.oportunidad_id = o.id and p.estado_cliente in ('enviada', 'aceptada')) as propuesta_enviada
  from public.oportunidades o
  cross join (select limites_etapa from public.configuracion where id = 1) c
  where o.etapa not in ('ganada', 'perdida')
),
senales as (
  select b.*,
    array_remove(array[
      case when b.proximo_vence is null then 'Sin próximo paso|30'
           when b.proximo_vence < b.hoy then 'Próximo paso vencido|15' end,
      case when b.dias_etapa >= b.limite * 2 then b.dias_etapa || ' días en la etapa (máximo ' || b.limite || ')|25'
           when b.dias_etapa >= b.limite then b.dias_etapa || ' días en la etapa (máximo ' || b.limite || ')|10' end,
      case when b.ultima_actividad is null then 'Ninguna actividad registrada|20'
           when b.ultima_actividad < now() - interval '30 days' then 'Sin actividad hace ' || (b.hoy - (b.ultima_actividad at time zone 'America/Bogota')::date) || ' días|20'
           when b.ultima_actividad < now() - interval '15 days' then 'Sin actividad hace ' || (b.hoy - (b.ultima_actividad at time zone 'America/Bogota')::date) || ' días|10' end,
      case when b.orden >= 3 and b.comite <= 1 then 'Un solo contacto en el comité de compra|15' end,
      case when b.decisor_en_contra then 'Quien decide o firma está en contra|15' end,
      case when b.orden in (4, 5) and not b.propuesta_enviada then 'Sin propuesta enviada al cliente|10'
           when b.orden in (4, 5) and b.propuesta_vence < b.hoy then 'La propuesta enviada ya venció|20' end,
      case when b.cierre_estimado < b.hoy then 'Cierre estimado ya pasó|10' end
    ], null) as s
  from base b
)
select s.id as oportunidad_id, s.entidad_id, s.titulo, s.etapa, s.valor_mensual, s.responsable_id,
       greatest(0, 100 - coalesce((select sum(split_part(x, '|', 2)::int) from unnest(s.s) x), 0))::integer as puntaje,
       case
         when 100 - coalesce((select sum(split_part(x, '|', 2)::int) from unnest(s.s) x), 0) >= 70 then 'verde'
         when 100 - coalesce((select sum(split_part(x, '|', 2)::int) from unnest(s.s) x), 0) >= 40 then 'amarillo'
         else 'rojo' end as nivel,
       coalesce((select array_agg(split_part(x, '|', 1) order by split_part(x, '|', 2)::int desc) from unnest(s.s) x), '{}') as razones,
       s.dias_etapa, s.ultima_actividad, s.comite::integer as comite
from senales s;

grant select on public.salud_oportunidades to authenticated;
revoke all on public.salud_oportunidades from anon;
