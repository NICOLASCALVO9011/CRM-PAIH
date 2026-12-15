-- «No está interesado» deja de exigir un próximo paso.
-- 1. RPC registrar_no_interesado: guarda la actividad, cumple la tarea y marca la oportunidad como Perdida
--    con su motivo (y, si se quiere, la fecha para volver a intentar), todo en un solo paso.
--    «Volver a intentar» es la nutrición: la tarea «Reactivar» aparece sola ese día (PR #21) y,
--    mientras tanto, la oportunidad no infla el embudo ni el pronóstico.
-- 2. Al pasar a Perdida, por cualquier camino (embudo, oportunidad o esta RPC), se cierran las tareas
--    pendientes de esa oportunidad: así no siguen saliendo en Mi día, ni en los avisos, ni en el resumen.
--    Las automáticas se borran; las que creó una persona quedan hechas con una nota.
-- La revisión diaria, el semáforo de salud y los avisos de oportunidad quieta ya excluyen las perdidas.
-- Correr después de 20270415000000_erp_tesoreria.sql.

-- ---------------------------------------------------------------------------
-- 1. Cerrar las tareas pendientes al perder
-- ---------------------------------------------------------------------------
create or replace function public.cerrar_tareas_al_perder()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.etapa <> 'perdida' or old.etapa = 'perdida' then return null; end if;
  -- La reactivación la maneja agendar_reactivacion() (trigger oportunidad_reactivacion, que corre después).
  delete from public.tareas
  where oportunidad_id = new.id and not hecha and automatica and titulo not like 'Reactivar %';
  update public.tareas
     set hecha = true,
         resultado = left(case when coalesce(trim(resultado), '') = '' then '' else trim(resultado) || E'\n' end
                          || 'Cerrada sin hacer: la oportunidad se marcó como perdida.', 5000)
   where oportunidad_id = new.id and not hecha and titulo not like 'Reactivar %';
  return null;
end $$;

revoke execute on function public.cerrar_tareas_al_perder() from public, anon, authenticated;

-- El nombre empieza por «oportunidad_cerrar…» para correr antes de «oportunidad_reactivacion» (orden alfabético).
drop trigger if exists oportunidad_cerrar_tareas on public.oportunidades;
create trigger oportunidad_cerrar_tareas
  after update of etapa on public.oportunidades
  for each row execute function public.cerrar_tareas_al_perder();

-- ---------------------------------------------------------------------------
-- 2. Registrar «No está interesado» y cerrar como perdida en un solo paso
-- ---------------------------------------------------------------------------
create or replace function public.registrar_no_interesado(
  p_oportunidad uuid,
  p_canal text,
  p_detalle text,
  p_contacto uuid default null,
  p_tarea uuid default null,
  p_perdida jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_op public.oportunidades;
  v_tarea public.tareas;
  v_evento uuid;
  v_detalle text := trim(coalesce(p_detalle, ''));
  v_motivo text := coalesce(nullif(trim(p_perdida ->> 'motivo'), ''), '');
  v_competidor text := trim(coalesce(p_perdida ->> 'competidor', ''));
  v_comentario text := trim(coalesce(p_perdida ->> 'comentario', ''));
  v_reactivar date;
begin
  if not public.es_miembro() then raise exception 'No autorizado' using errcode = '42501'; end if;

  select * into v_op from public.oportunidades where id = p_oportunidad for update;
  if not found then raise exception 'La oportunidad no existe'; end if;
  -- Igual que la regla de edición: el responsable o quien puede ver todo.
  if not (public.tiene_permiso('ver_todo') or v_op.responsable_id = auth.uid()) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_op.etapa in ('ganada', 'perdida') then
    raise exception 'La oportunidad ya está cerrada (%).', lower(public.etiqueta_etapa(v_op.etapa));
  end if;

  if p_canal is null or p_canal not in ('llamada', 'visita', 'correo', 'whatsapp', 'reunion', 'demo', 'otro') then
    raise exception 'Elija cómo fue el contacto (llamada, visita, correo…)';
  end if;
  if length(v_detalle) < 3 then raise exception 'Escriba brevemente qué pasó'; end if;
  if length(v_detalle) > 5000 then raise exception 'El resumen es demasiado largo (máximo 5.000 caracteres)'; end if;
  if p_contacto is not null and not exists (
    select 1 from public.contactos where id = p_contacto and entidad_id = v_op.entidad_id
  ) then
    raise exception 'El contacto no pertenece a esta entidad';
  end if;

  if p_perdida is null or jsonb_typeof(p_perdida) <> 'object' then p_perdida := '{}'::jsonb; end if;
  if v_motivo not in ('precio', 'otro_proveedor', 'presupuesto', 'sin_respuesta', 'no_prioridad', 'otro') then
    raise exception 'Elija por qué no está interesado (motivo de pérdida)';
  end if;
  if length(v_competidor) > 200 then raise exception 'El competidor es demasiado largo (máximo 200 caracteres)'; end if;
  if v_comentario = '' then v_comentario := left(v_detalle, 2000); end if;
  if length(v_comentario) > 2000 then raise exception 'El comentario es demasiado largo (máximo 2.000 caracteres)'; end if;
  begin
    v_reactivar := nullif(p_perdida ->> 'reactivar_en', '')::date;
  exception when others then
    raise exception 'La fecha para volver a intentar no es válida';
  end;

  if p_tarea is not null then
    select * into v_tarea from public.tareas where id = p_tarea for update;
    if not found or v_tarea.oportunidad_id is distinct from v_op.id then
      raise exception 'La tarea no es de esta oportunidad';
    end if;
    if v_tarea.hecha then raise exception 'Esa tarea ya estaba hecha'; end if;
  end if;

  -- La actividad y la tarea cumplida.
  insert into public.eventos (oportunidad_id, tipo, detalle, canal, resultado, contacto_id, tarea_id, autor_id)
  values (v_op.id, 'actividad', v_detalle, p_canal, 'no_interesado', p_contacto, p_tarea, auth.uid())
  returning id into v_evento;
  if p_tarea is not null then
    update public.tareas set hecha = true, resultado = left(v_detalle, 5000) where id = p_tarea;
  end if;

  -- Perdida: los triggers validan la fecha, dejan la nota, cierran las demás tareas y agendan «Reactivar».
  update public.oportunidades
     set etapa = 'perdida', probabilidad = 0, motivo_perdida = v_motivo, competidor = v_competidor,
         comentario_perdida = v_comentario, reactivar_en = v_reactivar, actualizado_en = now()
   where id = v_op.id;
  return v_evento;
end $$;

revoke all on function public.registrar_no_interesado(uuid, text, text, uuid, uuid, jsonb) from public, anon;
grant execute on function public.registrar_no_interesado(uuid, text, text, uuid, uuid, jsonb) to authenticated;
