-- Guía por etapa y seguimientos automáticos (cadencias).
-- Ejecutar después de 20261211000000_dias_por_etapa.sql.
--
--  1. guia_etapas: para cada etapa abierta, un consejo de venta, los criterios para pasar a la siguiente
--     y una cadencia de tareas que se crean solas al entrar en la etapa. El director o el administrador la edita.
--  2. Al cambiar de etapa: se borran los recordatorios automáticos pendientes de la etapa anterior y se
--     crean los de la nueva (no al crear la oportunidad: ahí se pide el primer paso).
--  3. Si el cliente responde (actividad con resultado distinto de «No se logró contactar»), se borran los
--     recordatorios marcados «hasta que responda», antes de exigir el próximo paso.
--  4. oportunidades.criterios_ok guarda qué criterios de cada etapa ya se cumplieron.

-- ---------------------------------------------------------------------------
-- 1. Guía
-- ---------------------------------------------------------------------------
create or replace function public.cadencia_valida(p jsonb)
returns boolean language sql immutable as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 10
    and not exists (
      select 1 from jsonb_array_elements(p) x
      where jsonb_typeof(x) <> 'object'
         or jsonb_typeof(x -> 'dias') <> 'number'
         or (x ->> 'dias')::numeric not between 0 and 90
         or (x ->> 'dias')::numeric <> trunc((x ->> 'dias')::numeric)
         or jsonb_typeof(x -> 'titulo') <> 'string'
         or length(trim(x ->> 'titulo')) not between 1 and 200
         or coalesce(x ->> 'tipo', '') not in ('llamada', 'visita', 'correo', 'whatsapp', 'reunion', 'demo', 'propuesta', 'otro')
         or jsonb_typeof(coalesce(x -> 'hasta_respuesta', 'false'::jsonb)) <> 'boolean'
    )
$$;

create or replace function public.criterios_validos(p jsonb)
returns boolean language sql immutable as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 10
    and not exists (
      select 1 from jsonb_array_elements(p) x
      where jsonb_typeof(x) <> 'string' or length(trim(x #>> '{}')) not between 1 and 200
    )
$$;

create table if not exists public.guia_etapas (
  etapa text primary key check (etapa in ('prospecto', 'contacto', 'demo', 'propuesta', 'negociacion')),
  consejo text not null default '' check (length(consejo) <= 2000),
  criterios jsonb not null default '[]'::jsonb check (public.criterios_validos(criterios)),
  cadencia jsonb not null default '[]'::jsonb check (public.cadencia_valida(cadencia)),
  activa boolean not null default true,
  actualizado_en timestamptz not null default now()
);

alter table public.guia_etapas enable row level security;
drop policy if exists guia_leer on public.guia_etapas;
create policy guia_leer on public.guia_etapas for select to authenticated using ((select public.es_miembro()));
drop policy if exists guia_editar on public.guia_etapas;
create policy guia_editar on public.guia_etapas for update to authenticated
  using ((select public.puede_aprobar())) with check ((select public.puede_aprobar()));

insert into public.guia_etapas (etapa, consejo, criterios, cadencia) values
('prospecto',
 'Antes de llamar, revise el tamaño de la entidad (camas, sedes) y quién es el gerente. El objetivo de esta etapa es una cita con el gerente, no vender por teléfono.',
 '["Gerente identificado con correo o teléfono", "Tamaño confirmado (camas y sedes)", "ERP o sistema de historia clínica confirmado"]',
 '[{"dias": 0, "titulo": "Llamar para presentar PAIH y pedir cita con el gerente", "tipo": "llamada", "hasta_respuesta": true},
   {"dias": 3, "titulo": "Enviar correo de presentación con un caso de éxito", "tipo": "correo", "hasta_respuesta": true},
   {"dias": 7, "titulo": "Segundo intento de contacto por WhatsApp", "tipo": "whatsapp", "hasta_respuesta": true}]'),
('contacto',
 'Pregunte qué indicadores le piden hoy al gerente (facturación, glosas, cartera, ocupación) y cuánto tardan en armarlos. Ese dolor es el guion de la demo.',
 '["Reunión con el gerente realizada", "Dolor principal identificado", "Demo agendada con fecha"]',
 '[{"dias": 1, "titulo": "Enviar agradecimiento y resumen de la reunión", "tipo": "correo", "hasta_respuesta": false},
   {"dias": 3, "titulo": "Confirmar la fecha de la demo", "tipo": "llamada", "hasta_respuesta": true}]'),
('demo',
 'Muestre los tableros con casos parecidos a los de la entidad y cierre la demo acordando el paquete y el número de usuarios.',
 '["Demo hecha con casos parecidos a los de la entidad", "Asistentes de la entidad registrados", "Paquete y número de usuarios definidos"]',
 '[{"dias": 1, "titulo": "Enviar resumen de la demo y siguiente paso", "tipo": "correo", "hasta_respuesta": false},
   {"dias": 3, "titulo": "Llamar para resolver dudas y armar la propuesta", "tipo": "llamada", "hasta_respuesta": true}]'),
('propuesta',
 'Confirme que el gerente recibió la propuesta y acuerde una fecha de decisión. Registre cada objeción como actividad.',
 '["Propuesta aprobada y enviada al gerente", "Fecha de decisión acordada", "Objeciones registradas"]',
 '[{"dias": 7, "titulo": "Segundo seguimiento a la propuesta", "tipo": "llamada", "hasta_respuesta": true},
   {"dias": 14, "titulo": "Enviar caso de éxito y confirmar la fecha de decisión", "tipo": "correo", "hasta_respuesta": true}]'),
('negociacion',
 'Deje por escrito precio, plazo y fecha de inicio. Confirme quién firma y si se necesita aprobación de junta directiva.',
 '["Condiciones acordadas (precio, plazo, inicio)", "Quién firma confirmado", "Fecha de inicio de la implementación"]',
 '[{"dias": 2, "titulo": "Enviar las condiciones finales por escrito", "tipo": "correo", "hasta_respuesta": false},
   {"dias": 5, "titulo": "Confirmar la firma con el gerente", "tipo": "llamada", "hasta_respuesta": true}]')
on conflict (etapa) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Tareas de cadencia y criterios cumplidos
-- ---------------------------------------------------------------------------
alter table public.tareas
  add column if not exists cadencia_etapa text
    check (cadencia_etapa is null or cadencia_etapa in ('prospecto', 'contacto', 'demo', 'propuesta', 'negociacion')),
  add column if not exists cadencia_hasta_respuesta boolean not null default false;

alter table public.oportunidades
  add column if not exists criterios_ok jsonb not null default '{}'::jsonb;
alter table public.oportunidades drop constraint if exists oportunidades_criterios_ok;
alter table public.oportunidades add constraint oportunidades_criterios_ok
  check (jsonb_typeof(criterios_ok) = 'object' and pg_column_size(criterios_ok) <= 20000);

create or replace function public.aplicar_cadencia()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  g public.guia_etapas;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if new.etapa is not distinct from old.etapa then return null; end if;
  -- Los recordatorios automáticos de la etapa anterior ya no aplican.
  delete from public.tareas
  where oportunidad_id = new.id and not hecha and automatica and cadencia_etapa is not null
    and cadencia_etapa is distinct from new.etapa;
  if new.etapa in ('ganada', 'perdida') then return null; end if;
  select * into g from public.guia_etapas where etapa = new.etapa and activa;
  if not found then return null; end if;
  insert into public.tareas (oportunidad_id, entidad_id, titulo, tipo, vence, responsable_id, creado_por, automatica,
                             cadencia_etapa, cadencia_hasta_respuesta)
  select new.id, new.entidad_id, left(trim(x ->> 'titulo'), 300), coalesce(nullif(x ->> 'tipo', ''), 'llamada'),
         v_hoy + (x ->> 'dias')::integer, new.responsable_id, auth.uid(), true,
         new.etapa, coalesce((x ->> 'hasta_respuesta')::boolean, false)
  from jsonb_array_elements(g.cadencia) x
  -- No duplica una tarea igual que ya esté pendiente.
  where not exists (
    select 1 from public.tareas t
    where t.oportunidad_id = new.id and not t.hecha and t.titulo = left(trim(x ->> 'titulo'), 300)
  );
  return null;
end $$;

drop trigger if exists oportunidad_cadencia on public.oportunidades;
create trigger oportunidad_cadencia
  after update of etapa on public.oportunidades
  for each row execute function public.aplicar_cadencia();

revoke execute on function public.aplicar_cadencia() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. registrar_actividad: cancela los recordatorios «hasta que responda» si el cliente respondió
-- ---------------------------------------------------------------------------
create or replace function public.registrar_actividad(
  p_oportunidad uuid,
  p_canal text,
  p_resultado text,
  p_detalle text,
  p_contacto uuid default null,
  p_tarea uuid default null,
  p_siguiente jsonb default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_op public.oportunidades;
  v_tarea public.tareas;
  v_evento uuid;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_titulo text;
  v_tipo text;
  v_vence date;
  v_resp uuid;
  v_detalle text := trim(coalesce(p_detalle, ''));
begin
  if not public.es_miembro() then raise exception 'No autorizado' using errcode = '42501'; end if;

  select * into v_op from public.oportunidades where id = p_oportunidad for update;
  if not found then raise exception 'La oportunidad no existe'; end if;

  if p_canal is null or p_canal not in ('llamada', 'visita', 'correo', 'whatsapp', 'reunion', 'demo', 'otro') then
    raise exception 'Elija cómo fue el contacto (llamada, visita, correo…)';
  end if;
  if p_resultado is null or p_resultado not in ('avanza', 'interesado', 'objecion', 'sin_respuesta', 'no_interesado') then
    raise exception 'Elija el resultado de la actividad';
  end if;
  if length(v_detalle) < 3 then raise exception 'Escriba brevemente qué pasó'; end if;
  if length(v_detalle) > 5000 then raise exception 'El resumen es demasiado largo (máximo 5.000 caracteres)'; end if;

  if p_contacto is not null and not exists (
    select 1 from public.contactos where id = p_contacto and entidad_id = v_op.entidad_id
  ) then
    raise exception 'El contacto no pertenece a esta entidad';
  end if;

  -- La tarea que se está cumpliendo (opcional).
  if p_tarea is not null then
    select * into v_tarea from public.tareas where id = p_tarea for update;
    if not found or v_tarea.oportunidad_id is distinct from v_op.id then
      raise exception 'La tarea no es de esta oportunidad';
    end if;
    if v_tarea.hecha then raise exception 'Esa tarea ya estaba hecha'; end if;
  end if;

  -- Si el cliente respondió, se cancelan los recordatorios de la cadencia que eran «hasta que responda».
  if p_resultado <> 'sin_respuesta' then
    delete from public.tareas
    where oportunidad_id = v_op.id and not hecha and cadencia_hasta_respuesta
      and id is distinct from p_tarea;
  end if;

  -- Próximo paso.
  if p_siguiente is not null and jsonb_typeof(p_siguiente) = 'object' then
    v_titulo := trim(coalesce(p_siguiente ->> 'titulo', ''));
    v_tipo := coalesce(nullif(p_siguiente ->> 'tipo', ''), 'llamada');
    begin
      v_vence := (p_siguiente ->> 'vence')::date;
    exception when others then
      raise exception 'La fecha del próximo paso no es válida';
    end;
    v_resp := nullif(p_siguiente ->> 'responsable_id', '')::uuid;
    if v_titulo = '' then raise exception 'Escriba cuál es el próximo paso'; end if;
    if length(v_titulo) > 300 then raise exception 'El próximo paso es demasiado largo (máximo 300 caracteres)'; end if;
    if v_tipo not in ('llamada', 'visita', 'correo', 'whatsapp', 'reunion', 'demo', 'propuesta', 'otro') then
      raise exception 'Tipo de tarea no válido';
    end if;
    if v_vence is null then raise exception 'Ponga la fecha del próximo paso'; end if;
    if v_vence < v_hoy then raise exception 'El próximo paso no puede quedar en una fecha pasada'; end if;
    if v_vence > v_hoy + 365 then raise exception 'El próximo paso debe quedar dentro del próximo año'; end if;
    if v_resp is not null and not exists (select 1 from public.perfiles where id = v_resp and activo) then
      raise exception 'El responsable del próximo paso no está activo';
    end if;
  elsif v_op.etapa not in ('ganada', 'perdida') and not exists (
    select 1 from public.tareas t
    where t.oportunidad_id = v_op.id and not t.hecha and t.id is distinct from p_tarea
  ) then
    raise exception 'Agende el próximo paso: una oportunidad abierta siempre debe tener una tarea pendiente'
      using errcode = 'P0001', hint = 'proximo_paso';
  end if;

  -- Guardar la actividad.
  insert into public.eventos (oportunidad_id, tipo, detalle, canal, resultado, contacto_id, tarea_id, autor_id)
  values (v_op.id, 'actividad', v_detalle, p_canal, p_resultado, p_contacto, p_tarea, auth.uid())
  returning id into v_evento;

  if p_tarea is not null then
    update public.tareas set hecha = true, resultado = left(v_detalle, 5000) where id = p_tarea;
  end if;

  if v_titulo is not null then
    insert into public.tareas (oportunidad_id, entidad_id, titulo, tipo, vence, responsable_id, creado_por)
    values (v_op.id, v_op.entidad_id, v_titulo, v_tipo, v_vence,
            coalesce(v_resp, v_op.responsable_id, auth.uid()), auth.uid());
  end if;

  -- La oportunidad tuvo movimiento.
  update public.oportunidades set actualizado_en = now() where id = v_op.id;
  return v_evento;
end $$;

revoke all on function public.registrar_actividad(uuid, text, text, text, uuid, uuid, jsonb) from public, anon;
grant execute on function public.registrar_actividad(uuid, text, text, text, uuid, uuid, jsonb) to authenticated;
