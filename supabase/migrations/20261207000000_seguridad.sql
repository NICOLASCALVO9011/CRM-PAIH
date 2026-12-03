-- Seguridad antes de publicar el CRM en internet.
--  1. Quien se registre sin invitación queda INACTIVO (no ve nada) aunque el registro abierto
--     de Supabase quede encendido por error. Solo las cuentas invitadas entran activas.
--  2. Solo el director o el administrador eliminan entidades y oportunidades (borrar una
--     oportunidad borra su historial y permitía saltarse la regla de que el embudo solo avanza).
--  3. Límites de tamaño en los textos y en la cotización, para que nadie llene la base de datos.
--  4. Las tarifas y la cotización solo aceptan números en las tarifas (evita que se cuele
--     código en el cotizador del director).
--  5. Las reglas de acceso evalúan «¿es miembro?» una vez por consulta y no una vez por fila.
--  6. Los usuarios anónimos no pueden ejecutar ninguna función.
--  7. «Ganada» exige una propuesta aceptada por el cliente.
--  8. El director no aprueba sus propias propuestas si hay otro aprobador activo.
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de las migraciones anteriores.

-- ---------------------------------------------------------------------------
-- 1. Perfil nuevo: activo solo si la cuenta llegó por invitación
-- ---------------------------------------------------------------------------
create or replace function public.crear_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_invitado boolean := new.invited_at is not null;
  v_primero boolean := not exists (select 1 from public.perfiles);
begin
  insert into public.perfiles (id, nombre, correo, rol, activo)
  values (
    new.id,
    -- El nombre queda vacío y el CRM lo pide la primera vez (ver 20261206000000_nombre_completo.sql).
    left(coalesce(trim(new.raw_user_meta_data ->> 'nombre'), ''), 150),
    coalesce(new.email, ''),
    -- El primer usuario invitado queda como administrador; los demás como comerciales.
    case when v_primero and v_invitado then 'admin'::public.rol_usuario else 'comercial'::public.rol_usuario end,
    v_invitado
  );
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 2 y 5. Reglas de acceso (RLS) con la verificación de miembro cacheada por consulta
-- ---------------------------------------------------------------------------
drop policy if exists perfiles_leer on public.perfiles;
create policy perfiles_leer on public.perfiles for select to authenticated
  using ((select public.es_miembro()) or id = (select auth.uid()));
drop policy if exists perfiles_admin on public.perfiles;
create policy perfiles_admin on public.perfiles for update to authenticated
  using ((select public.mi_rol()) = 'admin') with check ((select public.mi_rol()) = 'admin');

-- Entidades y oportunidades: el equipo lee, crea y edita; solo director o administrador elimina.
drop policy if exists entidades_todo on public.entidades;
create policy entidades_leer on public.entidades for select to authenticated using ((select public.es_miembro()));
create policy entidades_crear on public.entidades for insert to authenticated with check ((select public.es_miembro()));
create policy entidades_editar on public.entidades for update to authenticated
  using ((select public.es_miembro())) with check ((select public.es_miembro()));
create policy entidades_eliminar on public.entidades for delete to authenticated using ((select public.puede_aprobar()));

drop policy if exists oportunidades_todo on public.oportunidades;
create policy oportunidades_leer on public.oportunidades for select to authenticated using ((select public.es_miembro()));
create policy oportunidades_crear on public.oportunidades for insert to authenticated with check ((select public.es_miembro()));
create policy oportunidades_editar on public.oportunidades for update to authenticated
  using ((select public.es_miembro())) with check ((select public.es_miembro()));
create policy oportunidades_eliminar on public.oportunidades for delete to authenticated using ((select public.puede_aprobar()));

drop policy if exists contactos_todo on public.contactos;
create policy contactos_todo on public.contactos for all to authenticated
  using ((select public.es_miembro())) with check ((select public.es_miembro()));
drop policy if exists tareas_todo on public.tareas;
create policy tareas_todo on public.tareas for all to authenticated
  using ((select public.es_miembro())) with check ((select public.es_miembro()));

drop policy if exists eventos_leer on public.eventos;
create policy eventos_leer on public.eventos for select to authenticated using ((select public.es_miembro()));
drop policy if exists eventos_notas on public.eventos;
create policy eventos_notas on public.eventos for insert to authenticated
  with check ((select public.es_miembro()) and tipo = 'nota' and autor_id = (select auth.uid()));

drop policy if exists propuestas_leer on public.propuestas;
create policy propuestas_leer on public.propuestas for select to authenticated using ((select public.es_miembro()));
drop policy if exists versiones_leer on public.propuesta_versiones;
create policy versiones_leer on public.propuesta_versiones for select to authenticated using ((select public.es_miembro()));

drop policy if exists config_leer on public.configuracion;
create policy config_leer on public.configuracion for select to authenticated using ((select public.es_miembro()));
drop policy if exists config_editar on public.configuracion;
create policy config_editar on public.configuracion for update to authenticated
  using ((select public.puede_aprobar())) with check ((select public.puede_aprobar()));

-- ---------------------------------------------------------------------------
-- 3. Límites de tamaño. «not valid» respeta los datos que ya existen y aplica a todo lo nuevo.
-- ---------------------------------------------------------------------------
alter table public.entidades
  add constraint entidades_largos check (
    length(nombre) <= 200 and length(nit) <= 20 and length(ciudad) <= 100
    and length(departamento) <= 100 and length(notas) <= 5000 and sedes <= 500 and coalesce(camas, 0) <= 100000
  ) not valid;
alter table public.contactos
  add constraint contactos_largos check (
    length(nombre) <= 150 and length(cargo) <= 150 and length(correo) <= 254
    and length(telefono) <= 30 and length(notas) <= 5000
  ) not valid;
alter table public.oportunidades
  add constraint oportunidades_largos check (length(titulo) <= 200) not valid;
alter table public.eventos
  add constraint eventos_largos check (length(detalle) <= 6000) not valid;
alter table public.tareas
  add constraint tareas_largos check (length(titulo) <= 300 and length(resultado) <= 5000) not valid;
alter table public.perfiles
  add constraint perfiles_largos check (length(nombre) <= 150 and length(cargo) <= 150) not valid;

-- ---------------------------------------------------------------------------
-- 4. Tarifas: solo números (o vacío). La cotización completa, máximo 200 KB.
-- ---------------------------------------------------------------------------
create or replace function public.tarifas_validas(p jsonb)
returns boolean language sql immutable as $$
  select p is null or jsonb_typeof(p) = 'null' or (
    jsonb_typeof(p) = 'object'
    and not exists (select 1 from jsonb_each(p) where jsonb_typeof(value) not in ('number', 'null') or length(key) > 60)
  )
$$;

alter table public.configuracion
  add constraint configuracion_tarifas_validas
  check (public.tarifas_validas(tarifas) and octet_length(tarifas::text) <= 20000) not valid;
alter table public.propuestas
  add constraint propuestas_cotizacion_valida
  check (public.tarifas_validas(cotizacion -> 'rates') and octet_length(cotizacion::text) <= 200000
         and length(comentario) <= 2000 and length(paquete) <= 100) not valid;
alter table public.propuesta_versiones
  add constraint versiones_cotizacion_valida
  check (public.tarifas_validas(cotizacion -> 'rates') and octet_length(cotizacion::text) <= 200000
         and length(comentario) <= 2000) not valid;

-- Mensajes claros cuando la función de aprobación recibe algo fuera de lo normal.
create or replace function public.validar_cotizacion()
returns trigger language plpgsql set search_path = public as $$
begin
  if octet_length(new.cotizacion::text) > 200000 then
    raise exception 'La cotización es demasiado grande.' using errcode = '23514';
  end if;
  if not public.tarifas_validas(new.cotizacion -> 'rates') then
    raise exception 'Las tarifas de la cotización deben ser números.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists propuesta_validar on public.propuestas;
create trigger propuesta_validar before insert or update of cotizacion on public.propuestas
  for each row execute function public.validar_cotizacion();

-- ---------------------------------------------------------------------------
-- 7. «Ganada» solo con una propuesta aceptada por el cliente.
--    Excepciones: la corrección del director con motivo (corregir_etapa), el SQL Editor y el
--    director o administrador al CREAR una oportunidad ya ganada (cargar clientes antiguos).
-- ---------------------------------------------------------------------------
create or replace function public.validar_ganada()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.etapa <> 'ganada' or (tg_op = 'UPDATE' and old.etapa = 'ganada') then
    return new;
  end if;
  if auth.uid() is null or coalesce(current_setting('paih.correccion_etapa', true), '') = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if public.puede_aprobar() then return new; end if;
    raise exception 'Solo el director comercial puede crear una oportunidad ya ganada.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.propuestas p where p.oportunidad_id = new.id and p.estado_cliente = 'aceptada') then
    raise exception 'Para marcarla como ganada, registre primero la propuesta aceptada por el cliente (Propuestas › Aceptada).'
      using errcode = '23514', hint = 'sin_propuesta_aceptada';
  end if;
  return new;
end $$;

drop trigger if exists oportunidad_ganada on public.oportunidades;
create trigger oportunidad_ganada
  before insert or update of etapa on public.oportunidades
  for each row execute function public.validar_ganada();

-- ---------------------------------------------------------------------------
-- 8. Nadie aprueba su propia propuesta, salvo que sea el único director o administrador activo.
-- ---------------------------------------------------------------------------
create or replace function public.validar_aprobador()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null or old.estado <> 'pendiente' or new.estado <> 'aprobada'
     or old.enviada_por is distinct from auth.uid() then
    return new;
  end if;
  if exists (select 1 from public.perfiles where activo and rol in ('director', 'admin') and id <> auth.uid()) then
    raise exception 'Usted elaboró esta propuesta: debe aprobarla otro director o administrador.' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists propuesta_aprobador on public.propuestas;
create trigger propuesta_aprobador
  before update of estado on public.propuestas
  for each row execute function public.validar_aprobador();

-- ---------------------------------------------------------------------------
-- 6. Funciones: nada para anónimos
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from anon, public;
grant execute on function
  public.mi_rol(), public.es_miembro(), public.puede_aprobar(), public.prob_por_etapa(text), public.etiqueta_etapa(text),
  public.orden_etapa(text), public.dv_nit(text), public.tarifas_validas(jsonb),
  public.enviar_propuesta(uuid, uuid, jsonb, jsonb), public.revisar_propuesta(uuid, boolean, text),
  public.estado_cliente_propuesta(uuid, text), public.revisar_inactividad(), public.actualizar_mi_perfil(text, text),
  public.corregir_etapa(uuid, text, text, text)
  to authenticated;
-- Las funciones que se creen después tampoco quedan abiertas a anónimos.
alter default privileges in schema public revoke execute on functions from anon, public;
