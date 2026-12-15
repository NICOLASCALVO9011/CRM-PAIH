-- Endurecer permisos de funciones y tablas (revisión de funciones SQL e inyección, dic-2026).
-- Correr después de 20270215000000_whatsapp.sql. No crea ni borra funciones: solo ajusta quién puede llamarlas.
--
-- Qué corrige:
--   Postgres deja que cualquiera (PUBLIC) ejecute una función nueva. La migración de seguridad intentó apagar eso
--   con «alter default privileges in schema public ... from public», pero Postgres no permite quitar ese permiso
--   por esquema, así que las funciones creadas después quedaron ejecutables por el visitante anónimo (anon).
--   Ninguna era peligrosa (son disparadores o validaciones que no leen datos sin sesión), pero se cierran.
--   1. Toda función de public deja de ser ejecutable por PUBLIC y por anon, salvo las 7 públicas a propósito.
--      Quien entra con sesión (authenticated) conserva exactamente lo que ya podía ejecutar.
--   2. Las funciones nuevas siguen naciendo con PUBLIC (Postgres no deja cambiarlo solo para este esquema sin tocar
--      las extensiones), así que cada migración nueva debe cerrar sus funciones con «revoke ... from public, anon».
--      La prueba supabase/tests/endurecer_permisos.sql falla si alguna queda abierta.
--   3. anon pierde los permisos directos sobre tablas y vistas (ya estaba bloqueado por RLS; ahora doble candado).

do $$
declare
  f record;
  v_publicas constant text[] := array[
    'registrar_solicitud_contacto(jsonb,text)',      -- formulario web de contacto (/api/contacto)
    'propuesta_publica(text,boolean)',               -- enlace privado de la propuesta (/propuesta/<token>)
    'propuesta_aceptar(text,text,text,boolean)',
    'propuesta_preguntar(text,text,text)',
    'whatsapp_verificar_suscripcion(text)',          -- webhooks de WhatsApp (firma HMAC comprobada en la base)
    'registrar_whatsapp_webhook(text,text)',
    'registrar_zernio_webhook(text,text)'];
begin
  for f in select p.oid, p.oid::regprocedure::text as firma
           from pg_proc p where p.pronamespace = 'public'::regnamespace loop
    -- Si quien tiene sesión ya podía ejecutarla (aunque fuera vía PUBLIC), se le deja explícito.
    if has_function_privilege('authenticated', f.oid, 'execute') then
      execute format('grant execute on function %s to authenticated', f.firma);
    end if;
    execute format('revoke execute on function %s from public', f.firma);
    if not (f.firma = any (v_publicas)) then
      execute format('revoke execute on function %s from anon', f.firma);
    end if;
  end loop;
end $$;

-- Funciones nuevas: sin anon (por esquema sí se puede). En Supabase, authenticated sigue recibiendo permiso como hasta ahora.
alter default privileges in schema public revoke execute on functions from anon;

-- Tablas y vistas: el visitante anónimo no las toca directamente (todo lo público pasa por las 7 funciones).
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
