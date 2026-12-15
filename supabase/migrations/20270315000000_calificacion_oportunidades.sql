-- Calificación de oportunidades: ¿qué tan cerca está el cierre? (metodología MEDDPICC simplificada para salud).
-- Ejecutar después de 20270310000000_resumenes_automaticos.sql (o de la última migración que tenga su base).
--
--  1. calificacion_criterios: los criterios con su peso, la pregunta, la guía y un ejemplo en lenguaje de
--     clínicas y hospitales. Por defecto 6 criterios que suman 100. Los edita quien tiene «Funciones de gerencia».
--  2. oportunidad_calificacion: lo que el vendedor marcó en cada oportunidad (Sí / A medias / No) con la evidencia.
--     «Sí» exige evidencia (quién lo dijo, qué documento). Lo ve y edita quien puede ver la oportunidad.
--  3. configuracion.calificacion: umbrales (cerca / en duda / lejos), peso de las señales automáticas, brecha que
--     marca «optimista» y la regla opcional de puntaje mínimo para avanzar de etapa (apagada por defecto).
--  4. puntaje_criterios(): 0 a 100 según los criterios (Sí = peso completo, A medias = la mitad).
--  5. Vista calificacion_oportunidades: puntaje final = criterios + señales automáticas (semáforo de salud y
--     propuesta abierta en línea), nivel, probabilidad declarada frente al puntaje y lo que falta.
--  6. Disparador exigir_calificacion: si la regla está encendida, no deja avanzar sin el puntaje mínimo.
--  Todo queda en Seguridad › Auditoría (disparador auditar). La lógica es SQL estándar y está en funciones
--  pequeñas para poder llevarla a otro motor de base de datos.

-- ---------------------------------------------------------------------------
-- 1. Criterios
-- ---------------------------------------------------------------------------
create table if not exists public.calificacion_criterios (
  id text primary key default ('c' || substr(md5(gen_random_uuid()::text), 1, 10)) check (id ~ '^[a-z0-9_]{2,30}$'),
  nombre text not null check (length(trim(nombre)) between 2 and 80),
  pregunta text not null default '' check (length(pregunta) <= 300),
  guia text not null default '' check (length(guia) <= 2000),
  ejemplo text not null default '' check (length(ejemplo) <= 1000),
  peso integer not null check (peso between 0 and 100),
  orden integer not null default 0 check (orden between 0 and 1000),
  activo boolean not null default true,
  actualizado_en timestamptz not null default now()
);

alter table public.calificacion_criterios enable row level security;
drop policy if exists criterios_leer on public.calificacion_criterios;
create policy criterios_leer on public.calificacion_criterios for select to authenticated using ((select public.es_miembro()));
drop policy if exists criterios_crear on public.calificacion_criterios;
create policy criterios_crear on public.calificacion_criterios for insert to authenticated with check ((select public.puede_aprobar()));
drop policy if exists criterios_editar on public.calificacion_criterios;
create policy criterios_editar on public.calificacion_criterios for update to authenticated
  using ((select public.puede_aprobar())) with check ((select public.puede_aprobar()));
-- No se borran (se desactivan) para no perder lo que ya marcaron los vendedores.
revoke all on public.calificacion_criterios from anon;
revoke delete, truncate on public.calificacion_criterios from authenticated;
grant select, insert, update on public.calificacion_criterios to authenticated;

insert into public.calificacion_criterios (id, nombre, pregunta, guia, ejemplo, peso, orden) values
('dolor', 'Dolor reconocido',
 '¿La entidad reconoce un problema concreto que PAIH resuelve y le cuesta plata o le trae problemas?',
 'Márquelo «Sí» solo si alguien de la entidad lo dijo con sus palabras y con una cifra o una consecuencia. «A medias» si lo intuye usted pero ellos no lo han dicho.',
 'Glosas que superan el 8 % de lo facturado; cartera con EPS a más de 180 días; la Supersalud pidió indicadores y los arman a mano en Excel; el revisor fiscal señaló diferencias.',
 20, 1),
('aliado', 'Gerente aliado',
 '¿Hay alguien adentro que quiere que PAIH entre y le vende la idea a los demás cuando usted no está?',
 '«Sí» si esa persona ya hizo algo por usted: le presentó a otros, le pasó información interna o pidió la demo. Simpatía sola es «A medias».',
 'La subgerente financiera reenvió la propuesta a la junta; el jefe de facturación pidió la demo para su equipo; el gerente le contó cuánto pagan hoy por los informes.',
 20, 2),
('decisor', 'Quién firma',
 '¿Sabe quién aprueba la compra y ya habló con esa persona?',
 '«Sí» si identificó al que firma (gerente, junta directiva, consejo) y tuvo al menos una conversación directa con él. «A medias» si sabe quién es pero no ha llegado.',
 'El gerente firma hasta 50 SMLMV y lo demás va a junta directiva; usted ya presentó al gerente y la junta se reúne el último jueves del mes.',
 20, 3),
('presupuesto', 'Presupuesto confirmado',
 '¿La entidad tiene dinero asignado para esto este año (o sabe de dónde va a salir)?',
 '«Sí» si le confirmaron el rubro o el valor que pueden pagar. «A medias» si dicen que «hay que mirarlo» pero no lo descartan.',
 'Hay rubro de sistemas o de calidad en el presupuesto de 2027; hoy pagan cerca de 1 millón al mes por Power BI o consultoría y lo reemplazarían; la ESE lo incluyó en el plan de compras.',
 15, 4),
('proceso', 'Proceso y fechas',
 '¿Conoce los pasos para comprar (comité, contratación, póliza) y las fechas?',
 '«Sí» si tiene una fecha de decisión acordada y sabe qué pasos faltan. En una ESE, incluye el plan anual de adquisiciones y la modalidad de contratación.',
 'Comité de compras el 20 de cada mes; piden RUT, cámara de comercio y póliza de cumplimiento; contratación directa por cuantía; la decisión se toma antes del cierre fiscal.',
 15, 5),
('competencia', 'Competencia conocida',
 '¿Sabe contra qué compite: otro proveedor, el equipo interno o seguir igual en Excel?',
 '«Sí» si sabe con quién lo comparan y por qué PAIH gana. Recuerde que «seguir igual» también es competencia.',
 'Cotizaron con un consultor independiente; el ingeniero de sistemas dice que él puede hacer los tableros; prefieren seguir con los informes en Excel que arma contabilidad.',
 10, 6)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Lo que se marcó en cada oportunidad
-- ---------------------------------------------------------------------------
create table if not exists public.oportunidad_calificacion (
  oportunidad_id uuid not null references public.oportunidades (id) on delete cascade,
  criterio_id text not null references public.calificacion_criterios (id) on delete cascade,
  estado text not null check (estado in ('si', 'parcial', 'no')),
  evidencia text not null default '' check (length(evidencia) <= 500),
  actualizado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  actualizado_en timestamptz not null default now(),
  primary key (oportunidad_id, criterio_id),
  constraint calificacion_si_con_evidencia check (estado <> 'si' or length(trim(evidencia)) >= 3)
);
create index if not exists oportunidad_calificacion_criterio_idx on public.oportunidad_calificacion (criterio_id);

create or replace function public.sellar_calificacion()
returns trigger language plpgsql set search_path = public as $$
begin
  new.evidencia := trim(coalesce(new.evidencia, ''));
  new.actualizado_por := auth.uid();
  new.actualizado_en := now();
  return new;
end $$;
drop trigger if exists sellar_calificacion on public.oportunidad_calificacion;
create trigger sellar_calificacion before insert or update on public.oportunidad_calificacion
  for each row execute function public.sellar_calificacion();

alter table public.oportunidad_calificacion enable row level security;
drop policy if exists calificacion_leer on public.oportunidad_calificacion;
create policy calificacion_leer on public.oportunidad_calificacion for select to authenticated
  using (public.puede_ver_oportunidad(oportunidad_id));
drop policy if exists calificacion_crear on public.oportunidad_calificacion;
create policy calificacion_crear on public.oportunidad_calificacion for insert to authenticated
  with check (public.puede_ver_oportunidad(oportunidad_id));
drop policy if exists calificacion_editar on public.oportunidad_calificacion;
create policy calificacion_editar on public.oportunidad_calificacion for update to authenticated
  using (public.puede_ver_oportunidad(oportunidad_id)) with check (public.puede_ver_oportunidad(oportunidad_id));
drop policy if exists calificacion_borrar on public.oportunidad_calificacion;
create policy calificacion_borrar on public.oportunidad_calificacion for delete to authenticated
  using (public.puede_ver_oportunidad(oportunidad_id));
revoke all on public.oportunidad_calificacion from anon;
revoke truncate on public.oportunidad_calificacion from authenticated;
grant select, insert, update, delete on public.oportunidad_calificacion to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Configuración
-- ---------------------------------------------------------------------------
create or replace function public.calificacion_config_valida(p jsonb)
returns boolean language plpgsql immutable set search_path = public as $$
declare
  k text;
  v jsonb;
begin
  if jsonb_typeof(p) <> 'object' then return false; end if;
  if jsonb_typeof(p -> 'exigir') <> 'boolean' then return false; end if;
  foreach k in array array['cerca', 'duda', 'peso_senales', 'brecha_optimismo'] loop
    if jsonb_typeof(p -> k) <> 'number' or (p ->> k)::numeric <> trunc((p ->> k)::numeric) then return false; end if;
  end loop;
  if (p ->> 'cerca')::int not between 1 and 100 or (p ->> 'duda')::int not between 0 and 99
     or (p ->> 'duda')::int >= (p ->> 'cerca')::int then return false; end if;
  if (p ->> 'peso_senales')::int not between 0 and 50 then return false; end if;
  if (p ->> 'brecha_optimismo')::int not between 5 and 100 then return false; end if;
  if jsonb_typeof(p -> 'minimos') <> 'object' then return false; end if;
  for k, v in select * from jsonb_each(p -> 'minimos') loop
    if k not in ('contacto', 'demo', 'propuesta', 'negociacion', 'ganada') or jsonb_typeof(v) <> 'number'
       or (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric) or (v #>> '{}')::int not between 0 and 100 then
      return false;
    end if;
  end loop;
  return true;
end $$;

alter table public.configuracion
  add column if not exists calificacion jsonb not null default
    '{"exigir": false, "minimos": {"demo": 20, "propuesta": 40, "negociacion": 60}, "cerca": 70, "duda": 40, "peso_senales": 25, "brecha_optimismo": 25}'::jsonb;
alter table public.configuracion drop constraint if exists configuracion_calificacion_valida;
alter table public.configuracion add constraint configuracion_calificacion_valida check (public.calificacion_config_valida(calificacion));

-- ---------------------------------------------------------------------------
-- 4. Puntaje de los criterios (0 a 100). Con los permisos de quien consulta: sin acceso a la oportunidad da 0.
-- ---------------------------------------------------------------------------
create or replace function public.puntaje_criterios(p_oportunidad uuid)
returns integer language sql stable set search_path = public as $$
  select coalesce(round(
           100.0 * sum(case r.estado when 'si' then c.peso when 'parcial' then c.peso / 2.0 else 0 end)
           / nullif(sum(c.peso), 0))::integer, 0)
  from public.calificacion_criterios c
  left join public.oportunidad_calificacion r on r.criterio_id = c.id and r.oportunidad_id = p_oportunidad
  where c.activo
$$;

-- ---------------------------------------------------------------------------
-- 5. Vista para el gerente comercial (y para cada vendedor, con solo lo suyo)
-- ---------------------------------------------------------------------------
create or replace view public.calificacion_oportunidades
with (security_invoker = true) as
with cfg as (
  select coalesce(calificacion, '{}'::jsonb) as c from public.configuracion where id = 1
),
base as (
  select o.id, o.entidad_id, o.titulo, o.etapa, o.valor_mensual, o.probabilidad, o.responsable_id, o.cierre_estimado,
         public.puntaje_criterios(o.id) as puntaje_criterios,
         coalesce(s.puntaje, 0) as salud,
         coalesce(s.razones, '{}') as razones_salud,
         exists (select 1 from public.propuesta_enlaces pe join public.propuestas p on p.id = pe.propuesta_id
                 where p.oportunidad_id = o.id and pe.ultima_vista > now() - interval '14 days') as propuesta_vista,
         coalesce((select array_agg(c.nombre order by c.peso desc, c.orden) from public.calificacion_criterios c
                   where c.activo and not exists (select 1 from public.oportunidad_calificacion r
                                                  where r.oportunidad_id = o.id and r.criterio_id = c.id and r.estado = 'si')),
                  '{}') as faltan,
         (select count(*) from public.oportunidad_calificacion r join public.calificacion_criterios c on c.id = r.criterio_id and c.activo
           where r.oportunidad_id = o.id)::integer as respondidos,
         (select max(r.actualizado_en) from public.oportunidad_calificacion r where r.oportunidad_id = o.id) as calificada_en
  from public.oportunidades o
  left join public.salud_oportunidades s on s.oportunidad_id = o.id
  where o.etapa not in ('ganada', 'perdida')
),
con_senales as (
  select b.*, least(100, b.salud + case when b.propuesta_vista then 10 else 0 end) as senales,
         coalesce((cfg.c ->> 'peso_senales')::int, 25) as peso, cfg.c
  from base b cross join cfg
),
final as (
  select x.*, round(((100 - x.peso) * x.puntaje_criterios + x.peso * x.senales) / 100.0)::integer as puntaje
  from con_senales x
)
select f.id as oportunidad_id, f.entidad_id, f.titulo, f.etapa, f.valor_mensual, f.probabilidad, f.responsable_id,
       f.cierre_estimado, f.puntaje_criterios, f.senales, f.salud, f.razones_salud, f.propuesta_vista, f.puntaje,
       case when f.puntaje >= coalesce((f.c ->> 'cerca')::int, 70) then 'cerca'
            when f.puntaje >= coalesce((f.c ->> 'duda')::int, 40) then 'duda'
            else 'lejos' end as nivel,
       f.probabilidad - f.puntaje as brecha,
       case when f.probabilidad - f.puntaje >= coalesce((f.c ->> 'brecha_optimismo')::int, 25) then 'optimista'
            when f.puntaje - f.probabilidad >= coalesce((f.c ->> 'brecha_optimismo')::int, 25) then 'conservador'
            else 'coherente' end as lectura,
       public.prob_por_etapa(f.etapa) as probabilidad_etapa,
       f.faltan, f.respondidos, f.calificada_en
from final f;

grant select on public.calificacion_oportunidades to authenticated;
revoke all on public.calificacion_oportunidades from anon;

-- ---------------------------------------------------------------------------
-- 6. Regla opcional: puntaje mínimo de criterios para avanzar de etapa
-- ---------------------------------------------------------------------------
create or replace function public.exigir_calificacion()
returns trigger language plpgsql set search_path = public as $$
declare
  v_cfg jsonb;
  v_min integer;
  v_puntaje integer;
  v_faltan text;
begin
  if new.etapa is not distinct from old.etapa or new.etapa = 'perdida' then return new; end if;
  -- Procesos internos y correcciones del gerente comercial no se frenan.
  if auth.uid() is null or coalesce(current_setting('paih.correccion_etapa', true), '') = 'on' then return new; end if;
  select calificacion into v_cfg from public.configuracion where id = 1;
  if not coalesce((v_cfg ->> 'exigir')::boolean, false) then return new; end if;
  v_min := (v_cfg -> 'minimos' ->> new.etapa)::integer;
  if coalesce(v_min, 0) = 0 then return new; end if;
  v_puntaje := public.puntaje_criterios(new.id);
  if v_puntaje >= v_min then return new; end if;
  select string_agg(nombre, ', ' order by peso desc, orden) into v_faltan from (
    select c.nombre, c.peso, c.orden from public.calificacion_criterios c
    where c.activo and not exists (select 1 from public.oportunidad_calificacion r
                                   where r.oportunidad_id = new.id and r.criterio_id = c.id and r.estado = 'si')
    order by c.peso desc, c.orden limit 3) x;
  raise exception 'Para pasar a % la calificación debe tener al menos % puntos y tiene %. Complétela en la oportunidad (Calificación)%.',
    public.etiqueta_etapa(new.etapa), v_min, v_puntaje, coalesce(': falta ' || v_faltan, '')
    using errcode = '23514', hint = 'calificacion';
end $$;

drop trigger if exists oportunidad_exigir_calificacion on public.oportunidades;
create trigger oportunidad_exigir_calificacion
  before update of etapa on public.oportunidades
  for each row execute function public.exigir_calificacion();

-- ---------------------------------------------------------------------------
-- Auditoría y permisos de las funciones nuevas
-- ---------------------------------------------------------------------------
drop trigger if exists auditar on public.calificacion_criterios;
create trigger auditar after insert or update or delete on public.calificacion_criterios
  for each row execute function public.auditar('id');
drop trigger if exists auditar on public.oportunidad_calificacion;
create trigger auditar after insert or update or delete on public.oportunidad_calificacion
  for each row execute function public.auditar('oportunidad_id,criterio_id');

revoke execute on function public.calificacion_config_valida(jsonb) from public, anon;
grant execute on function public.calificacion_config_valida(jsonb) to authenticated;
revoke execute on function public.puntaje_criterios(uuid) from public, anon;
grant execute on function public.puntaje_criterios(uuid) to authenticated;
revoke execute on function public.sellar_calificacion() from public, anon, authenticated;
revoke execute on function public.exigir_calificacion() from public, anon, authenticated;
