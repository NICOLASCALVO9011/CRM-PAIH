-- Avisos automáticos y solicitudes de contacto desde la web.
--  1. Solicitud de contacto: el formulario público /contacto llega al servidor de Cloudflare
--     (functions/api/contacto.ts), que la registra con registrar_solicitud_contacto() usando una
--     clave del formulario (guardada en el Vault y en Cloudflare). Sin esa clave nadie puede
--     llamarla, y la clave solo sirve para registrar solicitudes. Se crea o
--     reutiliza la entidad, el contacto y la oportunidad, una tarea para responder hoy y un aviso.
--  2. Cola de avisos: cada aviso queda en la tabla «avisos» y procesar_avisos() lo envía por correo
--     con Resend cada minuto. Más adelante el mismo aviso podrá salir por WhatsApp.
--  3. La clave de Resend se guarda en el Vault de Supabase (nunca en el código ni en la página).
-- La clave service_role de Supabase no se usa en ningún lado.
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de 20261207000000_seguridad.sql.

-- ---------------------------------------------------------------------------
-- Extensiones: pg_net (llamadas HTTP desde la base) y pg_cron (tareas programadas).
-- En un Postgres sin ellas (pruebas locales) se omiten.
-- ---------------------------------------------------------------------------
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Configuración de avisos (la edita el director o el administrador en Configuración)
-- ---------------------------------------------------------------------------
alter table public.configuracion
  add column if not exists responsable_solicitudes uuid references public.perfiles (id) on delete set null,
  add column if not exists avisos_activos boolean not null default true,
  add column if not exists remitente_avisos text not null default 'CRM PAIH <onboarding@resend.dev>',
  add column if not exists url_crm text not null default '';
alter table public.configuracion
  add constraint configuracion_avisos_largos check (
    length(remitente_avisos) <= 200 and length(url_crm) <= 200
    and (url_crm = '' or url_crm ~ '^https://[^\s<>"]+$')
  ) not valid;

-- ---------------------------------------------------------------------------
-- Solicitudes de contacto recibidas desde la web
-- ---------------------------------------------------------------------------
create table public.solicitudes_contacto (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(trim(nombre)) between 1 and 150),
  cargo text not null default '' check (length(cargo) <= 150),
  entidad text not null check (length(trim(entidad)) between 1 and 200),
  nit text not null default '' check (length(nit) <= 20),
  ciudad text not null default '' check (length(ciudad) <= 100),
  correo text not null default '' check (length(correo) <= 254),
  telefono text not null default '' check (length(telefono) <= 30),
  mensaje text not null default '' check (length(mensaje) <= 2000),
  autoriza_datos boolean not null check (autoriza_datos),
  entidad_id uuid references public.entidades (id) on delete set null,
  oportunidad_id uuid references public.oportunidades (id) on delete set null,
  responsable_id uuid references public.perfiles (id) on delete set null,
  creado_en timestamptz not null default now(),
  check (correo <> '' or telefono <> '')
);
create index solicitudes_creado_idx on public.solicitudes_contacto (creado_en desc);

alter table public.solicitudes_contacto enable row level security;
create policy solicitudes_leer on public.solicitudes_contacto for select to authenticated
  using ((select public.es_miembro()));

-- ---------------------------------------------------------------------------
-- Cola de avisos
-- ---------------------------------------------------------------------------
create table public.avisos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('solicitud_contacto', 'prueba')),
  perfil_id uuid references public.perfiles (id) on delete set null,
  correo text not null check (length(correo) between 3 and 254),
  asunto text not null check (length(asunto) <= 200),
  texto text not null check (length(texto) <= 6000),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'enviando', 'enviado', 'error')),
  intentos integer not null default 0,
  request_id bigint,
  error text not null default '',
  creado_en timestamptz not null default now(),
  enviado_en timestamptz
);
create index avisos_por_enviar_idx on public.avisos (creado_en) where estado in ('pendiente', 'enviando');

-- Solo el director o el administrador ven la cola (para revisar si algo falló). Nadie la edita por la API.
alter table public.avisos enable row level security;
create policy avisos_leer on public.avisos for select to authenticated using ((select public.puede_aprobar()));

-- Encola un aviso para una persona del equipo (si está activa y tiene correo).
create or replace function public.encolar_aviso(p_perfil uuid, p_tipo text, p_asunto text, p_texto text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_url text;
begin
  if not coalesce((select avisos_activos from public.configuracion where id = 1), true) then return; end if;
  select url_crm into v_url from public.configuracion where id = 1;
  insert into public.avisos (tipo, perfil_id, correo, asunto, texto)
  select p_tipo, p.id, p.correo, left(p_asunto, 200),
         left(p_texto || case when coalesce(v_url, '') <> '' then E'\n\nAbrir el CRM: ' || v_url else '' end
              || E'\n\n— Aviso automático del CRM PAIH', 6000)
  from public.perfiles p
  where p.id = p_perfil and p.activo and p.correo like '%@%';
end $$;

-- ---------------------------------------------------------------------------
-- Registrar una solicitud de contacto (solo con la clave del formulario, que tiene el servidor)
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
          || case when v_mensaje <> '' then ': ' || v_mensaje else '' end, 6000), null);

  insert into public.tareas (oportunidad_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
  values (v_opp, left('Responder la solicitud de contacto de ' || v_nombre, 300), 'llamada',
          (now() at time zone 'America/Bogota')::date, v_resp, null, true);

  insert into public.solicitudes_contacto
    (nombre, cargo, entidad, nit, ciudad, correo, telefono, mensaje, autoriza_datos, entidad_id, oportunidad_id, responsable_id)
  values (v_nombre, v_cargo, v_entidad, v_nit, v_ciudad, v_correo, v_tel, v_mensaje, true, v_ent.id, v_opp, v_resp)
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
      || E'\n\nQuedó una tarea para responderle hoy.');
  return v_sol;
end $$;

-- ---------------------------------------------------------------------------
-- Envío de los avisos por correo (Resend). Lo ejecuta pg_cron cada minuto.
-- ---------------------------------------------------------------------------
create or replace function public.procesar_avisos()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_clave text;
  v_remitente text;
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
  -- Sin respuesta en 10 minutos: se reintenta.
  update public.avisos set estado = case when intentos >= 3 then 'error' else 'pendiente' end,
    error = 'Sin respuesta del servicio de correo'
  where estado = 'enviando' and creado_en < now() - interval '10 minutes'
    and not exists (select 1 from net._http_response r where r.id = request_id);

  select decrypted_secret into v_clave from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
  if coalesce(v_clave, '') = '' then return 0; end if;   -- Sin clave: los avisos esperan en la cola.
  select remitente_avisos into v_remitente from public.configuracion where id = 1;

  -- 2. Envía los pendientes (hasta 20 por minuto; los de más de 3 días se descartan).
  update public.avisos set estado = 'error', error = 'Vencido sin enviar'
  where estado = 'pendiente' and creado_en < now() - interval '3 days';
  for v_av in select * from public.avisos where estado = 'pendiente' order by creado_en limit 20 for update skip locked loop
    v_req := net.http_post(
      url := 'https://api.resend.com/emails',
      body := jsonb_build_object('from', v_remitente, 'to', jsonb_build_array(v_av.correo),
                                 'subject', v_av.asunto, 'text', v_av.texto),
      headers := jsonb_build_object('Authorization', 'Bearer ' || v_clave, 'Content-Type', 'application/json'),
      timeout_milliseconds := 10000);
    update public.avisos set estado = 'enviando', request_id = v_req, intentos = intentos + 1 where id = v_av.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Correo de prueba para quien está en Configuración (director o administrador).
create or replace function public.probar_aviso()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.puede_aprobar() then raise exception 'No autorizado' using errcode = '42501'; end if;
  perform public.encolar_aviso(auth.uid(), 'prueba', 'Prueba de avisos del CRM PAIH',
    'Si le llegó este correo, los avisos del CRM están funcionando.');
end $$;

-- ---------------------------------------------------------------------------
-- Permisos. registrar_solicitud_contacto la puede llamar el formulario (anónimo), pero la función
-- rechaza todo lo que no traiga la clave del formulario. Lo demás no queda abierto a anónimos.
-- ---------------------------------------------------------------------------
revoke execute on function public.encolar_aviso(uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public.registrar_solicitud_contacto(jsonb, text) from public, authenticated;
grant execute on function public.registrar_solicitud_contacto(jsonb, text) to anon;
revoke execute on function public.procesar_avisos() from public, anon, authenticated;
revoke execute on function public.probar_aviso() from public, anon;
grant execute on function public.probar_aviso() to authenticated;

-- ---------------------------------------------------------------------------
-- Programación: procesar_avisos() cada minuto.
-- ---------------------------------------------------------------------------
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'paih-avisos';
    perform cron.schedule('paih-avisos', '* * * * *', 'select public.procesar_avisos()');
  end if;
end $$;
