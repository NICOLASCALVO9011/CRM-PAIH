-- Reparto automático de las solicitudes que llegan por el formulario de la web.
--
-- Antes toda entidad nueva iba a una sola persona (Configuración › Avisos). Ahora el gerente comercial
-- elige en Configuración › Reparto de solicitudes:
--   * fijo          → siempre a la misma persona (como antes);
--   * turno         → por turnos entre los comerciales marcados (uno y uno, en orden);
--   * departamento  → según el departamento de la entidad; si el departamento no tiene a nadie, por turnos.
-- Si la entidad ya existe y tiene responsable activo, o tiene una oportunidad abierta, la solicitud sigue
-- yendo a esa persona: el reparto es solo para lo que no tiene dueño.
-- El formulario ahora envía el municipio (código DANE) cuando reconoce la ciudad.
-- Ejecutar después de 20270120000000_aceptacion_en_linea.sql.

alter table public.configuracion
  add column if not exists reparto_modo text not null default 'fijo' check (reparto_modo in ('fijo', 'turno', 'departamento')),
  add column if not exists reparto_turno uuid[] not null default '{}' check (cardinality(reparto_turno) <= 100),
  add column if not exists reparto_ultimo uuid;

create table if not exists public.reparto_departamentos (
  departamento text primary key check (departamento ~ '^[0-9]{2}$'),
  perfil_id uuid not null references public.perfiles (id) on delete cascade,
  actualizado_en timestamptz not null default now()
);
alter table public.reparto_departamentos enable row level security;
drop policy if exists reparto_leer on public.reparto_departamentos;
create policy reparto_leer on public.reparto_departamentos for select to authenticated using ((select public.es_miembro()));
drop policy if exists reparto_editar on public.reparto_departamentos;
create policy reparto_editar on public.reparto_departamentos for all to authenticated
  using ((select public.puede_aprobar())) with check ((select public.puede_aprobar()));
revoke all on public.reparto_departamentos from anon;

alter table public.solicitudes_contacto
  add column if not exists asignado_por text not null default ''
    check (asignado_por in ('', 'entidad', 'oportunidad', 'departamento', 'turno', 'fijo', 'administrador'));

-- ---------------------------------------------------------------------------
-- A quién le toca una solicitud sin dueño. p_departamento: código DANE de 2 dígitos o ''.
-- En el modo por turnos avanza el turno (bloquea la fila de configuración para que dos
-- solicitudes al mismo tiempo no caigan en la misma persona).
-- ---------------------------------------------------------------------------
create or replace function public.elegir_responsable_solicitud(p_departamento text)
returns table (perfil uuid, motivo text)
language plpgsql security definer set search_path = public as $$
declare
  v_conf public.configuracion;
  v_id uuid;
  v_lista uuid[];
  v_pos integer;
begin
  select * into v_conf from public.configuracion where id = 1 for update;

  if v_conf.reparto_modo = 'departamento' and coalesce(p_departamento, '') ~ '^[0-9]{2}$' then
    select r.perfil_id into v_id from public.reparto_departamentos r join public.perfiles pf on pf.id = r.perfil_id
    where r.departamento = p_departamento and pf.activo;
    if v_id is not null then return query select v_id, 'departamento'::text; return; end if;
  end if;

  if v_conf.reparto_modo in ('turno', 'departamento') then
    -- Solo los que siguen activos, en el orden de la lista.
    select coalesce(array_agg(t.id order by t.ord), '{}') into v_lista
    from unnest(v_conf.reparto_turno) with ordinality t(id, ord)
    join public.perfiles pf on pf.id = t.id and pf.activo;
    if cardinality(v_lista) > 0 then
      v_pos := coalesce(array_position(v_lista, v_conf.reparto_ultimo), 0);
      v_id := v_lista[(v_pos % cardinality(v_lista)) + 1];
      update public.configuracion set reparto_ultimo = v_id where id = 1;
      return query select v_id, 'turno'::text; return;
    end if;
  end if;

  select r.id into v_id from public.perfiles r where r.id = v_conf.responsable_solicitudes and r.activo;
  if v_id is not null then return query select v_id, 'fijo'::text; return; end if;

  select r.id into v_id from public.perfiles r where r.activo and r.rol = 'admin' order by r.creado_en limit 1;
  return query select v_id, 'administrador'::text;
end $$;
revoke execute on function public.elegir_responsable_solicitud(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Registrar la solicitud: igual que en 20261227000000_formulario_contacto.sql, con el reparto.
-- ---------------------------------------------------------------------------
create or replace function public.registrar_solicitud_contacto(p jsonb, p_clave text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_clave text := (select decrypted_secret from vault.decrypted_secrets where name = 'contacto_clave' limit 1);
  v_nombre text := left(trim(coalesce(p ->> 'nombre', '')), 150);
  v_cargo text := left(trim(coalesce(p ->> 'cargo', '')), 150);
  v_entidad text := left(trim(coalesce(p ->> 'entidad', '')), 200);
  v_ciudad text := left(trim(coalesce(p ->> 'ciudad', '')), 100);
  v_correo text := lower(left(trim(coalesce(p ->> 'correo', '')), 254));
  v_tel text := left(regexp_replace(coalesce(p ->> 'telefono', ''), '[^0-9+ ]', '', 'g'), 30);
  v_mensaje text := left(trim(coalesce(p ->> 'mensaje', '')), 2000);
  v_nit_base text := left(regexp_replace(split_part(coalesce(p ->> 'nit', ''), '-', 1), '[^0-9]', '', 'g'), 15);
  v_nit text := '';
  v_ent public.entidades;
  v_opp uuid;
  v_resp uuid;
  v_sol uuid;
  v_nueva boolean := false;
  v_fuente text := left(trim(coalesce(p ->> 'utm_source', '')), 100);
  v_medio text := left(trim(coalesce(p ->> 'utm_medium', '')), 100);
  v_campania text := left(trim(coalesce(p ->> 'utm_campaign', '')), 100);
  v_pagina text := left(trim(coalesce(p ->> 'pagina', '')), 300);
  v_conf public.configuracion;
  v_com public.perfiles;
  v_origen text;
  v_muni text := nullif(regexp_replace(coalesce(p ->> 'municipio_codigo', ''), '[^0-9]', '', 'g'), '');
  v_depto_nombre text := left(trim(coalesce(p ->> 'departamento', '')), 100);
  v_motivo text;
begin
  if v_muni is not null and v_muni !~ '^[0-9]{5}$' then v_muni := null; end if;
  if coalesce(length(v_clave), 0) < 20 or p_clave is distinct from v_clave then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_nombre = '' or v_entidad = '' then raise exception 'Escriba su nombre y el de la entidad' using errcode = '22023'; end if;
  if v_correo = '' and trim(v_tel) = '' then raise exception 'Deje un correo o un teléfono' using errcode = '22023'; end if;
  if v_correo <> '' and v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'El correo no es válido' using errcode = '22023'; end if;
  if coalesce((p ->> 'autoriza_datos')::boolean, false) is not true then
    raise exception 'Debe autorizar el tratamiento de datos' using errcode = '22023';
  end if;
  v_tel := trim(v_tel);
  if v_nit_base ~ '^[0-9]{5,15}$' then v_nit := v_nit_base || '-' || public.dv_nit(v_nit_base); end if;
  v_origen := nullif(concat_ws(' · ', nullif(v_campania, ''), nullif(v_fuente, ''), nullif(v_medio, '')), '');

  -- Freno contra abuso: 3 por correo o teléfono al día y 30 por hora en total.
  if (select count(*) from public.solicitudes_contacto
      where creado_en > now() - interval '1 day'
        and ((v_correo <> '' and correo = v_correo) or (v_tel <> '' and telefono = v_tel))) >= 3
     or (select count(*) from public.solicitudes_contacto where creado_en > now() - interval '1 hour') >= 30 then
    raise exception 'Recibimos varias solicitudes seguidas. Intente más tarde.' using errcode = '54000';
  end if;

  -- Entidad: por NIT y, si no, por nombre.
  if v_nit <> '' then
    select * into v_ent from public.entidades where nit <> '' and split_part(nit, '-', 1) = v_nit_base limit 1;
  end if;
  if v_ent.id is null then
    select * into v_ent from public.entidades where lower(nombre) = lower(v_entidad) order by creado_en limit 1;
  end if;

  -- Responsable: el de la oportunidad abierta de la entidad; si no, el de la entidad; si no tiene
  -- dueño, el reparto de Configuración (por departamento, por turnos o una persona fija).
  -- Así el turno solo avanza cuando de verdad se reparte algo.
  if v_ent.id is not null then
    select r.id into v_resp from public.oportunidades o join public.perfiles r on r.id = o.responsable_id and r.activo
    where o.entidad_id = v_ent.id and o.etapa not in ('ganada', 'perdida') order by o.creado_en desc limit 1;
    if v_resp is not null then
      v_motivo := 'oportunidad';
    else
      select r.id into v_resp from public.perfiles r where r.id = v_ent.responsable_id and r.activo;
      if v_resp is not null then v_motivo := 'entidad'; end if;
    end if;
  end if;
  if v_resp is null then
    select x.perfil, x.motivo into v_resp, v_motivo
    from public.elegir_responsable_solicitud(left(coalesce(v_ent.municipio_codigo, v_muni, ''), 2)) x;
  end if;

  if v_ent.id is null then
    v_nueva := true;
    insert into public.entidades (nombre, nit, ciudad, departamento, municipio_codigo, origen, estado, responsable_id, creado_por, notas)
    values (v_entidad, v_nit, v_ciudad, case when v_muni is not null then v_depto_nombre else '' end, v_muni,
            'web', 'prospecto', v_resp, null, 'Llegó por el formulario de contacto de la web.')
    returning * into v_ent;
  end if;

  -- Contacto: se reutiliza si ya existe con ese correo o teléfono.
  if not exists (select 1 from public.contactos c where c.entidad_id = v_ent.id
                 and ((v_correo <> '' and lower(c.correo) = v_correo) or (v_tel <> '' and c.telefono = v_tel))) then
    insert into public.contactos (entidad_id, nombre, cargo, correo, telefono, rol_compra, notas)
    values (v_ent.id, v_nombre, v_cargo, v_correo, v_tel, 'otro', 'Escribió por el formulario de contacto de la web.');
  end if;

  -- Oportunidad abierta de la entidad, o una nueva en Prospecto.
  select o.id into v_opp from public.oportunidades o
  where o.entidad_id = v_ent.id and o.etapa not in ('ganada', 'perdida') order by o.creado_en desc limit 1;
  if v_opp is null then
    insert into public.oportunidades (entidad_id, titulo, etapa, responsable_id)
    values (v_ent.id, 'Tableros PAIH', 'prospecto', v_resp) returning id into v_opp;
  end if;

  insert into public.eventos (oportunidad_id, tipo, detalle, autor_id)
  values (v_opp, 'nota', left('Solicitud de contacto desde la web de ' || v_nombre
          || case when v_cargo <> '' then ' (' || v_cargo || ')' else '' end
          || case when v_mensaje <> '' then ': ' || v_mensaje else '' end
          || case when v_origen is not null then E'\nLlegó por: ' || v_origen else '' end, 6000), null);

  insert into public.tareas (oportunidad_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
  values (v_opp, left('Responder la solicitud de contacto de ' || v_nombre, 300), 'llamada',
          (now() at time zone 'America/Bogota')::date, v_resp, null, true);

  insert into public.solicitudes_contacto
    (nombre, cargo, entidad, nit, ciudad, correo, telefono, mensaje, autoriza_datos, entidad_id, oportunidad_id, responsable_id,
     utm_source, utm_medium, utm_campaign, pagina, asignado_por)
  values (v_nombre, v_cargo, v_entidad, v_nit, v_ciudad, v_correo, v_tel, v_mensaje, true, v_ent.id, v_opp, v_resp,
          v_fuente, v_medio, v_campania, v_pagina, coalesce(v_motivo, ''))
  returning id into v_sol;

  perform public.encolar_aviso(v_resp, 'solicitud_contacto',
    'Nueva solicitud de contacto: ' || v_ent.nombre,
    v_nombre || case when v_cargo <> '' then ', ' || v_cargo else '' end || ', de ' || v_ent.nombre
      || case when v_nueva then ' (entidad nueva en el CRM)' else '' end
      || E', pidió que lo contacten desde la web.\n'
      || case when v_correo <> '' then E'\nCorreo: ' || v_correo else '' end
      || case when v_tel <> '' then E'\nTeléfono: ' || v_tel else '' end
      || case when v_ciudad <> '' then E'\nCiudad: ' || v_ciudad else '' end
      || case when v_mensaje <> '' then E'\n\nMensaje:\n' || v_mensaje else '' end
      || case when v_origen is not null then E'\n\nLlegó por: ' || v_origen else '' end
      || case v_motivo when 'departamento' then E'\n\nSe la asignó el reparto por departamento.'
                       when 'turno' then E'\n\nSe la asignó el reparto por turnos.' else '' end
      || E'\n\nQuedó una tarea para responderle hoy.');

  -- Respuesta automática al prospecto, a nombre del comercial que lo atenderá.
  select * into v_conf from public.configuracion where id = 1;
  select * into v_com from public.perfiles where id = v_resp;
  if v_correo <> '' and v_conf.avisos_activos and v_conf.respuesta_contacto
     and public.remitente_efectivo(v_conf.remitente_avisos) = trim(v_conf.remitente_avisos)
     and lower(v_conf.remitente_avisos) not like '%@resend.dev%' then
    insert into public.avisos (tipo, perfil_id, correo, asunto, texto, responder_a)
    values ('respuesta_contacto', null, v_correo,
      left(public.llenar_respuesta(v_conf.respuesta_asunto, v_nombre, v_ent.nombre, v_com), 200),
      left(public.llenar_respuesta(v_conf.respuesta_texto, v_nombre, v_ent.nombre, v_com), 6000),
      case when coalesce(v_com.correo, '') like '%@%' then v_com.correo end);
  end if;
  return v_sol;
end $$;
revoke execute on function public.registrar_solicitud_contacto(jsonb, text) from public, authenticated;
grant execute on function public.registrar_solicitud_contacto(jsonb, text) to anon;
