-- WhatsApp en el CRM (WhatsApp Cloud API de Meta).
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de 20270205000000_auditoria.sql
-- (y después de 20270210000000_asistente_ia.sql si ya la tiene).
--
--  1. Avisos al equipo: cada aviso que hoy llega por correo también llega por WhatsApp a quien lo
--     active en Configuración › Mi perfil (con una plantilla aprobada por Meta).
--  2. Mensajes a clientes: desde la oportunidad se envía una plantilla aprobada al contacto que autorizó
--     recibir WhatsApp. Cuando el cliente responde, se conversa con texto libre durante 24 horas.
--  3. Mensajes que llegan: Meta los entrega en /api/whatsapp (Cloudflare), que los pasa a la base con su
--     firma. Se guardan en la conversación, se ligan al contacto por su número y avisan al responsable.
--  Proveedor: Meta directo (Cloud API) o Zernio (zernio.com, que conecta el mismo WhatsApp Business de Meta y
--     cobra aparte de Meta). Se elige en WhatsApp › Conexión; el resto del CRM funciona igual con los dos.
--  4. Claves: el token de Meta, el secreto de la app y el token de verificación se guardan en el Vault de
--     Supabase desde la pantalla WhatsApp › Conexión (solo el administrador). Nunca vuelven a la página,
--     nunca van en el código y nadie las puede leer por la API.
--  5. Todo envío queda en la conversación con su autor; plantillas, configuración y autorizaciones quedan en
--     Seguridad › Auditoría, y el cambio de claves en la Bitácora.

-- ---------------------------------------------------------------------------
-- 0. Extensiones
-- ---------------------------------------------------------------------------
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 1. Permiso «whatsapp» (pantalla y envíos). Se suma a la lista que ya exista.
-- ---------------------------------------------------------------------------
do $$
declare
  v_lista text[] := public.permisos_validos();
begin
  if not 'asistente' = any (v_lista) then v_lista := array_append(v_lista, 'asistente'); end if;
  if not 'whatsapp' = any (v_lista) then v_lista := array_append(v_lista, 'whatsapp'); end if;
  execute format('create or replace function public.permisos_validos() returns text[] language sql immutable as %L',
                 'select ' || quote_literal(v_lista::text) || '::text[]');
end $$;

insert into public.permisos_rol (rol, permiso, permitido)
values ('director', 'whatsapp', true), ('comercial', 'whatsapp', true)
on conflict (rol, permiso) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Números de WhatsApp
-- ---------------------------------------------------------------------------
-- Convierte un teléfono escrito a mano al formato de WhatsApp (solo dígitos con indicativo: 573001234567).
-- Celulares de Colombia con o sin +57; números de otro país solo si se escribieron con +. Si el campo
-- tiene varios números, toma el primero que sirva. Fijos: no.
create or replace function public.numero_whatsapp(p text)
returns text language plpgsql immutable as $$
declare
  v_parte text;
  v_d text;
begin
  if p is null or trim(p) = '' then return null; end if;
  foreach v_parte in array regexp_split_to_array(p, '[/,;|]|\sy\s|\so\s') loop
    v_d := regexp_replace(v_parte, '[^0-9]', '', 'g');
    if v_d like '00%' then v_d := substr(v_d, 3); end if;
    if v_d ~ '^3[0-9]{9}$' then return '57' || v_d; end if;
    if v_d ~ '^573[0-9]{9}$' then return v_d; end if;
    if trim(v_parte) like '+%' and v_d !~ '^57' and v_d ~ '^[1-9][0-9]{7,14}$' then return v_d; end if;
  end loop;
  return null;
end $$;

-- Texto seguro para una variable de plantilla: Meta no acepta saltos de línea, tabuladores ni más de
-- cuatro espacios seguidos.
create or replace function public.whatsapp_parametro(p text)
returns text language sql immutable as $$
  select left(trim(regexp_replace(regexp_replace(coalesce(p, ''), '[\r\n\t]+', ' ', 'g'), ' {4,}', '   ', 'g')), 300)
$$;

-- ---------------------------------------------------------------------------
-- 3. Configuración, equipo y contactos
-- ---------------------------------------------------------------------------
alter table public.configuracion
  add column if not exists whatsapp_activo boolean not null default false,
  add column if not exists whatsapp_numero_id text not null default '',
  add column if not exists whatsapp_cuenta_id text not null default '',
  add column if not exists whatsapp_numero_visible text not null default '',
  add column if not exists whatsapp_version text not null default 'v26.0',
  add column if not exists whatsapp_proveedor text not null default 'meta',
  add column if not exists zernio_cuenta_id text not null default '';
alter table public.configuracion drop constraint if exists configuracion_whatsapp;
alter table public.configuracion add constraint configuracion_whatsapp check (
  whatsapp_numero_id ~ '^[0-9]{0,30}$' and whatsapp_cuenta_id ~ '^[0-9]{0,30}$'
  and length(whatsapp_numero_visible) <= 30 and whatsapp_version ~ '^v[0-9]{2}\.0$'
  and whatsapp_proveedor in ('meta', 'zernio') and zernio_cuenta_id ~ '^[A-Za-z0-9_-]{0,64}$'
) not valid;

-- Cada persona del equipo decide si recibe sus avisos por WhatsApp y a qué número.
alter table public.perfiles
  add column if not exists whatsapp text not null default '',
  add column if not exists avisos_whatsapp boolean not null default false;
alter table public.perfiles drop constraint if exists perfiles_whatsapp;
alter table public.perfiles add constraint perfiles_whatsapp check (
  (whatsapp = '' or whatsapp ~ '^[1-9][0-9]{9,14}$') and (not avisos_whatsapp or whatsapp <> '')
) not valid;

create or replace function public.actualizar_mi_whatsapp(p_numero text, p_avisos boolean)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_num text := coalesce(public.numero_whatsapp(p_numero), '');
begin
  if not public.es_miembro() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if trim(coalesce(p_numero, '')) <> '' and v_num = '' then
    raise exception 'Escriba un celular válido, por ejemplo 300 123 4567 (o con + si es de otro país).' using errcode = '22023';
  end if;
  if p_avisos and v_num = '' then raise exception 'Para recibir avisos por WhatsApp escriba su celular.' using errcode = '22023'; end if;
  update public.perfiles set whatsapp = v_num, avisos_whatsapp = coalesce(p_avisos, false) where id = auth.uid();
  return v_num;
end $$;
revoke execute on function public.actualizar_mi_whatsapp(text, boolean) from public, anon;
grant execute on function public.actualizar_mi_whatsapp(text, boolean) to authenticated;

create or replace function public.mi_whatsapp()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('whatsapp', whatsapp, 'avisos_whatsapp', avisos_whatsapp) from public.perfiles where id = auth.uid()
$$;
revoke execute on function public.mi_whatsapp() from public, anon;
grant execute on function public.mi_whatsapp() to authenticated;

-- Contactos: número para WhatsApp (calculado del teléfono) y autorización para escribirle (Ley 1581 y
-- política de Meta: solo se escribe primero a quien aceptó recibir mensajes).
alter table public.contactos
  add column if not exists whatsapp_autoriza boolean not null default false,
  add column if not exists whatsapp_autoriza_en timestamptz,
  add column if not exists whatsapp_autoriza_por uuid references public.perfiles (id) on delete set null;
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'contactos' and column_name = 'whatsapp_numero') then
    alter table public.contactos add column whatsapp_numero text generated always as (public.numero_whatsapp(telefono)) stored;
  end if;
end $$;
create index if not exists contactos_whatsapp_idx on public.contactos (whatsapp_numero) where whatsapp_numero is not null;

-- La autorización la marca el CRM con quién y cuándo; no se escribe a mano.
create or replace function public.sellar_autoriza_whatsapp()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.whatsapp_autoriza is distinct from old.whatsapp_autoriza then
    new.whatsapp_autoriza_en := case when new.whatsapp_autoriza then now() end;
    new.whatsapp_autoriza_por := case when new.whatsapp_autoriza then auth.uid() end;
  elsif auth.uid() is not null then
    new.whatsapp_autoriza_en := old.whatsapp_autoriza_en;
    new.whatsapp_autoriza_por := old.whatsapp_autoriza_por;
  end if;
  return new;
end $$;
drop trigger if exists sellar_autoriza_whatsapp on public.contactos;
create trigger sellar_autoriza_whatsapp before insert or update on public.contactos
  for each row execute function public.sellar_autoriza_whatsapp();

-- ---------------------------------------------------------------------------
-- 4. Plantillas aprobadas por Meta
-- ---------------------------------------------------------------------------
-- variables: qué dato del CRM va en cada {{1}}, {{2}}… (en orden).
create or replace function public.whatsapp_variables_validas()
returns text[] language sql immutable as $$
  select array['gerente', 'gerente_cargo', 'entidad', 'ciudad', 'comercial', 'comercial_cargo', 'propuesta',
               'valor_mensual', 'vigencia', 'enlace_propuesta', 'destinatario', 'aviso', 'libre']
$$;

create table if not exists public.whatsapp_plantillas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique check (nombre ~ '^[a-z0-9_]+$' and length(nombre) <= 512),
  titulo text not null check (length(trim(titulo)) between 1 and 100),
  idioma text not null default 'es' check (idioma ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  categoria text not null default 'utility' check (categoria in ('utility', 'marketing')),
  uso text not null default 'clientes' check (uso in ('clientes', 'avisos')),
  cuerpo text not null check (length(trim(cuerpo)) between 1 and 1024),
  variables text[] not null default '{}' check (variables <@ public.whatsapp_variables_validas() and cardinality(variables) <= 10),
  activa boolean not null default false,
  actualizado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  actualizado_en timestamptz not null default now(),
  creado_en timestamptz not null default now()
);
-- Una sola plantilla de avisos activa.
create unique index if not exists whatsapp_plantilla_avisos on public.whatsapp_plantillas (uso) where uso = 'avisos' and activa;

-- Cuántas variables {{n}} tiene un texto (la mayor n), y que vayan seguidas desde 1.
create or replace function public.whatsapp_cuenta_variables(p text)
returns integer language sql immutable as $$
  select coalesce(max(m[1]::int), 0) from regexp_matches(p, '\{\{\s*([0-9]+)\s*\}\}', 'g') m
$$;

create or replace function public.validar_whatsapp_plantilla()
returns trigger language plpgsql set search_path = public as $$
declare
  v_n integer := public.whatsapp_cuenta_variables(new.cuerpo);
begin
  if v_n <> cardinality(new.variables) then
    raise exception 'La plantilla tiene % variables ({{1}}…) y eligió % datos para llenarlas.', v_n, cardinality(new.variables) using errcode = '22023';
  end if;
  if v_n > 0 and (select count(distinct m[1]) from regexp_matches(new.cuerpo, '\{\{\s*([0-9]+)\s*\}\}', 'g') m) <> v_n then
    raise exception 'Las variables deben ir seguidas: {{1}}, {{2}}, {{3}}…' using errcode = '22023';
  end if;
  if trim(new.cuerpo) ~ '^\{\{' or trim(new.cuerpo) ~ '\}\}[.!?]?$' then
    raise exception 'Meta no acepta plantillas que empiezan o terminan con una variable.' using errcode = '22023';
  end if;
  new.actualizado_por := auth.uid();
  new.actualizado_en := now();
  return new;
end $$;
drop trigger if exists validar_whatsapp_plantilla on public.whatsapp_plantillas;
create trigger validar_whatsapp_plantilla before insert or update on public.whatsapp_plantillas
  for each row execute function public.validar_whatsapp_plantilla();

alter table public.whatsapp_plantillas enable row level security;
drop policy if exists wa_plantillas_leer on public.whatsapp_plantillas;
create policy wa_plantillas_leer on public.whatsapp_plantillas for select to authenticated using ((select public.es_miembro()));
drop policy if exists wa_plantillas_crear on public.whatsapp_plantillas;
create policy wa_plantillas_crear on public.whatsapp_plantillas for insert to authenticated with check ((select public.puede_aprobar()));
drop policy if exists wa_plantillas_editar on public.whatsapp_plantillas;
create policy wa_plantillas_editar on public.whatsapp_plantillas for update to authenticated
  using ((select public.puede_aprobar())) with check ((select public.puede_aprobar()));
drop policy if exists wa_plantillas_borrar on public.whatsapp_plantillas;
create policy wa_plantillas_borrar on public.whatsapp_plantillas for delete to authenticated using ((select public.puede_aprobar()));
revoke all on public.whatsapp_plantillas from anon;

-- Plantillas iniciales. Se crean igual en Meta (mismo nombre y texto) y se activan cuando Meta las aprueba.
insert into public.whatsapp_plantillas (nombre, titulo, categoria, uso, cuerpo, variables) values
  ('aviso_crm', 'Aviso del CRM al equipo', 'utility', 'avisos',
   'Hola {{1}}, tiene un aviso del CRM PAIH: {{2}}. Ingrese al CRM para ver el detalle.',
   array['destinatario', 'aviso']),
  ('confirmar_reunion', 'Confirmar reunión o visita', 'utility', 'clientes',
   'Buen día {{1}}. Le escribe {{2}} de PAIH para confirmar nuestra reunión con {{3}}. ¿Nos confirma por este medio, por favor?',
   array['gerente', 'comercial', 'entidad']),
  ('seguimiento_propuesta', 'Seguimiento de la propuesta', 'utility', 'clientes',
   'Buen día {{1}}. Le escribe {{2}} de PAIH sobre la propuesta {{3}} para {{4}}. ¿Tiene alguna pregunta o comentario? Quedamos atentos.',
   array['gerente', 'comercial', 'propuesta', 'entidad']),
  ('presentacion_paih', 'Presentación de PAIH (primer contacto)', 'marketing', 'clientes',
   'Buen día {{1}}. Soy {{2}} de PAIH. Ayudamos a clínicas y hospitales como {{3}} a tener sus indicadores en tableros de Power BI listos para la gerencia. ¿Le puedo mostrar una demostración de 20 minutos?',
   array['gerente', 'comercial', 'entidad'])
on conflict (nombre) do nothing;

-- ---------------------------------------------------------------------------
-- 5. Mensajes (conversaciones con clientes y avisos al equipo)
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_mensajes (
  id uuid primary key default gen_random_uuid(),
  direccion text not null check (direccion in ('saliente', 'entrante')),
  tipo text not null check (tipo in ('plantilla', 'texto', 'aviso', 'entrante')),
  telefono text not null check (telefono ~ '^[1-9][0-9]{7,14}$'),
  nombre_remitente text not null default '' check (length(nombre_remitente) <= 150),
  contacto_id uuid references public.contactos (id) on delete set null,
  entidad_id uuid references public.entidades (id) on delete set null,
  oportunidad_id uuid references public.oportunidades (id) on delete set null,
  responsable_id uuid references public.perfiles (id) on delete set null,
  autor_id uuid references public.perfiles (id) on delete set null,
  aviso_id uuid references public.avisos (id) on delete set null,
  plantilla text not null default '',
  idioma text not null default '',
  parametros jsonb not null default '[]',
  texto text not null default '' check (length(texto) <= 4096),
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'enviando', 'enviado', 'entregado', 'leido', 'error', 'recibido')),
  wa_id text unique,
  conversacion_ext text,
  request_id bigint,
  intentos integer not null default 0,
  error text not null default '',
  leido_en timestamptz,
  creado_en timestamptz not null default now(),
  enviado_en timestamptz,
  actualizado_en timestamptz not null default now()
);
create index if not exists wa_mensajes_telefono_idx on public.whatsapp_mensajes (telefono, creado_en desc);
create index if not exists wa_mensajes_por_enviar_idx on public.whatsapp_mensajes (creado_en) where estado in ('pendiente', 'enviando');
create index if not exists wa_mensajes_oportunidad_idx on public.whatsapp_mensajes (oportunidad_id) where oportunidad_id is not null;
create index if not exists wa_mensajes_contacto_idx on public.whatsapp_mensajes (contacto_id) where contacto_id is not null;

-- Cada quien ve lo que tiene a cargo (o todo con «ver todo el equipo»). Nadie escribe directo: solo por
-- las funciones de abajo.
alter table public.whatsapp_mensajes enable row level security;
drop policy if exists wa_mensajes_leer on public.whatsapp_mensajes;
create policy wa_mensajes_leer on public.whatsapp_mensajes for select to authenticated using (
  (select public.es_miembro()) and (select public.tiene_permiso('whatsapp'))
  and ((select public.tiene_permiso('ver_todo')) or responsable_id = (select auth.uid()) or autor_id = (select auth.uid()))
);
revoke all on public.whatsapp_mensajes from anon;
revoke insert, update, delete, truncate on public.whatsapp_mensajes from authenticated;

-- Estado interno (última vez que Meta entregó algo). No se lee por la API.
create table if not exists public.whatsapp_estado (
  id integer primary key default 1 check (id = 1),
  ultimo_webhook timestamptz,
  webhooks_rechazados integer not null default 0,
  ultimo_rechazo timestamptz
);
insert into public.whatsapp_estado (id) values (1) on conflict do nothing;
alter table public.whatsapp_estado enable row level security;
revoke all on public.whatsapp_estado from anon, authenticated;

-- Conversaciones: una por número (sin los avisos al equipo), con el contacto que corresponde y si la
-- ventana de 24 horas para escribir texto libre sigue abierta.
create or replace view public.whatsapp_conversaciones with (security_invoker = true) as
with ult as (
  select distinct on (m.telefono) m.*
  from public.whatsapp_mensajes m
  where m.tipo <> 'aviso'
  order by m.telefono, m.creado_en desc
), agg as (
  select m.telefono,
         max(m.creado_en) filter (where m.direccion = 'entrante') as ultima_entrante,
         count(*) filter (where m.direccion = 'entrante' and m.leido_en is null) as sin_leer,
         count(*) as mensajes
  from public.whatsapp_mensajes m where m.tipo <> 'aviso'
  group by m.telefono
)
select u.telefono,
       coalesce(u.contacto_id, c.id) as contacto_id,
       c.nombre as contacto,
       coalesce(u.entidad_id, c.entidad_id) as entidad_id,
       e.nombre as entidad,
       u.oportunidad_id,
       u.responsable_id,
       nullif(u.nombre_remitente, '') as nombre_remitente,
       u.texto as ultimo_texto,
       u.direccion as ultima_direccion,
       u.estado as ultimo_estado,
       u.creado_en as ultimo_en,
       a.ultima_entrante,
       coalesce(a.ultima_entrante > now() - interval '24 hours', false) as ventana_abierta,
       a.sin_leer,
       a.mensajes
from ult u
join agg a on a.telefono = u.telefono
left join lateral (
  select ct.id, ct.nombre, ct.entidad_id from public.contactos ct
  where ct.id = u.contacto_id or (u.contacto_id is null and ct.whatsapp_numero = u.telefono)
  order by (ct.id = u.contacto_id) desc, ct.es_gerente desc, ct.creado_en
  limit 1
) c on true
left join public.entidades e on e.id = coalesce(u.entidad_id, c.entidad_id);
revoke all on public.whatsapp_conversaciones from anon;
grant select on public.whatsapp_conversaciones to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Claves en el Vault (solo el administrador las guarda; nadie las lee)
-- ---------------------------------------------------------------------------
create or replace function public.whatsapp_secreto(p_nombre text)
returns text language sql stable security definer set search_path = public as $$
  select nullif(decrypted_secret, '') from vault.decrypted_secrets where name = p_nombre limit 1
$$;
revoke execute on function public.whatsapp_secreto(text) from public, anon, authenticated;

create or replace function public.whatsapp_guardar_clave(p_nombre text, p_valor text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_valor text := trim(coalesce(p_valor, ''));
  v_id uuid;
begin
  if public.mi_rol() is distinct from 'admin' or not public.es_miembro() then
    raise exception 'Solo el administrador guarda las claves de WhatsApp.' using errcode = '42501';
  end if;
  if p_nombre not in ('whatsapp_token', 'whatsapp_app_secret', 'whatsapp_verify_token', 'zernio_api_key', 'zernio_webhook_secret') then
    raise exception 'Clave desconocida' using errcode = '22023';
  end if;
  if length(v_valor) < 16 or length(v_valor) > 1000 or v_valor ~ '\s' then
    raise exception 'La clave no parece completa. Cópiela de nuevo desde Meta, sin espacios.' using errcode = '22023';
  end if;
  select id into v_id from vault.decrypted_secrets where name = p_nombre limit 1;
  if v_id is null then
    perform vault.create_secret(v_valor, p_nombre, 'WhatsApp Cloud API (CRM PAIH)');
  else
    perform vault.update_secret(v_id, v_valor);
  end if;
  perform public.registrar_bitacora('clave_whatsapp', p_nombre, jsonb_build_object('cambiada', true));
  insert into public.auditoria (actor_id, tabla, registro_id, etiqueta, operacion, cambios)
  values (auth.uid(), 'vault', p_nombre, 'Clave de WhatsApp', case when v_id is null then 'crear' else 'cambiar' end,
          jsonb_build_object(p_nombre, jsonb_build_array('(oculto)', '(oculto)')));
end $$;
revoke execute on function public.whatsapp_guardar_clave(text, text) from public, anon;
grant execute on function public.whatsapp_guardar_clave(text, text) to authenticated;

-- Token de verificación del webhook: lo crea el CRM y el administrador lo copia en Meta.
create or replace function public.whatsapp_token_verificacion(p_nuevo boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_tok text;
begin
  if public.mi_rol() is distinct from 'admin' or not public.es_miembro() then
    raise exception 'Solo el administrador ve el token de verificación.' using errcode = '42501';
  end if;
  v_tok := public.whatsapp_secreto('whatsapp_verify_token');
  if v_tok is null or p_nuevo then
    v_tok := 'paih_' || encode(extensions.gen_random_bytes(18), 'hex');
    perform public.whatsapp_guardar_clave('whatsapp_verify_token', v_tok);
  end if;
  return v_tok;
end $$;
revoke execute on function public.whatsapp_token_verificacion(boolean) from public, anon;
grant execute on function public.whatsapp_token_verificacion(boolean) to authenticated;

-- Secreto de firma del webhook de Zernio: lo crea el CRM y el administrador lo pega en Zernio.
create or replace function public.zernio_secreto_webhook(p_nuevo boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_tok text;
begin
  if public.mi_rol() is distinct from 'admin' or not public.es_miembro() then
    raise exception 'Solo el administrador ve el secreto del webhook.' using errcode = '42501';
  end if;
  v_tok := public.whatsapp_secreto('zernio_webhook_secret');
  if v_tok is null or p_nuevo then
    v_tok := 'paih_' || encode(extensions.gen_random_bytes(24), 'hex');
    perform public.whatsapp_guardar_clave('zernio_webhook_secret', v_tok);
  end if;
  return v_tok;
end $$;
revoke execute on function public.zernio_secreto_webhook(boolean) from public, anon;
grant execute on function public.zernio_secreto_webhook(boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Envío (cola que procesa la base con pg_net, como los correos)
-- ---------------------------------------------------------------------------
-- Revisa las respuestas de Meta a lo que ya salió.
create or replace function public.whatsapp_revisar_respuestas()
returns void language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_json jsonb;
begin
  for r in
    select m.id, m.intentos, h.status_code, h.content, h.error_msg
    from public.whatsapp_mensajes m join net._http_response h on h.id = m.request_id
    where m.estado = 'enviando'
  loop
    begin v_json := r.content::jsonb; exception when others then v_json := null; end;
    if r.status_code between 200 and 299 then
      update public.whatsapp_mensajes set estado = 'enviado', enviado_en = now(), error = '', actualizado_en = now(),
        wa_id = coalesce(v_json -> 'messages' -> 0 ->> 'id', v_json -> 'data' ->> 'messageId', wa_id),
        conversacion_ext = coalesce(v_json -> 'data' ->> 'conversationId', conversacion_ext)
      where id = r.id;
    else
      update public.whatsapp_mensajes set
        -- 4xx: Meta rechazó el mensaje (no se reintenta); 5xx o sin respuesta: hasta 3 intentos.
        estado = case when r.status_code between 400 and 499 or r.intentos >= 3 then 'error' else 'pendiente' end,
        error = left(coalesce(public.whatsapp_explicar_error(v_json), coalesce(r.status_code::text, '') || ' ' || coalesce(r.error_msg, '')), 500),
        actualizado_en = now()
      where id = r.id;
    end if;
  end loop;
  update public.whatsapp_mensajes set estado = case when intentos >= 3 then 'error' else 'pendiente' end,
    error = 'Sin respuesta de WhatsApp', actualizado_en = now()
  where estado = 'enviando' and actualizado_en < now() - interval '10 minutes'
    and not exists (select 1 from net._http_response h where h.id = request_id);
end $$;

-- Errores frecuentes de Meta explicados en español.
create or replace function public.whatsapp_explicar_error(p jsonb)
returns text language plpgsql immutable as $$
declare
  v_cod text := p -> 'error' ->> 'code';
  v_msg text := coalesce(p -> 'error' -> 'error_data' ->> 'details', p -> 'error' ->> 'message', p -> 0 ->> 'title', '');
begin
  if p is null then return null; end if;
  -- Zernio: {"error": "texto"} o {"error": {"message": "…"}}.
  if jsonb_typeof(p -> 'error') = 'string' then return 'Zernio: ' || (p ->> 'error'); end if;
  if v_cod is null and p -> 'error' ? 'message' then return 'Zernio: ' || (p -> 'error' ->> 'message'); end if;
  if p ? 'code' then v_cod := p ->> 'code'; v_msg := coalesce(p -> 'error_data' ->> 'details', p ->> 'title', p ->> 'message', ''); end if;
  return case v_cod
    when '190' then 'El token de Meta venció o no es válido. El administrador debe pegar uno nuevo en WhatsApp › Conexión.'
    when '131047' then 'Pasaron más de 24 horas desde el último mensaje del cliente: envíe una plantilla.'
    when '131026' then 'El número no tiene WhatsApp o no pudo recibir el mensaje.'
    when '132001' then 'La plantilla no existe en Meta o no está aprobada con ese nombre e idioma.'
    when '132000' then 'La cantidad de datos no coincide con las variables de la plantilla en Meta.'
    when '131030' then 'En modo de prueba solo se puede escribir a los números agregados en Meta como destinatarios de prueba.'
    when '131042' then 'Problema con el método de pago de la cuenta de WhatsApp en Meta.'
    when '131056' then 'Demasiados mensajes seguidos al mismo número. Espere unos minutos.'
    when '130472' then 'Meta no entregó el mensaje de marketing para cuidar la experiencia del cliente.'
    when '131049' then 'Meta no entregó el mensaje de marketing para cuidar la experiencia del cliente.'
    when '131050' then 'El cliente pidió no recibir mensajes de marketing de esta empresa.'
    when '100' then 'Dato no válido en la configuración (revise el identificador del número): ' || v_msg
    else nullif(trim(coalesce(v_cod, '') || ' ' || v_msg), '')
  end;
end $$;

create or replace function public.procesar_whatsapp()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_conf public.configuracion;
  v_zernio boolean;
  v_token text;
  v_m public.whatsapp_mensajes;
  v_conv text;
  v_url text;
  v_body jsonb;
  v_req bigint;
  v_n integer := 0;
begin
  perform public.whatsapp_revisar_respuestas();
  select * into v_conf from public.configuracion where id = 1;
  v_zernio := coalesce(v_conf.whatsapp_proveedor, 'meta') = 'zernio';
  v_token := public.whatsapp_secreto(case when v_zernio then 'zernio_api_key' else 'whatsapp_token' end);
  if not coalesce(v_conf.whatsapp_activo, false) or v_token is null
     or (v_zernio and coalesce(v_conf.zernio_cuenta_id, '') = '')
     or (not v_zernio and coalesce(v_conf.whatsapp_numero_id, '') = '') then
    return 0;
  end if;
  update public.whatsapp_mensajes set estado = 'error', error = 'Vencido sin enviar', actualizado_en = now()
  where estado = 'pendiente' and direccion = 'saliente' and creado_en < now() - interval '1 day';

  for v_m in select * from public.whatsapp_mensajes where estado = 'pendiente' and direccion = 'saliente'
             order by creado_en limit 30 for update skip locked loop
    if v_zernio then
      if v_m.tipo = 'texto' then
        -- Zernio responde dentro de la conversación que abrió el cliente.
        select conversacion_ext into v_conv from public.whatsapp_mensajes
        where telefono = v_m.telefono and conversacion_ext is not null order by creado_en desc limit 1;
        if v_conv is null then
          update public.whatsapp_mensajes set estado = 'error', error = 'Zernio aún no informó la conversación de este número. Envíe una plantilla.', actualizado_en = now()
          where id = v_m.id;
          continue;
        end if;
        v_url := 'https://zernio.com/api/v1/inbox/conversations/' || v_conv || '/messages';
        v_body := jsonb_build_object('accountId', v_conf.zernio_cuenta_id, 'message', v_m.texto);
      else
        v_url := 'https://zernio.com/api/v1/inbox/conversations';
        v_body := jsonb_build_object('accountId', v_conf.zernio_cuenta_id, 'participantId', v_m.telefono,
                                     'templateName', v_m.plantilla, 'templateLanguage', v_m.idioma, 'templateParams', v_m.parametros);
      end if;
    else
      v_url := 'https://graph.facebook.com/' || v_conf.whatsapp_version || '/' || v_conf.whatsapp_numero_id || '/messages';
      if v_m.tipo = 'texto' then
        v_body := jsonb_build_object('messaging_product', 'whatsapp', 'recipient_type', 'individual', 'to', v_m.telefono,
                                     'type', 'text', 'text', jsonb_build_object('body', v_m.texto, 'preview_url', false));
      else
        v_body := jsonb_build_object('messaging_product', 'whatsapp', 'to', v_m.telefono, 'type', 'template',
          'template', jsonb_build_object('name', v_m.plantilla, 'language', jsonb_build_object('code', v_m.idioma),
            'components', case when jsonb_array_length(v_m.parametros) = 0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object(
              'type', 'body', 'parameters',
              (select jsonb_agg(jsonb_build_object('type', 'text', 'text', p) order by o) from jsonb_array_elements_text(v_m.parametros) with ordinality x(p, o))
            )) end));
      end if;
    end if;
    v_req := net.http_post(
      url := v_url,
      body := v_body,
      headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json'),
      timeout_milliseconds := 15000);
    update public.whatsapp_mensajes set estado = 'enviando', request_id = v_req, intentos = intentos + 1, actualizado_en = now()
    where id = v_m.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function public.procesar_whatsapp(), public.whatsapp_revisar_respuestas(), public.whatsapp_explicar_error(jsonb)
  from public, anon, authenticated;

do $$
declare v_hay boolean;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$select exists (select 1 from cron.job where jobname = 'paih-whatsapp')$q$ into v_hay;
    if not v_hay then
      execute $q$select cron.schedule('paih-whatsapp', '* * * * *', 'select public.procesar_whatsapp()')$q$;
    end if;
  end if;
end $$;

-- Texto de una plantilla con sus datos, para guardar lo que se envió.
create or replace function public.whatsapp_texto_plantilla(p_cuerpo text, p_parametros text[])
returns text language plpgsql immutable as $$
declare
  v text := p_cuerpo;
  i integer;
begin
  for i in reverse coalesce(cardinality(p_parametros), 0)..1 loop
    v := regexp_replace(v, '\{\{\s*' || i || '\s*\}\}', replace(p_parametros[i], '\', '\\'), 'g');
  end loop;
  return left(v, 4096);
end $$;

-- ¿Quién atiende la conversación con este número? El de la última conversación; si no hay, nadie.
create or replace function public.whatsapp_responsable_de(p_telefono text)
returns uuid language sql stable security definer set search_path = public as $$
  select responsable_id from public.whatsapp_mensajes
  where telefono = p_telefono and tipo <> 'aviso' and responsable_id is not null
  order by creado_en desc limit 1
$$;
revoke execute on function public.whatsapp_responsable_de(text) from public, anon, authenticated;

-- Freno: 60 plantillas y 300 respuestas por persona por hora.
create or replace function public.whatsapp_freno(p_tipo text, p_max integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.whatsapp_mensajes where autor_id = auth.uid() and tipo = p_tipo
      and creado_en > now() - interval '1 hour') >= p_max then
    raise exception 'Envió muchos mensajes en la última hora. Espere un momento.' using errcode = '54000';
  end if;
end $$;
revoke execute on function public.whatsapp_freno(text, integer) from public, anon, authenticated;

create or replace function public.whatsapp_listo()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.tiene_permiso('whatsapp') then
    raise exception 'Su rol no tiene permiso para WhatsApp.' using errcode = '42501';
  end if;
  if not coalesce((select whatsapp_activo from public.configuracion where id = 1), false) then
    raise exception 'WhatsApp aún no está encendido. El administrador lo activa en WhatsApp › Conexión.' using errcode = '22023';
  end if;
end $$;
revoke execute on function public.whatsapp_listo() from public, anon, authenticated;

-- Enviar una plantilla a un contacto (desde la oportunidad o la entidad) o a un número que ya escribió.
-- p_parametros: el texto de cada {{n}}, en orden. p_autoriza: el comercial confirma que el contacto
-- aceptó recibir WhatsApp (queda registrado con su nombre y la fecha).
create or replace function public.whatsapp_enviar_plantilla(
  p_plantilla uuid,
  p_parametros text[],
  p_contacto uuid default null,
  p_oportunidad uuid default null,
  p_telefono text default null,
  p_autoriza boolean default false
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_pl public.whatsapp_plantillas;
  v_ct public.contactos;
  v_op public.oportunidades;
  v_ent public.entidades;
  v_tel text;
  v_resp uuid;
  v_params text[];
  v_id uuid;
begin
  perform public.whatsapp_listo();
  select * into v_pl from public.whatsapp_plantillas where id = p_plantilla;
  if v_pl.id is null or not v_pl.activa or v_pl.uso <> 'clientes' then
    raise exception 'Elija una plantilla activa (aprobada por Meta).' using errcode = '22023';
  end if;
  select coalesce(array_agg(public.whatsapp_parametro(x) order by o), '{}') into v_params from unnest(coalesce(p_parametros, '{}')) with ordinality t(x, o);
  if cardinality(v_params) <> cardinality(v_pl.variables) then
    raise exception 'Faltan datos para la plantilla.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_params) x where x = '') then
    raise exception 'Llene todos los datos de la plantilla.' using errcode = '22023';
  end if;

  if p_oportunidad is not null then
    if not public.puede_ver_oportunidad(p_oportunidad) then raise exception 'No autorizado' using errcode = '42501'; end if;
    select * into v_op from public.oportunidades where id = p_oportunidad;
  end if;

  if p_contacto is not null then
    select * into v_ct from public.contactos where id = p_contacto;
    if v_ct.id is null then raise exception 'Contacto no encontrado' using errcode = '22023'; end if;
    if v_op.id is not null and v_op.entidad_id <> v_ct.entidad_id then raise exception 'El contacto no es de esta entidad' using errcode = '22023'; end if;
    select * into v_ent from public.entidades where id = v_ct.entidad_id;
    -- Sin oportunidad: solo con «ver todo» o si la entidad está a su cargo.
    if v_op.id is null and not public.tiene_permiso('ver_todo') and v_ent.responsable_id is distinct from auth.uid()
       and not exists (select 1 from public.oportunidades o where o.entidad_id = v_ent.id and o.responsable_id = auth.uid()) then
      raise exception 'No autorizado' using errcode = '42501';
    end if;
    v_tel := v_ct.whatsapp_numero;
    if v_tel is null then raise exception 'El contacto no tiene un celular válido para WhatsApp.' using errcode = '22023'; end if;
    if not v_ct.whatsapp_autoriza then
      if not coalesce(p_autoriza, false) then
        raise exception 'Confirme que % aceptó recibir mensajes por WhatsApp.', v_ct.nombre using errcode = '22023';
      end if;
      update public.contactos set whatsapp_autoriza = true where id = v_ct.id;
    end if;
    v_resp := coalesce(v_op.responsable_id, public.whatsapp_responsable_de(v_tel), v_ent.responsable_id, auth.uid());
  else
    -- A un número sin contacto: solo si ese número ya nos escribió y la conversación es suya (o ve todo).
    v_tel := public.numero_whatsapp(case when coalesce(p_telefono, '') ~ '^[1-9][0-9]{7,14}$' then '+' || p_telefono else p_telefono end);
    if v_tel is null or not exists (select 1 from public.whatsapp_mensajes where telefono = v_tel and direccion = 'entrante') then
      raise exception 'Elija un contacto con celular, o un número que ya le haya escrito.' using errcode = '22023';
    end if;
    v_resp := coalesce(public.whatsapp_responsable_de(v_tel), auth.uid());
    if not public.tiene_permiso('ver_todo') and v_resp is distinct from auth.uid() then
      raise exception 'No autorizado' using errcode = '42501';
    end if;
  end if;
  perform public.whatsapp_freno('plantilla', 60);

  insert into public.whatsapp_mensajes (direccion, tipo, telefono, contacto_id, entidad_id, oportunidad_id, responsable_id, autor_id,
                                        plantilla, idioma, parametros, texto)
  values ('saliente', 'plantilla', v_tel, v_ct.id, coalesce(v_ent.id, v_op.entidad_id), v_op.id, v_resp, auth.uid(),
          v_pl.nombre, v_pl.idioma, to_jsonb(v_params), public.whatsapp_texto_plantilla(v_pl.cuerpo, v_params))
  returning id into v_id;
  perform public.procesar_whatsapp();
  return v_id;
end $$;
revoke execute on function public.whatsapp_enviar_plantilla(uuid, text[], uuid, uuid, text, boolean) from public, anon;
grant execute on function public.whatsapp_enviar_plantilla(uuid, text[], uuid, uuid, text, boolean) to authenticated;

-- Responder con texto libre: solo dentro de las 24 horas desde el último mensaje del cliente (regla de Meta).
create or replace function public.whatsapp_responder(p_telefono text, p_texto text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_ult public.whatsapp_mensajes;
  v_texto text := trim(coalesce(p_texto, ''));
  v_resp uuid;
  v_id uuid;
begin
  perform public.whatsapp_listo();
  if v_texto = '' then raise exception 'Escriba el mensaje.' using errcode = '22023'; end if;
  if length(v_texto) > 4096 then raise exception 'El mensaje es demasiado largo (máximo 4.096 caracteres).' using errcode = '22023'; end if;
  select * into v_ult from public.whatsapp_mensajes
  where telefono = p_telefono and direccion = 'entrante' order by creado_en desc limit 1;
  if v_ult.id is null then raise exception 'Este número no le ha escrito: envíe una plantilla.' using errcode = '22023'; end if;
  if v_ult.creado_en < now() - interval '24 hours' then
    raise exception 'Pasaron más de 24 horas desde el último mensaje del cliente. Meta solo permite enviar una plantilla aprobada.' using errcode = '22023';
  end if;
  v_resp := coalesce(public.whatsapp_responsable_de(p_telefono), auth.uid());
  if not public.tiene_permiso('ver_todo') and v_resp is distinct from auth.uid() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  perform public.whatsapp_freno('texto', 300);
  insert into public.whatsapp_mensajes (direccion, tipo, telefono, contacto_id, entidad_id, oportunidad_id, responsable_id, autor_id, texto)
  values ('saliente', 'texto', p_telefono, v_ult.contacto_id, v_ult.entidad_id, v_ult.oportunidad_id, v_resp, auth.uid(), v_texto)
  returning id into v_id;
  perform public.procesar_whatsapp();
  return v_id;
end $$;
revoke execute on function public.whatsapp_responder(text, text) from public, anon;
grant execute on function public.whatsapp_responder(text, text) to authenticated;

-- Marcar como leídos los mensajes de una conversación (los que puede ver).
create or replace function public.whatsapp_marcar_leido(p_telefono text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_n integer;
begin
  if not public.tiene_permiso('whatsapp') then raise exception 'No autorizado' using errcode = '42501'; end if;
  update public.whatsapp_mensajes set leido_en = now()
  where telefono = p_telefono and direccion = 'entrante' and leido_en is null
    and (public.tiene_permiso('ver_todo') or responsable_id = auth.uid());
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.whatsapp_marcar_leido(text) from public, anon;
grant execute on function public.whatsapp_marcar_leido(text) to authenticated;

-- Pasar una conversación a otra persona (con el permiso «reasignar»).
create or replace function public.whatsapp_asignar(p_telefono text, p_perfil uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.tiene_permiso('reasignar') or not public.tiene_permiso('whatsapp') then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if not exists (select 1 from public.perfiles where id = p_perfil and activo) then
    raise exception 'Elija una persona activa.' using errcode = '22023';
  end if;
  update public.whatsapp_mensajes set responsable_id = p_perfil where telefono = p_telefono and tipo <> 'aviso';
  perform public.registrar_bitacora('whatsapp_asignado', p_telefono, jsonb_build_object('responsable', p_perfil));
end $$;
revoke execute on function public.whatsapp_asignar(text, uuid) from public, anon;
grant execute on function public.whatsapp_asignar(text, uuid) to authenticated;

-- Mensaje de prueba a mi propio WhatsApp, con la plantilla de avisos.
create or replace function public.whatsapp_prueba()
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_pf public.perfiles;
  v_pl public.whatsapp_plantillas;
  v_params text[];
  v_id uuid;
begin
  if not public.puede_aprobar() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select * into v_pf from public.perfiles where id = auth.uid();
  if coalesce(v_pf.whatsapp, '') = '' then raise exception 'Escriba primero su celular en Configuración › Mi perfil.' using errcode = '22023'; end if;
  select * into v_pl from public.whatsapp_plantillas where uso = 'avisos' and activa limit 1;
  if v_pl.id is null then raise exception 'Active la plantilla de avisos cuando Meta la apruebe.' using errcode = '22023'; end if;
  v_params := public.whatsapp_parametros_aviso(v_pl.variables, split_part(v_pf.nombre, ' ', 1), 'Mensaje de prueba');
  insert into public.whatsapp_mensajes (direccion, tipo, telefono, responsable_id, autor_id, plantilla, idioma, parametros, texto)
  values ('saliente', 'aviso', v_pf.whatsapp, v_pf.id, auth.uid(), v_pl.nombre, v_pl.idioma, to_jsonb(v_params),
          public.whatsapp_texto_plantilla(v_pl.cuerpo, v_params))
  returning id into v_id;
  perform public.procesar_whatsapp();
  return v_id;
end $$;

-- Datos para la plantilla de avisos: «destinatario» y «aviso»; cualquier otra variable lleva el aviso.
create or replace function public.whatsapp_parametros_aviso(p_variables text[], p_destinatario text, p_aviso text)
returns text[] language sql immutable as $$
  select coalesce(array_agg(coalesce(nullif(public.whatsapp_parametro(
           case v when 'destinatario' then p_destinatario else p_aviso end), ''), '-') order by o), '{}')
  from unnest(p_variables) with ordinality t(v, o)
$$;
revoke execute on function public.whatsapp_prueba() from public, anon;
grant execute on function public.whatsapp_prueba() to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Avisos al equipo también por WhatsApp
-- ---------------------------------------------------------------------------
create or replace function public.aviso_por_whatsapp()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_pf public.perfiles;
  v_pl public.whatsapp_plantillas;
  v_params text[];
begin
  if new.perfil_id is null or new.tipo = 'prueba' then return new; end if;
  if not coalesce((select whatsapp_activo from public.configuracion where id = 1), false) then return new; end if;
  select * into v_pf from public.perfiles where id = new.perfil_id;
  -- Solo los avisos dirigidos a la persona del equipo (no las respuestas a clientes).
  if v_pf.id is null or not v_pf.activo or not v_pf.avisos_whatsapp or v_pf.whatsapp = ''
     or lower(v_pf.correo) <> lower(new.correo) then
    return new;
  end if;
  select * into v_pl from public.whatsapp_plantillas where uso = 'avisos' and activa limit 1;
  if v_pl.id is null then return new; end if;
  v_params := public.whatsapp_parametros_aviso(v_pl.variables, split_part(v_pf.nombre, ' ', 1), new.asunto);
  insert into public.whatsapp_mensajes (direccion, tipo, telefono, responsable_id, aviso_id, plantilla, idioma, parametros, texto)
  values ('saliente', 'aviso', v_pf.whatsapp, v_pf.id, new.id, v_pl.nombre, v_pl.idioma, to_jsonb(v_params),
          public.whatsapp_texto_plantilla(v_pl.cuerpo, v_params));
  return new;
end $$;
revoke execute on function public.aviso_por_whatsapp() from public, anon, authenticated;
drop trigger if exists aviso_por_whatsapp on public.avisos;
create trigger aviso_por_whatsapp after insert on public.avisos for each row execute function public.aviso_por_whatsapp();

-- Tipo de aviso nuevo «whatsapp_entrante». Se suma a los que ya existan (sin reescribir la lista a mano).
do $$
declare
  v_def text;
  v_tipos text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = 'avisos_tipo_check' and conrelid = 'public.avisos'::regclass;
  select coalesce(array_agg(distinct m[1]), '{}') into v_tipos from regexp_matches(coalesce(v_def, ''), '''([a-z_]+)''', 'g') m;
  if not 'whatsapp_entrante' = any (v_tipos) then v_tipos := array_append(v_tipos, 'whatsapp_entrante'); end if;
  alter table public.avisos drop constraint if exists avisos_tipo_check;
  execute format('alter table public.avisos add constraint avisos_tipo_check check (tipo = any (%L::text[]))', v_tipos::text);
end $$;

-- ---------------------------------------------------------------------------
-- 9. Lo que llega de Meta (webhook)
-- ---------------------------------------------------------------------------
-- Meta verifica la dirección con el token de verificación.
create or replace function public.whatsapp_verificar_suscripcion(p_token text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(length(p_token) >= 16 and p_token = public.whatsapp_secreto('whatsapp_verify_token'), false)
$$;
revoke execute on function public.whatsapp_verificar_suscripcion(text) from public, authenticated;
grant execute on function public.whatsapp_verificar_suscripcion(text) to anon;

-- Guarda un mensaje entrante: lo liga al contacto, a la oportunidad abierta y al responsable, y avisa.
create or replace function public.whatsapp_guardar_entrante(p_msg jsonb, p_nombre text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_tipo text := coalesce(p_msg ->> 'type', '');
  v_texto text;
begin
  v_texto := case v_tipo
    when 'text' then p_msg -> 'text' ->> 'body'
    when 'button' then p_msg -> 'button' ->> 'text'
    when 'interactive' then coalesce(p_msg -> 'interactive' -> 'button_reply' ->> 'title', p_msg -> 'interactive' -> 'list_reply' ->> 'title')
    when 'image' then '[Imagen] ' || coalesce(p_msg -> 'image' ->> 'caption', '')
    when 'document' then '[Documento] ' || coalesce(p_msg -> 'document' ->> 'filename', '') || ' ' || coalesce(p_msg -> 'document' ->> 'caption', '')
    when 'audio' then '[Nota de voz o audio]'
    when 'video' then '[Video] ' || coalesce(p_msg -> 'video' ->> 'caption', '')
    when 'sticker' then '[Sticker]'
    when 'location' then '[Ubicación] ' || coalesce(p_msg -> 'location' ->> 'name', '') || ' ' || coalesce(p_msg -> 'location' ->> 'address', '')
    when 'contacts' then '[Tarjeta de contacto]'
    when 'reaction' then '[Reacción ' || coalesce(p_msg -> 'reaction' ->> 'emoji', '') || ']'
    else '[Mensaje de tipo ' || v_tipo || ']'
  end;
  perform public.whatsapp_registrar_entrante(p_msg ->> 'from', p_msg ->> 'id', v_texto, p_nombre, null);
end $$;
revoke execute on function public.whatsapp_guardar_entrante(jsonb, text) from public, anon, authenticated;

-- Guarda un mensaje entrante (de Meta o de Zernio) ya convertido a texto.
create or replace function public.whatsapp_registrar_entrante(p_tel text, p_id text, p_texto text, p_nombre text, p_conv text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_tel text := regexp_replace(coalesce(p_tel, ''), '[^0-9]', '', 'g');
  v_texto text := left(trim(coalesce(p_texto, '')), 4096);
  v_ct public.contactos;
  v_ent public.entidades;
  v_op public.oportunidades;
  v_resp uuid;
  v_equipo boolean;
  v_reciente boolean;
  v_quien text;
begin
  if v_tel !~ '^[1-9][0-9]{7,14}$' or coalesce(p_id, '') = '' then return; end if;
  if exists (select 1 from public.whatsapp_mensajes where wa_id = p_id) then return; end if;

  -- ¿Es alguien del equipo respondiendo a un aviso? Se guarda sin avisar a nadie.
  v_equipo := exists (select 1 from public.perfiles where whatsapp = v_tel and activo);

  select * into v_ct from public.contactos where whatsapp_numero = v_tel order by es_gerente desc, creado_en limit 1;
  if v_ct.id is not null then
    select * into v_ent from public.entidades where id = v_ct.entidad_id;
    select * into v_op from public.oportunidades
    where entidad_id = v_ent.id and etapa not in ('ganada', 'perdida') order by actualizado_en desc limit 1;
  end if;
  v_resp := coalesce(public.whatsapp_responsable_de(v_tel), v_op.responsable_id, v_ent.responsable_id);
  if v_resp is null and not v_equipo then
    select perfil into v_resp from public.elegir_responsable_solicitud(left(coalesce(v_ent.municipio_codigo, ''), 2));
  end if;
  v_reciente := exists (select 1 from public.whatsapp_mensajes where telefono = v_tel and direccion = 'entrante'
                        and creado_en > now() - interval '15 minutes');

  insert into public.whatsapp_mensajes (direccion, tipo, telefono, nombre_remitente, contacto_id, entidad_id, oportunidad_id,
                                        responsable_id, texto, estado, wa_id, conversacion_ext, leido_en)
  values ('entrante', 'entrante', v_tel, left(coalesce(p_nombre, ''), 150), v_ct.id, v_ent.id, v_op.id, v_resp, v_texto, 'recibido',
          p_id, nullif(p_conv, ''), case when v_equipo then now() end);

  -- Aviso al responsable (uno cada 15 minutos por conversación, para no llenar el correo).
  if not v_equipo and not v_reciente and v_resp is not null then
    v_quien := coalesce(v_ct.nombre || coalesce(' (' || v_ent.nombre || ')', ''), nullif(p_nombre, ''), '+' || v_tel);
    perform public.encolar_aviso(v_resp, 'whatsapp_entrante', 'WhatsApp de ' || left(v_quien, 120),
      v_quien || ' escribió por WhatsApp:' || E'\n\n' || left(v_texto, 1000) || E'\n\n'
      || 'Responda desde el CRM, en la sección WhatsApp. Tiene 24 horas para contestar con texto libre.');
  end if;
end $$;
revoke execute on function public.whatsapp_registrar_entrante(text, text, text, text, text) from public, anon, authenticated;

-- Estados de lo que enviamos: enviado → entregado → leído (o error). Nunca retrocede.
create or replace function public.whatsapp_guardar_estado(p_st jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_est text := case p_st ->> 'status' when 'sent' then 'enviado' when 'delivered' then 'entregado'
                                       when 'read' then 'leido' when 'failed' then 'error' end;
  v_orden constant text[] := array['pendiente', 'enviando', 'enviado', 'entregado', 'leido'];
begin
  if v_est is null or coalesce(p_st ->> 'id', '') = '' then return; end if;
  update public.whatsapp_mensajes set
    estado = v_est,
    error = case when v_est = 'error' then left(coalesce(public.whatsapp_explicar_error(p_st -> 'errors' -> 0), 'No se pudo entregar'), 500) else error end,
    enviado_en = coalesce(enviado_en, now()),
    actualizado_en = now()
  where wa_id = p_st ->> 'id' and direccion = 'saliente'
    and (v_est = 'error' or coalesce(array_position(v_orden, v_est), 0) > coalesce(array_position(v_orden, estado), 0));
end $$;
revoke execute on function public.whatsapp_guardar_estado(jsonb) from public, anon, authenticated;

-- Punto de entrada del webhook. Lo llama /api/whatsapp (Cloudflare) con el cuerpo exacto que envió Meta y
-- su firma X-Hub-Signature-256. Sin la firma correcta (hecha con el secreto de la app) no se guarda nada
-- y devuelve -1.
create or replace function public.registrar_whatsapp_webhook(p_cuerpo text, p_firma text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_secreto text := public.whatsapp_secreto('whatsapp_app_secret');
  v_esperada text;
  v_json jsonb;
  v_val jsonb;
  v_msg jsonb;
  v_st jsonb;
  v_n integer := 0;
begin
  if v_secreto is null or p_cuerpo is null or length(p_cuerpo) > 1000000 then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  v_esperada := 'sha256=' || encode(extensions.hmac(convert_to(p_cuerpo, 'UTF8'), convert_to(v_secreto, 'UTF8'), 'sha256'), 'hex');
  if p_firma is distinct from v_esperada then
    -- Se cuenta el rechazo (para el diagnóstico) y se responde -1; /api/whatsapp contesta 401.
    update public.whatsapp_estado set webhooks_rechazados = webhooks_rechazados + 1, ultimo_rechazo = now() where id = 1;
    return -1;
  end if;
  begin v_json := p_cuerpo::jsonb; exception when others then raise exception 'Cuerpo no válido' using errcode = '22023'; end;
  update public.whatsapp_estado set ultimo_webhook = now() where id = 1;
  perform public.whatsapp_revisar_respuestas();

  for v_val in select c -> 'value' from jsonb_array_elements(coalesce(v_json -> 'entry', '[]')) e, jsonb_array_elements(coalesce(e -> 'changes', '[]')) c
               where c ->> 'field' = 'messages' loop
    for v_msg in select * from jsonb_array_elements(coalesce(v_val -> 'messages', '[]')) loop
      perform public.whatsapp_guardar_entrante(v_msg,
        (select ct -> 'profile' ->> 'name' from jsonb_array_elements(coalesce(v_val -> 'contacts', '[]')) ct
         where ct ->> 'wa_id' = v_msg ->> 'from' limit 1));
      v_n := v_n + 1;
    end loop;
    for v_st in select * from jsonb_array_elements(coalesce(v_val -> 'statuses', '[]')) loop
      perform public.whatsapp_guardar_estado(v_st);
      v_n := v_n + 1;
    end loop;
  end loop;
  return v_n;
end $$;
revoke execute on function public.registrar_whatsapp_webhook(text, text) from public, authenticated;
grant execute on function public.registrar_whatsapp_webhook(text, text) to anon;

-- Webhook de Zernio. Lo llama /api/zernio con el cuerpo exacto y la cabecera X-Zernio-Signature
-- (HMAC-SHA256 en hexadecimal con el secreto que el CRM generó y que se pegó en Zernio). -1 si la firma no sirve.
create or replace function public.registrar_zernio_webhook(p_cuerpo text, p_firma text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_secreto text := public.whatsapp_secreto('zernio_webhook_secret');
  v_firma text := lower(regexp_replace(coalesce(p_firma, ''), '^sha256=', ''));
  v_json jsonb;
  v_evento text;
  v_m jsonb;
  v_texto text;
  v_est text;
begin
  if v_secreto is null or p_cuerpo is null or length(p_cuerpo) > 1000000 then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_firma is distinct from encode(extensions.hmac(convert_to(p_cuerpo, 'UTF8'), convert_to(v_secreto, 'UTF8'), 'sha256'), 'hex') then
    update public.whatsapp_estado set webhooks_rechazados = webhooks_rechazados + 1, ultimo_rechazo = now() where id = 1;
    return -1;
  end if;
  begin v_json := p_cuerpo::jsonb; exception when others then raise exception 'Cuerpo no válido' using errcode = '22023'; end;
  update public.whatsapp_estado set ultimo_webhook = now() where id = 1;
  perform public.whatsapp_revisar_respuestas();
  v_evento := v_json ->> 'event';
  v_m := v_json -> 'message';
  if v_m is null or coalesce(v_m ->> 'platform', 'whatsapp') <> 'whatsapp' then return 0; end if;

  if v_evento = 'message.received' then
    if lower(coalesce(v_m ->> 'direction', 'incoming')) in ('outgoing', 'outbound') then return 0; end if;
    v_texto := nullif(trim(coalesce(v_m ->> 'text', '')), '');
    if v_texto is null then
      v_texto := coalesce('[' || initcap((v_m -> 'attachments' -> 0 ->> 'type')) || ']', '[Mensaje sin texto]');
    end if;
    perform public.whatsapp_registrar_entrante(
      coalesce(v_m -> 'sender' ->> 'phoneNumber', v_m -> 'sender' ->> 'id'),
      coalesce(v_m ->> 'platformMessageId', v_m ->> 'id'),
      v_texto,
      v_m -> 'sender' ->> 'name',
      coalesce(v_m ->> 'conversationId', v_json -> 'conversation' ->> 'id'));
    return 1;
  end if;

  v_est := case v_evento when 'message.delivered' then 'delivered' when 'message.read' then 'read'
                         when 'message.failed' then 'failed' end;
  if v_est is null then return 0; end if;
  -- Zernio puede identificar el mensaje por su propio id o por el de WhatsApp: se prueban los dos.
  perform public.whatsapp_guardar_estado(jsonb_build_object('id', x, 'status', v_est,
            'errors', jsonb_build_array(jsonb_build_object('title', coalesce(v_json -> 'error' ->> 'message', v_json ->> 'error')))))
  from unnest(array[v_m ->> 'id', v_m ->> 'platformMessageId']) x where x is not null;
  return 1;
end $$;
revoke execute on function public.registrar_zernio_webhook(text, text) from public, authenticated;
grant execute on function public.registrar_zernio_webhook(text, text) to anon;

-- ---------------------------------------------------------------------------
-- 10. Diagnóstico para la pantalla WhatsApp › Conexión
-- ---------------------------------------------------------------------------
create or replace function public.estado_whatsapp()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_conf public.configuracion;
  v_est public.whatsapp_estado;
  v_tarea boolean := false;
begin
  if not public.puede_aprobar() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select * into v_conf from public.configuracion where id = 1;
  select * into v_est from public.whatsapp_estado where id = 1;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$select exists (select 1 from cron.job where jobname = 'paih-whatsapp' and active)$q$ into v_tarea;
  end if;
  return jsonb_build_object(
    'activo', v_conf.whatsapp_activo,
    'proveedor', v_conf.whatsapp_proveedor,
    'zernio_cuenta', v_conf.zernio_cuenta_id <> '',
    'zernio_api_key', public.whatsapp_secreto('zernio_api_key') is not null,
    'zernio_secreto', public.whatsapp_secreto('zernio_webhook_secret') is not null,
    'numero_id', v_conf.whatsapp_numero_id <> '',
    'token', public.whatsapp_secreto('whatsapp_token') is not null,
    'app_secret', public.whatsapp_secreto('whatsapp_app_secret') is not null,
    'verify_token', public.whatsapp_secreto('whatsapp_verify_token') is not null,
    'pg_net', exists (select 1 from pg_extension where extname = 'pg_net'),
    'tarea_programada', v_tarea,
    'plantilla_avisos', exists (select 1 from public.whatsapp_plantillas where uso = 'avisos' and activa),
    'plantillas_clientes', (select count(*) from public.whatsapp_plantillas where uso = 'clientes' and activa),
    'ultimo_webhook', v_est.ultimo_webhook,
    'webhooks_rechazados', v_est.webhooks_rechazados,
    'ultimo_rechazo', v_est.ultimo_rechazo,
    'pendientes', (select count(*) from public.whatsapp_mensajes where estado in ('pendiente', 'enviando')),
    'errores_7d', (select count(*) from public.whatsapp_mensajes where estado = 'error' and creado_en > now() - interval '7 days'),
    'ultimo_error', (select jsonb_build_object('en', creado_en, 'error', error) from public.whatsapp_mensajes
                     where estado = 'error' order by actualizado_en desc limit 1),
    'equipo_con_avisos', (select count(*) from public.perfiles where activo and avisos_whatsapp));
end $$;
revoke execute on function public.estado_whatsapp() from public, anon;
grant execute on function public.estado_whatsapp() to authenticated;

create or replace function public.procesar_whatsapp_ahora()
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.puede_aprobar() then raise exception 'No autorizado' using errcode = '42501'; end if;
  return public.procesar_whatsapp();
end $$;
revoke execute on function public.procesar_whatsapp_ahora() from public, anon;
grant execute on function public.procesar_whatsapp_ahora() to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Auditoría
-- ---------------------------------------------------------------------------
drop trigger if exists auditar on public.whatsapp_plantillas;
create trigger auditar after insert or update or delete on public.whatsapp_plantillas
  for each row execute function public.auditar('nombre');
