-- Revisión automática de funciones SQL, permisos e inyección. Correr con 20270220000000_endurecer_permisos.sql aplicada.
-- Falla si alguien agrega más adelante una función peligrosa o abierta al público sin querer.
\set ON_ERROR_STOP on
reset role;
do $$
declare
  v_publicas constant text[] := array['registrar_solicitud_contacto(jsonb,text)', 'propuesta_publica(text,boolean)',
    'propuesta_aceptar(text,text,text,boolean)', 'propuesta_preguntar(text,text,text)', 'propuesta_rechazar(text,text,text,text,text)',
    'whatsapp_verificar_suscripcion(text)', 'registrar_whatsapp_webhook(text,text)', 'registrar_zernio_webhook(text,text)', 'identidad_publica()',
    'agente_servidor(text,text,jsonb)'];
  v text;
begin
  -- 1. No hay procedimientos almacenados (CREATE PROCEDURE).
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'p') then
    raise exception 'FALLA: hay procedimientos almacenados en public';
  end if;
  -- 2. Toda función SECURITY DEFINER fija search_path (evita que la engañen con tablas falsas).
  select string_agg(proname, ', ') into v from pg_proc
   where pronamespace = 'public'::regnamespace and prosecdef
     and not exists (select 1 from unnest(coalesce(proconfig, '{}')) c where c like 'search_path=%');
  if v is not null then raise exception 'FALLA: SECURITY DEFINER sin search_path: %', v; end if;
  -- 3. El visitante anónimo solo ejecuta las 10 funciones públicas a propósito.
  select string_agg(p.oid::regprocedure::text, ', ') into v from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
     and not (p.oid::regprocedure::text = any (v_publicas));
  if v is not null then raise exception 'FALLA: anon puede ejecutar: %', v; end if;
  -- 4. Ninguna función queda abierta a PUBLIC.
  select string_agg(p.oid::regprocedure::text, ', ') into v from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and (p.proacl is null or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0));
  if v is not null then raise exception 'FALLA: abiertas a PUBLIC: %', v; end if;
  -- 5. SQL dinámico (EXECUTE) solo en las 2 funciones de diagnóstico, que usan texto fijo (sin datos del usuario).
  select string_agg(proname, ', ') into v from pg_proc
   where pronamespace = 'public'::regnamespace and prosrc ~* '\mexecute\M'
     and proname not in ('estado_avisos', 'estado_whatsapp');
  if v is not null then raise exception 'FALLA: SQL dinámico nuevo en: % (revisar que use format con %%I/%%L)', v; end if;
  -- 6. anon no toca tablas ni vistas directamente.
  select string_agg(relname, ', ') into v from pg_class c
   where relnamespace = 'public'::regnamespace and relkind in ('r', 'v', 'm')
     and has_table_privilege('anon', c.oid, 'select,insert,update,delete');
  if v is not null then raise exception 'FALLA: anon tiene acceso directo a: %', v; end if;
  -- 7. Toda tabla tiene RLS.
  select string_agg(relname, ', ') into v from pg_class
   where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity;
  if v is not null then raise exception 'FALLA: tablas sin RLS: %', v; end if;
  raise notice 'OK: sin procedimientos, search_path fijo, anon solo en 10 funciones, sin SQL dinámico con datos';
end $$;

-- Intento de inyección por los parámetros: el texto viaja como dato, nunca como SQL.
set role anon;
do $$
begin
  perform public.propuesta_publica($t$x'; drop table public.entidades; --$t$, false);
exception when others then null;
end $$;
reset role;
do $$ begin
  if to_regclass('public.entidades') is null then raise exception 'FALLA: inyección borró entidades'; end if;
end $$;
-- anon no puede llamar funciones internas ni leer tablas.
set role anon;
do $$ begin
  begin perform public.permisos_validos(); raise exception 'FALLA: anon ejecutó permisos_validos';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.avisos limit 1; raise exception 'FALLA: anon leyó avisos';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
\echo ENDURECER PERMISOS OK
