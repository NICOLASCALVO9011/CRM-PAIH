-- Límite de descuento y aprobación automática (roadmap del cotizador, fase 5, y mejora «Aprobación de
-- propuestas» del documento de mejoras).
-- 1. El cotizador agrega un «Descuento especial (%)»; queda en la propuesta (descuento_especial).
-- 2. Si la dirección activa la aprobación automática, una propuesta se aprueba sola cuando usa las tarifas
--    vigentes (ningún precio por debajo, descuentos anual y piloto no mayores), su descuento especial no pasa
--    el límite y su valor mensual no pasa el tope. Si no, va al director como siempre.
-- 3. Lo aprobado automáticamente queda marcado (auto_aprobada) y en el historial.
-- Correr después de 20261217000000_reactivar_perdidas.sql.

alter table public.configuracion
  add column if not exists aprobacion_automatica boolean not null default false,
  add column if not exists limite_descuento numeric(5,2) not null default 0
    check (limite_descuento between 0 and 50),
  add column if not exists tope_auto_mensual numeric(14,0) not null default 0
    check (tope_auto_mensual >= 0);

alter table public.propuestas
  add column if not exists descuento_especial numeric(5,2) not null default 0
    check (descuento_especial between 0 and 50),
  add column if not exists auto_aprobada boolean not null default false;

-- Descuento especial leído de la cotización (texto mal formado = 0; fuera de rango = rechazo).
create or replace function public.descuento_de_cotizacion(p jsonb)
returns numeric language sql immutable set search_path = public as $$
  select case when coalesce(p -> 'ent' ->> 'desc-esp', '') ~ '^\s*[0-9]+([.,][0-9]+)?\s*$'
              then replace(trim(p -> 'ent' ->> 'desc-esp'), ',', '.')::numeric else 0 end
$$;

create or replace function public.antes_de_guardar_descuento()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.version <> old.version or new.cotizacion is distinct from old.cotizacion then
    new.descuento_especial := public.descuento_de_cotizacion(new.cotizacion);
    if new.descuento_especial > 50 then
      raise exception 'El descuento especial no puede pasar del 50 %%.' using errcode = 'check_violation';
    end if;
    if new.estado = 'pendiente' then new.auto_aprobada := false; end if;
  end if;
  return new;
end $$;

drop trigger if exists propuesta_descuento on public.propuestas;
create trigger propuesta_descuento
  before insert or update on public.propuestas
  for each row execute function public.antes_de_guardar_descuento();

-- ¿Se puede aprobar sola? Devuelve '' si sí, o el motivo por el que necesita al director.
create or replace function public.motivo_para_revisar(p_prop public.propuestas)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  c public.configuracion;
  k text;
  v_conf numeric;
  v_snap numeric;
begin
  select * into c from public.configuracion where id = 1;
  if not c.aprobacion_automatica then return 'aprobación automática apagada'; end if;
  if p_prop.descuento_especial > c.limite_descuento then
    return 'descuento especial de ' || p_prop.descuento_especial || ' % (límite ' || c.limite_descuento || ' %)';
  end if;
  if c.tope_auto_mensual > 0 and p_prop.valor_mensual > c.tope_auto_mensual then
    return 'valor mensual por encima del tope';
  end if;
  for k, v_conf in select key, (value #>> '{}')::numeric from jsonb_each(c.tarifas) where jsonb_typeof(value) = 'number' loop
    if jsonb_typeof(p_prop.cotizacion -> 'rates' -> k) <> 'number' then
      return 'la cotización no trae la tarifa ' || k;
    end if;
    v_snap := (p_prop.cotizacion -> 'rates' ->> k)::numeric;
    if k in ('desc_anual', 'desc_piloto') then
      if v_snap > v_conf then return 'descuento ' || k || ' mayor que la tarifa'; end if;
    elsif k = 'vigencia_dias' then
      if v_snap > v_conf then return 'vigencia mayor que la tarifa'; end if;
    elsif v_snap < v_conf then
      return 'precio ' || k || ' por debajo de la tarifa';
    end if;
  end loop;
  return '';
end $$;

revoke execute on function public.motivo_para_revisar(public.propuestas) from public, anon, authenticated;

-- Al guardar una versión nueva: si cumple, se aprueba sola con su tarea de enviarla al gerente.
create or replace function public.aprobar_si_cumple()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_prop public.propuestas;
  v_txt text := 'Aprobada automáticamente: usa las tarifas vigentes y su descuento está dentro del límite.';
begin
  select * into v_prop from public.propuestas where id = new.propuesta_id;
  if v_prop.estado <> 'pendiente' or v_prop.version <> new.version or public.motivo_para_revisar(v_prop) <> '' then
    return null;
  end if;

  update public.propuestas set estado = 'aprobada', auto_aprobada = true, revisada_por = null,
    revisada_en = now(), comentario = v_txt, actualizado_en = now()
  where id = v_prop.id returning * into v_prop;
  update public.propuesta_versiones set estado = 'aprobada', revisada_en = now(), comentario = v_txt
  where id = new.id;
  -- El aviso «por aprobar» que alcanzó a quedar en cola ya no aplica.
  delete from public.avisos where tipo = 'propuesta_por_aprobar' and estado = 'pendiente'
    and clave = 'aprobar:' || v_prop.id || ':' || v_prop.version;

  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (v_prop.oportunidad_id, 'propuesta', 'Propuesta ' || v_prop.numero || ' v' || v_prop.version
    || ' aprobada automáticamente (tarifas vigentes'
    || case when v_prop.descuento_especial > 0 then ', descuento especial ' || v_prop.descuento_especial || ' %' else '' end || ')');
  insert into public.tareas (oportunidad_id, propuesta_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
  values (v_prop.oportunidad_id, v_prop.id, 'Enviar la propuesta ' || v_prop.numero || ' al gerente', 'propuesta',
          (now() at time zone 'America/Bogota')::date, coalesce(v_prop.enviada_por, auth.uid()), auth.uid(), true);
  return null;
end $$;

revoke execute on function public.aprobar_si_cumple() from public, anon, authenticated;

drop trigger if exists version_aprobacion_automatica on public.propuesta_versiones;
create trigger version_aprobacion_automatica
  after insert on public.propuesta_versiones
  for each row execute function public.aprobar_si_cumple();

-- Para la pantalla: por qué una propuesta pendiente necesita al director.
create or replace function public.por_que_revisar(p_propuesta uuid)
returns text language sql stable security definer set search_path = public as $$
  select public.motivo_para_revisar(p) from public.propuestas p where p.id = p_propuesta and public.es_miembro()
$$;
revoke execute on function public.por_que_revisar(uuid) from public, anon;
grant execute on function public.por_que_revisar(uuid) to authenticated;

-- Los avisos de aprobación ignoran las aprobadas automáticamente.
create or replace function public.avisar_propuesta()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_entidad text;
  v_quien text;
  v_rev text;
  v_dir record;
begin
  if not coalesce((select aviso_aprobacion from public.configuracion where id = 1), true) then return null; end if;
  -- Las aprobadas automáticamente no generan avisos: quien la envió ya lo ve en pantalla.
  if new.auto_aprobada and new.estado = 'aprobada' then return null; end if;
  select e.nombre into v_entidad
  from public.oportunidades o join public.entidades e on e.id = o.entidad_id
  where o.id = new.oportunidad_id;

  if new.estado = 'pendiente' and (tg_op = 'INSERT' or old.estado is distinct from 'pendiente' or old.version <> new.version) then
    select coalesce(nullif(nombre, ''), correo) into v_quien from public.perfiles where id = new.enviada_por;
    for v_dir in
      select id from public.perfiles
      where activo and rol in ('director', 'admin') and id is distinct from new.enviada_por
    loop
      perform public.encolar_aviso_unico(v_dir.id, 'propuesta_por_aprobar',
        'aprobar:' || new.id || ':' || new.version,
        'Propuesta por aprobar: ' || new.numero || case when new.version > 1 then ' v' || new.version else '' end
          || ' · ' || coalesce(v_entidad, ''),
        coalesce(v_quien, 'Un comercial') || ' envió a aprobación la propuesta ' || new.numero
          || case when new.version > 1 then ' (versión ' || new.version || ')' else '' end
          || ' para ' || coalesce(v_entidad, 'una entidad') || '.'
          || E'\nPaquete: ' || coalesce(nullif(new.paquete, ''), '—')
          || E'\nValor mensual: $ ' || to_char(new.valor_mensual, 'FM999G999G999G999')
          || E'\n\nRevísela en el CRM, en Inicio › Por aprobar.');
    end loop;
  elsif tg_op = 'UPDATE' and old.estado = 'pendiente' and new.estado in ('aprobada', 'rechazada') and new.enviada_por is not null
        and new.enviada_por is distinct from new.revisada_por then
    select coalesce(nullif(nombre, ''), correo) into v_rev from public.perfiles where id = new.revisada_por;
    perform public.encolar_aviso_unico(new.enviada_por, 'propuesta_revisada',
      'revisada:' || new.id || ':' || new.version,
      'Propuesta ' || new.numero || case when new.estado = 'aprobada' then ' aprobada' else ' rechazada' end
        || ' · ' || coalesce(v_entidad, ''),
      coalesce(v_rev, 'La dirección comercial')
        || case when new.estado = 'aprobada'
                then ' aprobó la propuesta ' || new.numero || ' para ' || coalesce(v_entidad, 'la entidad')
                     || E'. Ya puede descargarla en Word y enviarla al gerente.'
                else ' rechazó la propuesta ' || new.numero || ' para ' || coalesce(v_entidad, 'la entidad')
                     || E'. Ajústela en el cotizador y envíe una versión nueva.' end
        || case when coalesce(new.comentario, '') <> '' then E'\n\nComentario: ' || new.comentario else '' end);
  end if;
  return null;
end $$;

revoke execute on function public.avisar_propuesta() from public, anon, authenticated;

-- Nadie aprueba su propia propuesta (regla de seguridad), salvo la aprobación automática, que solo
-- hace la base de datos cuando la propuesta cumple las reglas de la dirección.
create or replace function public.validar_aprobador()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null or old.estado <> 'pendiente' or new.estado <> 'aprobada'
     or old.enviada_por is distinct from auth.uid()
     or (new.auto_aprobada and new.revisada_por is null) then
    return new;
  end if;
  if exists (select 1 from public.perfiles where activo and rol in ('director', 'admin') and id <> auth.uid()) then
    raise exception 'Usted elaboró esta propuesta: debe aprobarla otro director o administrador.' using errcode = '42501';
  end if;
  return new;
end $$;
