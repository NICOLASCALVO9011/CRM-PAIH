-- CRM PAIH: esquema inicial
-- Entidades, contactos, oportunidades (embudo), propuestas con consecutivo y versiones,
-- aprobación del director comercial y tareas de seguimiento.
-- Ejecutar una sola vez en el editor SQL de Supabase (o con `supabase db push`).

-- ---------------------------------------------------------------------------
-- Usuarios del equipo y roles
-- ---------------------------------------------------------------------------
create type public.rol_usuario as enum ('comercial', 'director', 'admin');

create table public.perfiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nombre text not null default '',
  correo text not null default '',
  cargo text not null default '',
  rol public.rol_usuario not null default 'comercial',
  activo boolean not null default true,
  creado_en timestamptz not null default now()
);

-- El primer usuario que entra queda como administrador; los demás como comerciales.
create or replace function public.crear_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfiles (id, nombre, correo, rol)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'nombre', split_part(new.email, '@', 1)),
    coalesce(new.email, ''),
    case when exists (select 1 from public.perfiles) then 'comercial'::public.rol_usuario else 'admin'::public.rol_usuario end
  );
  return new;
end $$;

create trigger al_crear_usuario
  after insert on auth.users
  for each row execute function public.crear_perfil();

create or replace function public.mi_rol()
returns public.rol_usuario language sql stable security definer set search_path = public as $$
  select rol from public.perfiles where id = auth.uid() and activo
$$;

create or replace function public.es_miembro()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and activo)
$$;

create or replace function public.puede_aprobar()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.mi_rol() in ('director', 'admin'), false)
$$;

-- ---------------------------------------------------------------------------
-- Entidades y contactos
-- ---------------------------------------------------------------------------
create table public.entidades (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(trim(nombre)) > 0),
  nit text not null default '',
  tipo text not null default 'privada' check (tipo in ('privada', 'ese')),
  complejidad text not null default 'Mediana' check (complejidad in ('Baja', 'Mediana', 'Alta')),
  ciudad text not null default '',
  departamento text not null default '',
  sedes integer not null default 1 check (sedes >= 1),
  camas integer check (camas >= 0),
  origen text not null default '' check (origen in ('', 'referido', 'evento', 'prospeccion', 'aliado', 'web', 'otro')),
  estado text not null default 'prospecto' check (estado in ('prospecto', 'negociacion', 'cliente', 'perdido')),
  responsable_id uuid references public.perfiles (id) on delete set null,
  notas text not null default '',
  creado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index entidades_nombre_idx on public.entidades (lower(nombre));

create table public.contactos (
  id uuid primary key default gen_random_uuid(),
  entidad_id uuid not null references public.entidades (id) on delete cascade,
  nombre text not null check (length(trim(nombre)) > 0),
  cargo text not null default '',
  correo text not null default '',
  telefono text not null default '',
  rol_compra text not null default 'otro' check (rol_compra in ('gerente', 'decisor', 'influenciador', 'tecnico', 'otro')),
  es_gerente boolean not null default false,
  notas text not null default '',
  creado_en timestamptz not null default now()
);
create index contactos_entidad_idx on public.contactos (entidad_id);
-- Un solo gerente por entidad: es quien firma la propuesta.
create unique index contactos_un_gerente on public.contactos (entidad_id) where es_gerente;

-- ---------------------------------------------------------------------------
-- Oportunidades y su historial
-- ---------------------------------------------------------------------------
create table public.oportunidades (
  id uuid primary key default gen_random_uuid(),
  entidad_id uuid not null references public.entidades (id) on delete cascade,
  titulo text not null check (length(trim(titulo)) > 0),
  etapa text not null default 'prospecto'
    check (etapa in ('prospecto', 'contacto', 'demo', 'propuesta', 'negociacion', 'ganada', 'perdida')),
  valor_mensual numeric(14, 0) not null default 0 check (valor_mensual >= 0),
  valor_primer_anio numeric(14, 0) not null default 0 check (valor_primer_anio >= 0),
  probabilidad integer not null default 10 check (probabilidad between 0 and 100),
  cierre_estimado date,
  motivo_perdida text not null default ''
    check (motivo_perdida in ('', 'precio', 'otro_proveedor', 'presupuesto', 'sin_respuesta', 'no_prioridad', 'otro')),
  responsable_id uuid references public.perfiles (id) on delete set null default auth.uid(),
  etapa_desde timestamptz not null default now(),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index oportunidades_entidad_idx on public.oportunidades (entidad_id);
create index oportunidades_etapa_idx on public.oportunidades (etapa);

create table public.eventos (
  id uuid primary key default gen_random_uuid(),
  oportunidad_id uuid not null references public.oportunidades (id) on delete cascade,
  tipo text not null check (tipo in ('etapa', 'nota', 'propuesta', 'tarea')),
  detalle text not null default '',
  autor_id uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_en timestamptz not null default now()
);
create index eventos_oportunidad_idx on public.eventos (oportunidad_id, creado_en desc);

create or replace function public.prob_por_etapa(p_etapa text)
returns integer language sql immutable as $$
  select case p_etapa
    when 'prospecto' then 10 when 'contacto' then 20 when 'demo' then 40
    when 'propuesta' then 60 when 'negociacion' then 80 when 'ganada' then 100 else 0 end
$$;

create or replace function public.etiqueta_etapa(p_etapa text)
returns text language sql immutable as $$
  select case p_etapa
    when 'prospecto' then 'Prospecto' when 'contacto' then 'Primer contacto' when 'demo' then 'Demo del tablero'
    when 'propuesta' then 'Propuesta enviada' when 'negociacion' then 'Negociación'
    when 'ganada' then 'Ganada' when 'perdida' then 'Perdida' else p_etapa end
$$;

-- Al cambiar de etapa: fecha, probabilidad sugerida, historial y estado de la entidad.
create or replace function public.antes_de_guardar_oportunidad()
returns trigger language plpgsql set search_path = public as $$
begin
  new.actualizado_en := now();
  if tg_op = 'INSERT' or new.etapa is distinct from old.etapa then
    new.etapa_desde := now();
    if tg_op = 'INSERT' and new.probabilidad = 10 or tg_op = 'UPDATE' and new.probabilidad = old.probabilidad then
      new.probabilidad := public.prob_por_etapa(new.etapa);
    end if;
    if new.etapa <> 'perdida' then new.motivo_perdida := ''; end if;
  end if;
  return new;
end $$;

create trigger oportunidad_antes
  before insert or update on public.oportunidades
  for each row execute function public.antes_de_guardar_oportunidad();

create or replace function public.despues_de_guardar_oportunidad()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.eventos (oportunidad_id, tipo, detalle)
    values (new.id, 'etapa', 'Oportunidad creada en ' || public.etiqueta_etapa(new.etapa));
  elsif new.etapa is distinct from old.etapa then
    insert into public.eventos (oportunidad_id, tipo, detalle)
    values (new.id, 'etapa', public.etiqueta_etapa(old.etapa) || ' → ' || public.etiqueta_etapa(new.etapa)
      || case when new.etapa = 'perdida' and new.motivo_perdida <> '' then ' (' || new.motivo_perdida || ')' else '' end);
  end if;
  -- Estado comercial de la entidad según sus oportunidades.
  update public.entidades e set estado = case
      when exists (select 1 from public.oportunidades o where o.entidad_id = e.id and o.etapa = 'ganada') then 'cliente'
      when exists (select 1 from public.oportunidades o where o.entidad_id = e.id and o.etapa in ('propuesta', 'negociacion')) then 'negociacion'
      when exists (select 1 from public.oportunidades o where o.entidad_id = e.id and o.etapa not in ('perdida')) then 'prospecto'
      when exists (select 1 from public.oportunidades o where o.entidad_id = e.id) then 'perdido'
      else e.estado end,
    actualizado_en = now()
  where e.id = new.entidad_id;
  return null;
end $$;

create trigger oportunidad_despues
  after insert or update on public.oportunidades
  for each row execute function public.despues_de_guardar_oportunidad();

-- ---------------------------------------------------------------------------
-- Propuestas: consecutivo, versiones y aprobación
-- ---------------------------------------------------------------------------
create table public.consecutivos (
  anio integer primary key,
  ultimo integer not null default 0
);

create table public.propuestas (
  id uuid primary key default gen_random_uuid(),
  oportunidad_id uuid not null references public.oportunidades (id) on delete restrict,
  numero text not null unique,
  version integer not null default 1,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aprobada', 'rechazada')),
  estado_cliente text not null default 'sin_enviar'
    check (estado_cliente in ('sin_enviar', 'enviada', 'aceptada', 'no_aceptada')),
  paquete text not null default '',
  usuarios integer not null default 0,
  valor_implementacion numeric(14, 0) not null default 0,
  valor_mensual numeric(14, 0) not null default 0,
  valor_primer_anio numeric(14, 0) not null default 0,
  con_iva boolean not null default false,
  cotizacion jsonb not null,
  enviada_por uuid references public.perfiles (id) on delete set null,
  enviada_en timestamptz not null default now(),
  revisada_por uuid references public.perfiles (id) on delete set null,
  revisada_en timestamptz,
  comentario text not null default '',
  enviada_cliente_en timestamptz,
  vigente_hasta date,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index propuestas_oportunidad_idx on public.propuestas (oportunidad_id);
create index propuestas_estado_idx on public.propuestas (estado);

create table public.propuesta_versiones (
  id uuid primary key default gen_random_uuid(),
  propuesta_id uuid not null references public.propuestas (id) on delete cascade,
  version integer not null,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aprobada', 'rechazada', 'reemplazada')),
  paquete text not null default '',
  valor_mensual numeric(14, 0) not null default 0,
  valor_primer_anio numeric(14, 0) not null default 0,
  cotizacion jsonb not null,
  enviada_por uuid references public.perfiles (id) on delete set null,
  enviada_en timestamptz not null default now(),
  revisada_por uuid references public.perfiles (id) on delete set null,
  revisada_en timestamptz,
  comentario text not null default '',
  unique (propuesta_id, version)
);

-- ---------------------------------------------------------------------------
-- Tareas de seguimiento
-- ---------------------------------------------------------------------------
create table public.tareas (
  id uuid primary key default gen_random_uuid(),
  entidad_id uuid references public.entidades (id) on delete cascade,
  oportunidad_id uuid references public.oportunidades (id) on delete cascade,
  propuesta_id uuid references public.propuestas (id) on delete set null,
  titulo text not null check (length(trim(titulo)) > 0),
  tipo text not null default 'llamada' check (tipo in ('llamada', 'correo', 'reunion', 'demo', 'propuesta', 'otro')),
  vence date not null default current_date,
  hecha boolean not null default false,
  hecha_en timestamptz,
  resultado text not null default '',
  responsable_id uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  automatica boolean not null default false,
  creado_en timestamptz not null default now()
);
create index tareas_pendientes_idx on public.tareas (responsable_id, vence) where not hecha;
create index tareas_oportunidad_idx on public.tareas (oportunidad_id);

create or replace function public.antes_de_guardar_tarea()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.oportunidad_id is not null and new.entidad_id is null then
    select entidad_id into new.entidad_id from public.oportunidades where id = new.oportunidad_id;
  end if;
  if new.hecha and (tg_op = 'INSERT' or not old.hecha) then new.hecha_en := now(); end if;
  if not new.hecha then new.hecha_en := null; end if;
  return new;
end $$;

create trigger tarea_antes
  before insert or update on public.tareas
  for each row execute function public.antes_de_guardar_tarea();

-- ---------------------------------------------------------------------------
-- Configuración: tarifas del cotizador y datos del director
-- ---------------------------------------------------------------------------
create table public.configuracion (
  id integer primary key default 1 check (id = 1),
  tarifas jsonb not null default '{}'::jsonb,
  prefijo text not null default 'PAIH',
  cargo_director text not null default 'Director comercial',
  dias_seguimiento integer not null default 3 check (dias_seguimiento between 0 and 60),
  dias_sin_actividad integer not null default 15 check (dias_sin_actividad between 1 and 180),
  actualizado_en timestamptz not null default now()
);
insert into public.configuracion (id) values (1);

-- ---------------------------------------------------------------------------
-- Funciones del flujo de propuestas (las únicas que escriben en propuestas)
-- ---------------------------------------------------------------------------

-- Envía a aprobación: crea la propuesta con consecutivo nuevo o agrega una versión.
create or replace function public.enviar_propuesta(
  p_oportunidad uuid, p_propuesta uuid, p_cotizacion jsonb, p_resumen jsonb
) returns public.propuestas
language plpgsql security definer set search_path = public as $$
declare
  v_prop public.propuestas;
  v_anio integer := extract(year from (now() at time zone 'America/Bogota'))::integer;
  v_num integer;
  v_prefijo text;
  v_vig integer;
begin
  if not public.es_miembro() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_cotizacion is null or jsonb_typeof(p_cotizacion) <> 'object' then
    raise exception 'La cotización está vacía';
  end if;
  v_vig := coalesce(nullif(p_cotizacion #>> '{rates,vigencia_dias}', '')::numeric::integer, 30);

  if p_propuesta is null then
    perform 1 from public.oportunidades where id = p_oportunidad;
    if not found then raise exception 'La oportunidad no existe'; end if;
    select prefijo into v_prefijo from public.configuracion where id = 1;
    insert into public.consecutivos as c (anio, ultimo) values (v_anio, 1)
      on conflict (anio) do update set ultimo = c.ultimo + 1
      returning ultimo into v_num;
    insert into public.propuestas (oportunidad_id, numero, version, cotizacion, enviada_por)
    values (p_oportunidad, coalesce(nullif(v_prefijo, ''), 'PAIH') || '-' || v_anio || '-' || lpad(v_num::text, 4, '0'),
            1, p_cotizacion, auth.uid())
    returning * into v_prop;
  else
    select * into v_prop from public.propuestas where id = p_propuesta for update;
    if not found then raise exception 'La propuesta no existe'; end if;
    if v_prop.estado = 'pendiente' then raise exception 'La propuesta ya está en aprobación'; end if;
    update public.propuesta_versiones set estado = 'reemplazada'
      where propuesta_id = v_prop.id and estado = 'pendiente';
    -- La tarea "Ajustar la propuesta" queda resuelta con la nueva versión.
    update public.tareas set hecha = true
      where propuesta_id = v_prop.id and automatica and not hecha and titulo like 'Ajustar la propuesta%';
    v_prop.version := v_prop.version + 1;
  end if;

  update public.propuestas set
    version = v_prop.version,
    estado = 'pendiente',
    estado_cliente = 'sin_enviar',
    paquete = coalesce(p_resumen ->> 'paquete', ''),
    usuarios = coalesce((p_resumen ->> 'usuarios')::integer, 0),
    valor_implementacion = round(coalesce((p_resumen ->> 'implementacion')::numeric, 0)),
    valor_mensual = round(coalesce((p_resumen ->> 'mensual')::numeric, 0)),
    valor_primer_anio = round(coalesce((p_resumen ->> 'primer_anio')::numeric, 0)),
    con_iva = coalesce((p_resumen ->> 'iva')::boolean, false),
    cotizacion = p_cotizacion,
    enviada_por = auth.uid(),
    enviada_en = now(),
    revisada_por = null, revisada_en = null, comentario = '',
    enviada_cliente_en = null,
    vigente_hasta = (now() at time zone 'America/Bogota')::date + v_vig,
    actualizado_en = now()
  where id = v_prop.id
  returning * into v_prop;

  insert into public.propuesta_versiones (propuesta_id, version, paquete, valor_mensual, valor_primer_anio, cotizacion, enviada_por)
  values (v_prop.id, v_prop.version, v_prop.paquete, v_prop.valor_mensual, v_prop.valor_primer_anio, p_cotizacion, auth.uid());

  -- La oportunidad toma los valores de la última propuesta y avanza a "Propuesta" si estaba antes.
  update public.oportunidades set
    valor_mensual = v_prop.valor_mensual,
    valor_primer_anio = v_prop.valor_primer_anio,
    etapa = case when etapa in ('prospecto', 'contacto', 'demo') then 'propuesta' else etapa end
  where id = v_prop.oportunidad_id;

  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (v_prop.oportunidad_id, 'propuesta',
          'Propuesta ' || v_prop.numero || ' v' || v_prop.version || ' enviada a aprobación');
  return v_prop;
end $$;

-- El director comercial aprueba o rechaza la versión pendiente.
create or replace function public.revisar_propuesta(p_propuesta uuid, p_aprobar boolean, p_comentario text)
returns public.propuestas
language plpgsql security definer set search_path = public as $$
declare
  v_prop public.propuestas;
  v_txt text := trim(coalesce(p_comentario, ''));
begin
  if not public.puede_aprobar() then
    raise exception 'Solo el director comercial puede aprobar o rechazar propuestas' using errcode = '42501';
  end if;
  if not p_aprobar and v_txt = '' then raise exception 'Escriba por qué se rechaza'; end if;
  select * into v_prop from public.propuestas where id = p_propuesta for update;
  if not found then raise exception 'La propuesta no existe'; end if;
  if v_prop.estado <> 'pendiente' then raise exception 'La propuesta no está pendiente de aprobación'; end if;

  update public.propuestas set
    estado = case when p_aprobar then 'aprobada' else 'rechazada' end,
    revisada_por = auth.uid(), revisada_en = now(), comentario = v_txt, actualizado_en = now()
  where id = v_prop.id returning * into v_prop;

  update public.propuesta_versiones set
    estado = v_prop.estado, revisada_por = auth.uid(), revisada_en = now(), comentario = v_txt
  where propuesta_id = v_prop.id and version = v_prop.version;

  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (v_prop.oportunidad_id, 'propuesta',
          'Propuesta ' || v_prop.numero || ' v' || v_prop.version || case when p_aprobar then ' aprobada' else ' rechazada' end
          || case when v_txt <> '' then ': ' || v_txt else '' end);

  -- Tarea automática para quien la elaboró.
  insert into public.tareas (oportunidad_id, propuesta_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
  values (v_prop.oportunidad_id, v_prop.id,
          case when p_aprobar then 'Enviar la propuesta ' || v_prop.numero || ' al gerente'
               else 'Ajustar la propuesta ' || v_prop.numero || ' según el comentario del director' end,
          'propuesta', (now() at time zone 'America/Bogota')::date, coalesce(v_prop.enviada_por, auth.uid()), auth.uid(), true);
  return v_prop;
end $$;

-- Registra la respuesta del cliente: enviada, aceptada o no aceptada.
create or replace function public.estado_cliente_propuesta(p_propuesta uuid, p_estado text)
returns public.propuestas
language plpgsql security definer set search_path = public as $$
declare
  v_prop public.propuestas;
  v_dias integer;
begin
  if not public.es_miembro() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_estado not in ('sin_enviar', 'enviada', 'aceptada', 'no_aceptada') then raise exception 'Estado no válido'; end if;
  select * into v_prop from public.propuestas where id = p_propuesta for update;
  if not found then raise exception 'La propuesta no existe'; end if;
  if v_prop.estado <> 'aprobada' and p_estado <> 'sin_enviar' then
    raise exception 'Solo una propuesta aprobada se puede enviar al cliente';
  end if;

  update public.propuestas set
    estado_cliente = p_estado,
    enviada_cliente_en = case when p_estado = 'enviada' then now() when p_estado = 'sin_enviar' then null else enviada_cliente_en end,
    actualizado_en = now()
  where id = v_prop.id returning * into v_prop;

  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (v_prop.oportunidad_id, 'propuesta', 'Propuesta ' || v_prop.numero || ': ' ||
    case p_estado when 'enviada' then 'enviada al cliente' when 'aceptada' then 'aceptada por el cliente'
                  when 'no_aceptada' then 'no aceptada por el cliente' else 'marcada sin enviar' end);

  if p_estado = 'enviada' then
    -- Cierra la tarea "Enviar la propuesta" y agenda el seguimiento.
    update public.tareas set hecha = true
      where propuesta_id = v_prop.id and automatica and not hecha and titulo like 'Enviar la propuesta%';
    select dias_seguimiento into v_dias from public.configuracion where id = 1;
    insert into public.tareas (oportunidad_id, propuesta_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
    select v_prop.oportunidad_id, v_prop.id, 'Hacer seguimiento a la propuesta ' || v_prop.numero, 'llamada',
           (now() at time zone 'America/Bogota')::date + coalesce(v_dias, 3),
           coalesce(o.responsable_id, auth.uid()), auth.uid(), true
    from public.oportunidades o where o.id = v_prop.oportunidad_id;
    update public.oportunidades set etapa = 'propuesta'
      where id = v_prop.oportunidad_id and etapa in ('prospecto', 'contacto', 'demo');
  elsif p_estado = 'aceptada' then
    update public.oportunidades set etapa = 'ganada' where id = v_prop.oportunidad_id;
    update public.tareas set hecha = true where propuesta_id = v_prop.id and automatica and not hecha;
  end if;
  return v_prop;
end $$;

-- Tareas automáticas para oportunidades abiertas sin actividad. La app la llama al abrir el inicio.
create or replace function public.revisar_inactividad()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_dias integer;
  v_n integer;
begin
  if not public.es_miembro() then return 0; end if;
  select dias_sin_actividad into v_dias from public.configuracion where id = 1;
  with sin_actividad as (
    select o.id, o.responsable_id, o.titulo
    from public.oportunidades o
    where o.etapa not in ('ganada', 'perdida')
      and greatest(o.actualizado_en,
                   coalesce((select max(e.creado_en) from public.eventos e where e.oportunidad_id = o.id), o.creado_en),
                   coalesce((select max(t.hecha_en) from public.tareas t where t.oportunidad_id = o.id), o.creado_en))
          < now() - make_interval(days => v_dias)
      and not exists (select 1 from public.tareas t where t.oportunidad_id = o.id and not t.hecha)
  )
  insert into public.tareas (oportunidad_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
  select id, 'Retomar contacto: ' || v_dias || ' días sin actividad', 'llamada',
         (now() at time zone 'America/Bogota')::date, responsable_id, auth.uid(), true
  from sin_actividad;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- Seguridad: solo miembros activos del equipo ven y editan datos
-- ---------------------------------------------------------------------------
alter table public.perfiles enable row level security;
alter table public.entidades enable row level security;
alter table public.contactos enable row level security;
alter table public.oportunidades enable row level security;
alter table public.eventos enable row level security;
alter table public.propuestas enable row level security;
alter table public.propuesta_versiones enable row level security;
alter table public.tareas enable row level security;
alter table public.configuracion enable row level security;
alter table public.consecutivos enable row level security;

create policy perfiles_leer on public.perfiles for select to authenticated using (public.es_miembro() or id = auth.uid());
create policy perfiles_admin on public.perfiles for update to authenticated
  using (public.mi_rol() = 'admin') with check (public.mi_rol() = 'admin');

-- Cada quien puede cambiar su nombre y cargo, no su rol ni su estado.
create or replace function public.proteger_perfil()
returns trigger language plpgsql set search_path = public as $$
begin
  -- auth.uid() nulo = editor SQL de Supabase o clave de servicio: se permite.
  if auth.uid() is not null and coalesce(public.mi_rol() <> 'admin', true) and (new.rol is distinct from old.rol or new.activo is distinct from old.activo) then
    raise exception 'Solo un administrador cambia roles' using errcode = '42501';
  end if;
  if new.id = auth.uid() and old.rol = 'admin' and new.rol <> 'admin'
     and not exists (select 1 from public.perfiles where rol = 'admin' and activo and id <> new.id) then
    raise exception 'Debe quedar al menos un administrador';
  end if;
  return new;
end $$;
create trigger perfil_proteger before update on public.perfiles for each row execute function public.proteger_perfil();

create or replace function public.actualizar_mi_perfil(p_nombre text, p_cargo text)
returns void language sql security definer set search_path = public as $$
  update public.perfiles set nombre = trim(p_nombre), cargo = trim(p_cargo) where id = auth.uid();
$$;

create policy entidades_todo on public.entidades for all to authenticated
  using (public.es_miembro()) with check (public.es_miembro());
create policy contactos_todo on public.contactos for all to authenticated
  using (public.es_miembro()) with check (public.es_miembro());
create policy oportunidades_todo on public.oportunidades for all to authenticated
  using (public.es_miembro()) with check (public.es_miembro());
create policy tareas_todo on public.tareas for all to authenticated
  using (public.es_miembro()) with check (public.es_miembro());

create policy eventos_leer on public.eventos for select to authenticated using (public.es_miembro());
create policy eventos_notas on public.eventos for insert to authenticated
  with check (public.es_miembro() and tipo = 'nota' and autor_id = auth.uid());

-- Propuestas: lectura para el equipo; se escriben solo con las funciones de arriba.
create policy propuestas_leer on public.propuestas for select to authenticated using (public.es_miembro());
create policy versiones_leer on public.propuesta_versiones for select to authenticated using (public.es_miembro());

create policy config_leer on public.configuracion for select to authenticated using (public.es_miembro());
create policy config_editar on public.configuracion for update to authenticated
  using (public.puede_aprobar()) with check (public.puede_aprobar());

-- Sin acceso para usuarios anónimos.
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from anon;
revoke execute on all functions in schema public from public;
grant execute on function
  public.mi_rol(), public.es_miembro(), public.puede_aprobar(), public.prob_por_etapa(text), public.etiqueta_etapa(text),
  public.enviar_propuesta(uuid, uuid, jsonb, jsonb), public.revisar_propuesta(uuid, boolean, text),
  public.estado_cliente_propuesta(uuid, text), public.revisar_inactividad(), public.actualizar_mi_perfil(text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Vista para Power BI y reportes: embudo con valor ponderado
-- ---------------------------------------------------------------------------
create view public.v_embudo with (security_invoker = true) as
select
  o.id as oportunidad_id, o.titulo, o.etapa, public.etiqueta_etapa(o.etapa) as etapa_nombre,
  o.valor_mensual, o.valor_primer_anio, o.probabilidad,
  round(o.valor_mensual * o.probabilidad / 100.0) as valor_mensual_ponderado,
  o.cierre_estimado, o.motivo_perdida, o.etapa_desde, o.creado_en,
  e.id as entidad_id, e.nombre as entidad, e.tipo as tipo_entidad, e.ciudad, e.departamento, e.complejidad,
  p.nombre as responsable,
  (select count(*) from public.propuestas pr where pr.oportunidad_id = o.id) as propuestas
from public.oportunidades o
join public.entidades e on e.id = o.entidad_id
left join public.perfiles p on p.id = o.responsable_id;
