-- Embudo con días en la etapa y color por enfriamiento.
-- Ejecutar después de 20261210000000_avisos_diarios.sql.
--
-- Cada etapa tiene un máximo de días recomendado. En el embudo, una oportunidad se ve:
--   «Enfriándose» (amarilla) si pasa ese máximo o su próximo paso está vencido;
--   «Fría» (roja) si dobla el máximo o no tiene próximo paso.
-- El director o el administrador cambia los días en Configuración › Reglas comerciales.

create or replace function public.limites_etapa_validos(p jsonb)
returns boolean language sql immutable as $$
  select jsonb_typeof(p) = 'object'
    and not exists (
      select 1 from jsonb_each(p) e
      where e.key not in ('prospecto', 'contacto', 'demo', 'propuesta', 'negociacion')
         or jsonb_typeof(e.value) <> 'number'
         or (e.value)::numeric not between 1 and 365
         or (e.value)::numeric <> trunc((e.value)::numeric)
    )
$$;

alter table public.configuracion
  add column if not exists limites_etapa jsonb not null
    default '{"prospecto": 20, "contacto": 14, "demo": 10, "propuesta": 10, "negociacion": 15}'::jsonb;
alter table public.configuracion drop constraint if exists configuracion_limites_etapa;
alter table public.configuracion add constraint configuracion_limites_etapa
  check (public.limites_etapa_validos(limites_etapa));
