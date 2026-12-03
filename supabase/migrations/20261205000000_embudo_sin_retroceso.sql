-- El embudo solo avanza:
--  * Una oportunidad no puede volver a una etapa anterior.
--  * Pasar a «Perdida» se puede desde cualquier etapa abierta.
--  * «Ganada» y «Perdida» son finales.
--  * El director o el administrador puede corregir un error o reabrir con
--    corregir_etapa(), dejando el motivo en el historial.
-- Las reglas viven en la base de datos, así que aplican al embudo, al formulario y a cualquier otro acceso.

create or replace function public.orden_etapa(p_etapa text)
returns integer language sql immutable as $$
  select case p_etapa
    when 'prospecto' then 1 when 'contacto' then 2 when 'demo' then 3
    when 'propuesta' then 4 when 'negociacion' then 5 when 'ganada' then 6 when 'perdida' then 7
    else 0 end
$$;

create or replace function public.validar_avance_etapa()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.etapa is not distinct from old.etapa then
    return new;
  end if;
  -- Cambios desde el SQL Editor de Supabase (sin usuario) y correcciones del director.
  if auth.uid() is null or coalesce(current_setting('paih.correccion_etapa', true), '') = 'on' then
    return new;
  end if;
  if old.etapa in ('ganada', 'perdida') then
    raise exception 'La oportunidad ya está %, que es una etapa final. Solo el director puede reabrirla.',
      lower(public.etiqueta_etapa(old.etapa))
      using errcode = '23514', hint = 'etapa_final';
  end if;
  if new.etapa <> 'perdida' and public.orden_etapa(new.etapa) < public.orden_etapa(old.etapa) then
    raise exception 'El embudo solo avanza: no se puede devolver de «%» a «%».',
      public.etiqueta_etapa(old.etapa), public.etiqueta_etapa(new.etapa)
      using errcode = '23514', hint = 'retroceso';
  end if;
  return new;
end $$;

drop trigger if exists oportunidad_avance on public.oportunidades;
create trigger oportunidad_avance
  before update of etapa on public.oportunidades
  for each row execute function public.validar_avance_etapa();

-- Corrección de etapa por el director o el administrador, con motivo obligatorio.
create or replace function public.corregir_etapa(
  p_oportunidad uuid,
  p_etapa text,
  p_motivo text,
  p_motivo_perdida text default ''
)
returns public.oportunidades
language plpgsql security definer set search_path = public as $$
declare
  v_op public.oportunidades;
  v_antes text;
begin
  if not public.puede_aprobar() then
    raise exception 'Solo el director comercial puede corregir la etapa de una oportunidad.' using errcode = '42501';
  end if;
  if coalesce(trim(p_motivo), '') = '' then
    raise exception 'Escriba el motivo de la corrección.' using errcode = '23514';
  end if;
  if public.orden_etapa(p_etapa) = 0 then
    raise exception 'Etapa no válida: %', p_etapa using errcode = '23514';
  end if;
  select etapa into v_antes from public.oportunidades where id = p_oportunidad;
  if v_antes is null then
    raise exception 'La oportunidad no existe.' using errcode = 'P0002';
  end if;
  if v_antes = p_etapa then
    raise exception 'La oportunidad ya está en esa etapa.' using errcode = '23514';
  end if;

  perform set_config('paih.correccion_etapa', 'on', true);
  update public.oportunidades
    set etapa = p_etapa,
        motivo_perdida = case when p_etapa = 'perdida' then coalesce(nullif(p_motivo_perdida, ''), 'otro') else '' end
    where id = p_oportunidad
    returning * into v_op;
  perform set_config('paih.correccion_etapa', 'off', true);

  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (p_oportunidad, 'etapa', 'Corrección del director: ' || public.etiqueta_etapa(v_antes) || ' → '
    || public.etiqueta_etapa(p_etapa) || '. Motivo: ' || trim(p_motivo));
  return v_op;
end $$;

revoke all on function public.corregir_etapa(uuid, text, text, text) from public, anon;
grant execute on function public.corregir_etapa(uuid, text, text, text) to authenticated;
grant execute on function public.orden_etapa(text) to authenticated;
