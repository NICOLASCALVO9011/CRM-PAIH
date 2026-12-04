-- Pruebas del diagnóstico de avisos y del remitente. Correr después de avisos.sql.
\set ON_ERROR_STOP on
reset role;

-- 1. Remitente: un Gmail se cambia por el de Resend y las respuestas van al Gmail; un dominio propio se respeta.
do $$ begin
  if remitente_efectivo('NICO.CALVO9011@GMAIL.COM') <> 'CRM PAIH <onboarding@resend.dev>' then raise exception 'FALLA: gmail'; end if;
  if responder_a('NICO.CALVO9011@GMAIL.COM') <> 'nico.calvo9011@gmail.com' then raise exception 'FALLA: responder a'; end if;
  if remitente_efectivo('PAIH <avisos@paih.co>') <> 'PAIH <avisos@paih.co>' then raise exception 'FALLA: dominio propio'; end if;
  if responder_a('PAIH <avisos@paih.co>') is not null then raise exception 'FALLA: responder a con dominio propio'; end if;
  if remitente_efectivo('') <> 'CRM PAIH <onboarding@resend.dev>' then raise exception 'FALLA: vacío'; end if;
  if remitente_efectivo('CRM PAIH <onboarding@resend.dev>') <> 'CRM PAIH <onboarding@resend.dev>' then raise exception 'FALLA: resend'; end if;
  raise notice 'OK: remitente efectivo';
end $$;

-- 2. procesar_avisos envía con el remitente de Resend y reply_to cuando el remitente es un Gmail.
update configuracion set remitente_avisos = 'NICO.CALVO9011@GMAIL.COM' where id = 1;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select probar_aviso();
do $$ begin
  if (select (estado_avisos() ->> 'pendientes')::int) < 1 then raise exception 'FALLA: diagnóstico sin pendientes'; end if;
  if (estado_avisos() ->> 'clave_resend')::boolean is not true then raise exception 'FALLA: no ve la clave'; end if;
  if (estado_avisos() ->> 'remitente_cambiado')::boolean is not true then raise exception 'FALLA: remitente cambiado'; end if;
  if procesar_avisos_ahora() < 1 then raise exception 'FALLA: enviar ahora no envió'; end if;
  raise notice 'OK: el director ve el diagnóstico y envía ahora';
end $$;
reset role;
do $$ declare b jsonb; begin
  select body into b from net.enviados order by id desc limit 1;
  if b ->> 'from' <> 'CRM PAIH <onboarding@resend.dev>' or b ->> 'reply_to' <> 'nico.calvo9011@gmail.com' then raise exception 'FALLA: cuerpo %', b; end if;
  raise notice 'OK: sale desde onboarding@resend.dev con respuesta al Gmail';
end $$;

-- 3. El comercial no ve el diagnóstico ni envía.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform estado_avisos(); raise exception 'FALLA: comercial ve diagnóstico';
exception when insufficient_privilege then raise notice 'OK: comercial no ve el diagnóstico'; end $$;
do $$ begin perform procesar_avisos_ahora(); raise exception 'FALLA: comercial envía';
exception when insufficient_privilege then raise notice 'OK: comercial no envía la cola'; end $$;
reset role;
set role anon;
do $$ begin perform procesar_avisos_ahora(); raise exception 'FALLA: anónimo envía';
exception when insufficient_privilege then raise notice 'OK: anónimo no envía la cola'; end $$;
reset role;
do $$ begin raise notice 'DIAGNOSTICO OK'; end $$;
