-- Formulario de contacto de la web (mejora «Formulario de contacto»):
--  1. Respuesta automática al prospecto con el siguiente paso, a nombre del comercial que lo atiende
--     (las respuestas le llegan a él). El texto se edita en Configuración. Solo sale cuando el remitente de
--     los avisos es un correo de dominio propio verificado en Resend (con el remitente de prueba de Resend
--     no se puede escribir a personas de fuera).
--  2. Guarda de qué campaña, fuente o página llegó cada solicitud (parámetros utm_* del enlace).
--  3. Vista solicitudes_por_origen para el informe.
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de 20261226000000_entidades_momentos_compra.sql.

-- ---------------------------------------------------------------------------
-- 1. Datos nuevos
-- ---------------------------------------------------------------------------
alter table public.solicitudes_contacto
  add column if not exists utm_source text not null default '' check (length(utm_source) <= 100),
  add column if not exists utm_medium text not null default '' check (length(utm_medium) <= 100),
  add column if not exists utm_campaign text not null default '' check (length(utm_campaign) <= 100),
  add column if not exists pagina text not null default '' check (length(pagina) <= 300);

alter table public.avisos
  add column if not exists responder_a text check (responder_a is null or length(responder_a) <= 254);

alter table public.avisos drop constraint if exists avisos_tipo_check;
alter table public.avisos add constraint avisos_tipo_check check (tipo in (
  'solicitud_contacto', 'prueba', 'resumen_diario', 'propuesta_por_aprobar', 'propuesta_revisada',
  'oportunidad_quieta', 'propuesta_sin_respuesta', 'propuesta_por_vencer', 'renovacion', 'respuesta_contacto'));

alter table public.configuracion
  add column if not exists respuesta_contacto boolean not null default true,
  add column if not exists respuesta_asunto text not null default 'Recibimos su solicitud · PAIH'
    check (length(respuesta_asunto) between 1 and 200),
  add column if not exists respuesta_texto text not null default
'Hola, {{nombre}}:

Gracias por escribirnos. Recibimos su solicitud para {{entidad}}.

Soy {{comercial}}, {{comercial_cargo}} de PAIH, y le voy a acompañar. En el próximo día hábil le llamo para agendar una demostración de 30 minutos con los tableros de una entidad como la suya: facturación, glosas, cartera, ocupación y productividad.

Si prefiere escoger la hora, responda este correo con dos o tres opciones que le sirvan.

Cordialmente,
{{comercial}}
{{comercial_cargo}} · PAIH
{{comercial_correo}}'
    check (length(respuesta_texto) between 1 and 4000);

-- Reemplaza las variables del texto de respuesta.
create or replace function public.llenar_respuesta(p_texto text, p_nombre text, p_entidad text, p_com public.perfiles)
returns text language sql stable set search_path = public as $$
  select replace(replace(replace(replace(replace(p_texto,
    '{{nombre}}', split_part(trim(p_nombre), ' ', 1)),
    '{{entidad}}', p_entidad),
    '{{comercial_cargo}}', coalesce(nullif(trim(p_com.cargo), ''), 'asesor comercial')),
    '{{comercial_correo}}', coalesce(p_com.correo, '')),
    '{{comercial}}', coalesce(nullif(trim(p_com.nombre), ''), 'El equipo comercial'))
$$;

-- ---------------------------------------------------------------------------
-- 2. Registrar la solicitud: igual que en 20261208000000_avisos.sql, más el origen y la respuesta.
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
begin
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

  -- Responsable: el de la entidad; si no tiene, el de Configuración; si no, el primer administrador.
  v_resp := coalesce(
    (select r.id from public.perfiles r where r.id = v_ent.responsable_id and r.activo),
    (select r.id from public.perfiles r join public.configuracion c on c.responsable_solicitudes = r.id where c.id = 1 and r.activo),
    (select r.id from public.perfiles r where r.activo and r.rol = 'admin' order by r.creado_en limit 1));

  if v_ent.id is null then
    v_nueva := true;
    insert into public.entidades (nombre, nit, ciudad, origen, estado, responsable_id, creado_por, notas)
    values (v_entidad, v_nit, v_ciudad, 'web', 'prospecto', v_resp, null, 'Llegó por el formulario de contacto de la web.')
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
  else
    select coalesce((select r.id from public.perfiles r join public.oportunidades o on o.responsable_id = r.id
                     where o.id = v_opp and r.activo), v_resp) into v_resp;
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
     utm_source, utm_medium, utm_campaign, pagina)
  values (v_nombre, v_cargo, v_entidad, v_nit, v_ciudad, v_correo, v_tel, v_mensaje, true, v_ent.id, v_opp, v_resp,
          v_fuente, v_medio, v_campania, v_pagina)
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

-- ---------------------------------------------------------------------------
-- 3. Envío: igual que en 20261214000000_avisos_diagnostico.sql; la respuesta al prospecto
--    va con «responder a» el correo del comercial.
-- ---------------------------------------------------------------------------
create or replace function public.procesar_avisos()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_clave text;
  v_conf text;
  v_remitente text;
  v_responder text;
  v_av public.avisos;
  v_req bigint;
  v_n integer := 0;
begin
  -- 1. Revisa la respuesta de los que ya salieron.
  update public.avisos a set
    estado = case when r.status_code between 200 and 299 then 'enviado'
                  when a.intentos >= 3 then 'error' else 'pendiente' end,
    enviado_en = case when r.status_code between 200 and 299 then now() else null end,
    error = case when r.status_code between 200 and 299 then ''
                 else left(coalesce(r.status_code::text, '') || ' ' || coalesce(r.error_msg, '') || ' ' || coalesce(r.content, ''), 500) end
  from net._http_response r
  where a.estado = 'enviando' and r.id = a.request_id;
  update public.avisos set estado = case when intentos >= 3 then 'error' else 'pendiente' end,
    error = 'Sin respuesta del servicio de correo'
  where estado = 'enviando' and creado_en < now() - interval '10 minutes'
    and not exists (select 1 from net._http_response r where r.id = request_id);

  select decrypted_secret into v_clave from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
  if coalesce(v_clave, '') = '' then return 0; end if;
  select remitente_avisos into v_conf from public.configuracion where id = 1;
  v_remitente := public.remitente_efectivo(v_conf);
  v_responder := public.responder_a(v_conf);

  update public.avisos set estado = 'error', error = 'Vencido sin enviar'
  where estado = 'pendiente' and creado_en < now() - interval '3 days';
  for v_av in select * from public.avisos where estado = 'pendiente' order by creado_en limit 20 for update skip locked loop
    v_req := net.http_post(
      url := 'https://api.resend.com/emails',
      body := jsonb_strip_nulls(jsonb_build_object('from', v_remitente, 'to', jsonb_build_array(v_av.correo),
                                 'subject', v_av.asunto, 'text', v_av.texto, 'reply_to', coalesce(v_av.responder_a, v_responder))),
      headers := jsonb_build_object('Authorization', 'Bearer ' || v_clave, 'Content-Type', 'application/json'),
      timeout_milliseconds := 10000);
    update public.avisos set estado = 'enviando', request_id = v_req, intentos = intentos + 1 where id = v_av.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Solicitudes por origen (para Informes)
-- ---------------------------------------------------------------------------
create or replace view public.solicitudes_por_origen
with (security_invoker = true) as
select s.id, s.creado_en, s.entidad, s.entidad_id, s.oportunidad_id, s.responsable_id,
       coalesce(nullif(s.utm_campaign, ''), 'Sin campaña') as campania,
       coalesce(nullif(s.utm_source, ''), case when s.pagina <> '' then 'Página de la web' else 'Directo' end) as fuente,
       s.utm_medium as medio,
       o.etapa
from public.solicitudes_contacto s
left join public.oportunidades o on o.id = s.oportunidad_id;

grant select on public.solicitudes_por_origen to authenticated;
revoke all on public.solicitudes_por_origen from anon;

revoke execute on function public.registrar_solicitud_contacto(jsonb, text) from public, authenticated;
grant execute on function public.registrar_solicitud_contacto(jsonb, text) to anon;
revoke execute on function public.procesar_avisos() from public, anon, authenticated;
revoke execute on function public.llenar_respuesta(text, text, text, public.perfiles) from public, anon, authenticated;
