-- Avisos que se quedan «En cola»: diagnóstico y remitente seguro.
-- Ejecutar después de 20261213000000_comite_compra.sql.
--
--  1. remitente_efectivo(): Resend solo envía desde un dominio verificado. Si el remitente de
--     Configuración es un Gmail, Hotmail, Outlook, Yahoo o iCloud (o no es un correo válido), los
--     correos salen desde «CRM PAIH <onboarding@resend.dev>» y las respuestas llegan a ese correo.
--  2. procesar_avisos() usa ese remitente.
--  3. estado_avisos(): el director o el administrador ve en Configuración qué falta (clave de Resend,
--     extensiones, tarea programada) y cuándo corrió por última vez.
--  4. procesar_avisos_ahora(): botón «Enviar ahora» en Configuración, sin esperar el minuto.

-- ---------------------------------------------------------------------------
-- 1. Remitente que Resend acepta
-- ---------------------------------------------------------------------------
create or replace function public.remitente_efectivo(p_remitente text)
returns text language sql immutable set search_path = public as $$
  select case
    when v_correo !~ '^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$'
      or split_part(v_correo, '@', 2) in ('gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.es', 'outlook.com',
                                          'outlook.es', 'live.com', 'yahoo.com', 'yahoo.es', 'icloud.com', 'me.com')
      then 'CRM PAIH <onboarding@resend.dev>'
    else trim(p_remitente)
  end
  from (select lower(trim(coalesce(substring(p_remitente from '<([^>]+)>'), p_remitente, ''))) as v_correo) t
$$;

-- Correo para las respuestas cuando se usó el remitente de Resend en lugar de un Gmail.
create or replace function public.responder_a(p_remitente text)
returns text language sql immutable set search_path = public as $$
  select case when public.remitente_efectivo(p_remitente) <> trim(coalesce(p_remitente, ''))
              and v_correo ~ '^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$' then v_correo end
  from (select lower(trim(coalesce(substring(p_remitente from '<([^>]+)>'), p_remitente, ''))) as v_correo) t
$$;

-- ---------------------------------------------------------------------------
-- 2. Envío con el remitente efectivo (igual a la versión anterior en lo demás)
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
                                 'subject', v_av.asunto, 'text', v_av.texto, 'reply_to', v_responder)),
      headers := jsonb_build_object('Authorization', 'Bearer ' || v_clave, 'Content-Type', 'application/json'),
      timeout_milliseconds := 10000);
    update public.avisos set estado = 'enviando', request_id = v_req, intentos = intentos + 1 where id = v_av.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Diagnóstico para Configuración
-- ---------------------------------------------------------------------------
create or replace function public.estado_avisos()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_cron boolean := exists (select 1 from pg_extension where extname = 'pg_cron');
  v_net boolean := exists (select 1 from pg_extension where extname = 'pg_net');
  v_tarea boolean := false;
  v_ultima jsonb;
  v_conf text;
begin
  if not public.puede_aprobar() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if v_cron then
    execute $q$select exists (select 1 from cron.job where jobname = 'paih-avisos' and active)$q$ into v_tarea;
    begin
      execute $q$select jsonb_build_object('inicio', d.start_time, 'estado', d.status, 'mensaje', left(coalesce(d.return_message, ''), 300))
                 from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                 where j.jobname = 'paih-avisos' order by d.start_time desc limit 1$q$ into v_ultima;
    exception when others then v_ultima := null;
    end;
  end if;
  select remitente_avisos into v_conf from public.configuracion where id = 1;
  return jsonb_build_object(
    'clave_resend', exists (select 1 from vault.decrypted_secrets where name = 'resend_api_key' and coalesce(decrypted_secret, '') <> ''),
    'clave_contacto', exists (select 1 from vault.decrypted_secrets where name = 'contacto_clave' and length(coalesce(decrypted_secret, '')) >= 20),
    'pg_net', v_net,
    'pg_cron', v_cron,
    'tarea_programada', v_tarea,
    'ultima_ejecucion', v_ultima,
    'remitente', public.remitente_efectivo(v_conf),
    'remitente_cambiado', public.remitente_efectivo(v_conf) <> trim(coalesce(v_conf, '')),
    'pendientes', (select count(*) from public.avisos where estado in ('pendiente', 'enviando')));
end $$;

-- ---------------------------------------------------------------------------
-- 4. «Enviar ahora» desde Configuración
-- ---------------------------------------------------------------------------
create or replace function public.procesar_avisos_ahora()
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.puede_aprobar() then raise exception 'No autorizado' using errcode = '42501'; end if;
  return public.procesar_avisos();
end $$;

revoke execute on function public.procesar_avisos() from public, anon, authenticated;
revoke execute on function public.estado_avisos(), public.procesar_avisos_ahora() from public, anon;
grant execute on function public.estado_avisos(), public.procesar_avisos_ahora() to authenticated;
grant execute on function public.remitente_efectivo(text), public.responder_a(text) to authenticated;

-- La tarea programada, por si no quedó creada al ejecutar 20261208000000_avisos.sql.
do $$
declare v_hay boolean;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$select exists (select 1 from cron.job where jobname = 'paih-avisos')$q$ into v_hay;
    if not v_hay then
      execute $q$select cron.schedule('paih-avisos', '* * * * *', 'select public.procesar_avisos()')$q$;
    end if;
  end if;
end $$;
