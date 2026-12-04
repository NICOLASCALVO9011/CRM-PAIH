-- Pérdidas que enseñan y vuelven (idea 12 y mejora «Motivo de pérdida» del documento de mejoras).
-- 1. Al perder: comentario, competidor y fecha para volver a intentar.
-- 2. Con fecha, el CRM agenda solo la tarea «Reactivar» para ese día (y la cierra si la oportunidad se reabre).
-- 3. RPC reactivar_oportunidad: abre una oportunidad nueva en Prospecto a partir de una perdida.
-- 4. Vista perdidas_resumen: motivos y competidores para aprender por qué se pierde.
-- Correr después de 20261216000000_seguimiento_propuestas.sql.

alter table public.oportunidades
  add column if not exists comentario_perdida text not null default ''
    check (length(comentario_perdida) <= 2000),
  add column if not exists competidor text not null default ''
    check (length(competidor) <= 200),
  add column if not exists reactivar_en date,
  add column if not exists reactivada_desde uuid references public.oportunidades(id) on delete set null;

-- ---------------------------------------------------------------------------
-- Antes de guardar: la fecha de reactivación solo tiene sentido en una perdida, y debe ser futura.
-- ---------------------------------------------------------------------------
create or replace function public.validar_perdida()
returns trigger language plpgsql set search_path = public as $$
declare
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if new.etapa <> 'perdida' then
    new.reactivar_en := null;
  elsif new.reactivar_en is not null
        and (tg_op = 'INSERT' or new.reactivar_en is distinct from old.reactivar_en)
        and (new.reactivar_en <= v_hoy or new.reactivar_en > v_hoy + 1095) then
    raise exception 'La fecha para volver a intentar debe estar entre mañana y los próximos 3 años.' using errcode = 'check_violation';
  end if;
  new.comentario_perdida := trim(new.comentario_perdida);
  new.competidor := trim(new.competidor);
  return new;
end $$;

drop trigger if exists oportunidad_perdida on public.oportunidades;
create trigger oportunidad_perdida
  before insert or update on public.oportunidades
  for each row execute function public.validar_perdida();

-- ---------------------------------------------------------------------------
-- Después de guardar: nota con el detalle y tarea «Reactivar» en la fecha elegida.
-- ---------------------------------------------------------------------------
create or replace function public.agendar_reactivacion()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_entidad text;
  v_motivo text;
begin
  select nombre into v_entidad from public.entidades where id = new.entidad_id;
  -- Al salir de Perdida (reapertura del director) se cierra la reactivación pendiente.
  if old.etapa = 'perdida' and new.etapa <> 'perdida' then
    update public.tareas set hecha = true
      where oportunidad_id = new.id and automatica and not hecha and titulo like 'Reactivar %';
    return null;
  end if;
  if new.etapa <> 'perdida' then return null; end if;

  v_motivo := case new.motivo_perdida
    when 'precio' then 'precio' when 'otro_proveedor' then 'eligió otro proveedor'
    when 'presupuesto' then 'sin presupuesto' when 'sin_respuesta' then 'sin respuesta'
    when 'no_prioridad' then 'no era prioridad' else 'otro motivo' end;

  if old.etapa <> 'perdida' and (new.comentario_perdida <> '' or new.competidor <> '') then
    insert into public.eventos (oportunidad_id, tipo, detalle)
    values (new.id, 'nota', 'Por qué se perdió: ' || v_motivo
      || case when new.competidor <> '' then '. Competidor: ' || new.competidor else '' end
      || case when new.comentario_perdida <> '' then '. ' || new.comentario_perdida else '' end);
  end if;

  if new.reactivar_en is distinct from old.reactivar_en or old.etapa <> 'perdida' then
    -- Una sola reactivación pendiente por oportunidad: si cambian la fecha, se mueve.
    delete from public.tareas where oportunidad_id = new.id and automatica and not hecha and titulo like 'Reactivar %';
    if new.reactivar_en is not null then
      insert into public.tareas (entidad_id, oportunidad_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
      values (new.entidad_id, new.id,
        left('Reactivar ' || v_entidad || ': se perdió por ' || v_motivo || ' el '
          || to_char((now() at time zone 'America/Bogota')::date, 'DD/MM/YYYY'), 300),
        'llamada', new.reactivar_en, new.responsable_id, auth.uid(), true);
    end if;
  end if;
  return null;
end $$;

revoke execute on function public.agendar_reactivacion() from public, anon, authenticated;

drop trigger if exists oportunidad_reactivacion on public.oportunidades;
create trigger oportunidad_reactivacion
  after update on public.oportunidades
  for each row execute function public.agendar_reactivacion();

-- ---------------------------------------------------------------------------
-- Reabrir el negocio como oportunidad nueva (la perdida queda como historia).
-- ---------------------------------------------------------------------------
create or replace function public.reactivar_oportunidad(p_oportunidad uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_op public.oportunidades;
  v_nueva uuid;
  v_gerente text;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if not public.es_miembro() then
    raise exception 'No autorizado' using errcode = 'insufficient_privilege';
  end if;
  select * into v_op from public.oportunidades where id = p_oportunidad for update;
  if not found then raise exception 'La oportunidad no existe.' using errcode = 'P0002'; end if;
  if v_op.etapa <> 'perdida' then
    raise exception 'Solo se reactiva una oportunidad perdida.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.oportunidades where reactivada_desde = v_op.id and etapa not in ('ganada', 'perdida')) then
    raise exception 'Esta oportunidad ya se reactivó y la nueva sigue abierta.' using errcode = 'check_violation';
  end if;

  insert into public.oportunidades (entidad_id, titulo, valor_mensual, valor_primer_anio, responsable_id, reactivada_desde)
  values (v_op.entidad_id, v_op.titulo, v_op.valor_mensual, v_op.valor_primer_anio,
          coalesce(v_op.responsable_id, auth.uid()), v_op.id)
  returning id into v_nueva;

  select nombre into v_gerente from public.contactos where entidad_id = v_op.entidad_id order by es_gerente desc, nombre limit 1;
  insert into public.tareas (oportunidad_id, titulo, tipo, vence, responsable_id, creado_por)
  values (v_nueva, left('Retomar contacto' || coalesce(' con ' || v_gerente, '') || ' (se había perdido por '
    || coalesce(nullif(v_op.motivo_perdida, ''), 'otro') || ')', 300), 'llamada', v_hoy,
    coalesce(v_op.responsable_id, auth.uid()), auth.uid());

  update public.tareas set hecha = true
    where oportunidad_id = v_op.id and automatica and not hecha and titulo like 'Reactivar %';

  insert into public.eventos (oportunidad_id, tipo, detalle) values
    (v_op.id, 'nota', 'Reactivada como oportunidad nueva.'),
    (v_nueva, 'nota', 'Reactivada a partir de una oportunidad perdida por '
      || coalesce(nullif(v_op.motivo_perdida, ''), 'otro')
      || case when v_op.competidor <> '' then ' (competidor: ' || v_op.competidor || ')' else '' end || '.');
  return v_nueva;
end $$;

revoke execute on function public.reactivar_oportunidad(uuid) from public, anon;
grant execute on function public.reactivar_oportunidad(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Resumen para aprender: pérdidas por motivo y competidor en los últimos 12 meses.
-- ---------------------------------------------------------------------------
create or replace view public.perdidas_resumen
with (security_invoker = true) as
select o.motivo_perdida as motivo,
       nullif(o.competidor, '') as competidor,
       count(*)::integer as oportunidades,
       sum(o.valor_mensual)::numeric(14,0) as valor_mensual,
       count(*) filter (where o.reactivar_en is not null)::integer as con_reactivacion
from public.oportunidades o
where o.etapa = 'perdida' and o.etapa_desde > now() - interval '12 months'
group by 1, 2;

grant select on public.perdidas_resumen to authenticated;
