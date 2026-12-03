-- Actividades con resultado y próximo paso obligatorio.
-- Ejecutar después de 20261208000000_avisos.sql.
--
-- 1. Las tareas aceptan los tipos «visita» y «whatsapp».
-- 2. El historial (eventos) guarda actividades: llamada, visita, reunión, correo, WhatsApp o demo,
--    con el contacto con quien se habló y el resultado.
-- 3. registrar_actividad(): guarda la actividad, cierra la tarea que la originó y exige el próximo paso
--    mientras la oportunidad siga abierta.

-- ---------------------------------------------------------------------------
-- 1. Tipos de tarea
-- ---------------------------------------------------------------------------
alter table public.tareas drop constraint if exists tareas_tipo_check;
alter table public.tareas add constraint tareas_tipo_check
  check (tipo in ('llamada', 'visita', 'correo', 'whatsapp', 'reunion', 'demo', 'propuesta', 'otro'));

-- ---------------------------------------------------------------------------
-- 2. Actividades en el historial
-- ---------------------------------------------------------------------------
alter table public.eventos drop constraint if exists eventos_tipo_check;
alter table public.eventos add constraint eventos_tipo_check
  check (tipo in ('etapa', 'nota', 'propuesta', 'tarea', 'actividad'));

alter table public.eventos
  add column if not exists canal text
    check (canal is null or canal in ('llamada', 'visita', 'correo', 'whatsapp', 'reunion', 'demo', 'otro')),
  add column if not exists resultado text
    check (resultado is null or resultado in ('avanza', 'interesado', 'objecion', 'sin_respuesta', 'no_interesado')),
  add column if not exists contacto_id uuid references public.contactos (id) on delete set null,
  add column if not exists tarea_id uuid references public.tareas (id) on delete set null;

-- Una actividad siempre lleva canal y resultado.
alter table public.eventos drop constraint if exists eventos_actividad_completa;
alter table public.eventos add constraint eventos_actividad_completa
  check (tipo <> 'actividad' or (canal is not null and resultado is not null)) not valid;

-- Solo las notas se escriben directo; las actividades entran por registrar_actividad().
-- (La política eventos_notas de 20261207000000_seguridad.sql ya exige tipo = 'nota'.)

-- ---------------------------------------------------------------------------
-- 3. Registrar actividad
-- ---------------------------------------------------------------------------
-- p_siguiente: {"titulo": "...", "tipo": "llamada", "vence": "2026-12-10", "responsable_id": "uuid"?}
-- Devuelve el id del evento creado.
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

-- Oportunidades abiertas sin ninguna tarea pendiente: las que se pueden olvidar.
create or replace view public.oportunidades_sin_proximo_paso
with (security_invoker = true) as
select o.id, o.titulo, o.etapa, o.entidad_id, o.responsable_id, o.valor_mensual, o.etapa_desde, o.actualizado_en
from public.oportunidades o
where o.etapa not in ('ganada', 'perdida')
  and not exists (select 1 from public.tareas t where t.oportunidad_id = o.id and not t.hecha);

grant select on public.oportunidades_sin_proximo_paso to authenticated;
