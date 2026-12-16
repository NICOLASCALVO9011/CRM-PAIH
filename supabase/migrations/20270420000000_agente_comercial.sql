-- Agente comercial con IA, tramo 1: prospectar.
-- Ejecutar después de 20270410000000_plan_ventas.sql (y en cualquier orden con 20270415 de Tesorería).
--
-- Qué hace:
--   1. Busca: toma los prestadores del REPS (reps_prestadores) que aún no están en el CRM, los filtra con los criterios
--      de Agente › Configuración y les da un puntaje por reglas (camas, complejidad, servicios, sedes, naturaleza).
--   2. Investiga: el servidor de Cloudflare (functions/api/agente.ts) le pide a la IA, por lotes (la mitad del precio),
--      que busque en internet cada prospecto y devuelva necesidades, señales, fuentes, clasificación y un correo.
--   3. Clasifica: A, B o C, mezclando el puntaje por reglas (40 %) y el encaje que encontró la IA (60 %).
--   4. Bandeja: una persona con el permiso «agente» aprueba (crea entidad, contacto, oportunidad, nota y tarea) o
--      descarta. Sin aprobación no se registra ni se envía nada.
--
-- Corre solo en los días y la hora configurados: pg_cron llama procesar_agente() cada 15 minutos y esta le avisa al
-- servidor por HTTP (pg_net) con una clave que vive en el Vault de Supabase y en Cloudflare (AGENTE_CLAVE). Otro
-- servidor solo tendría que llamar procesar_agente() cada 15 minutos, o POST /api/agente con la clave.
-- La clave de la IA (ANTHROPIC_API_KEY) solo vive en Cloudflare.

-- ---------------------------------------------------------------------------
-- 1. Permiso «agente» (se suma a la lista que exista, sin borrar otros permisos nuevos)
-- ---------------------------------------------------------------------------
do $$
declare
  v text[] := public.permisos_validos();
begin
  if not ('agente' = any (v)) then
    v := v || array['agente'];
    execute format(
      'create or replace function public.permisos_validos() returns text[] language sql immutable as %L',
      'select ' || quote_literal(v::text) || '::text[]');
  end if;
end $$;

insert into public.permisos_rol (rol, permiso, permitido)
values ('director', 'agente', true), ('comercial', 'agente', false)
on conflict (rol, permiso) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Configuración (una sola fila). La edita quien tiene «Funciones de gerencia».
-- ---------------------------------------------------------------------------
create table if not exists public.agente_config (
  id smallint primary key default 1 check (id = 1),
  activo boolean not null default false,
  modelo text not null default 'claude-opus-5-5' check (modelo in ('claude-opus-5-5', 'claude-sonnet-5-5')),
  -- Días de la semana (1 = lunes … 7 = domingo) y hora de Colombia en que corre solo.
  dias smallint[] not null default '{1}' check (dias <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  hora smallint not null default 6 check (hora between 0 and 23),
  por_corrida smallint not null default 10 check (por_corrida between 1 and 50),
  tope_mes integer not null default 100 check (tope_mes between 0 and 2000),
  busquedas smallint not null default 4 check (busquedas between 1 and 8),
  -- Criterios para escoger prospectos del REPS. Vacío = todos.
  departamentos text[] not null default '{}' check (cardinality(departamentos) <= 33),
  min_camas integer not null default 0 check (min_camas between 0 and 5000),
  naturalezas text[] not null default '{}' check (naturalezas <@ array['publica', 'privada', 'mixta']),
  complejidades text[] not null default '{}' check (complejidades <@ array['Baja', 'Mediana', 'Alta']),
  -- Qué debe buscar la IA y cómo es el cliente ideal (texto interno, no va a los clientes).
  perfil_ideal text not null default
    'Clínicas y hospitales de Colombia de mediana o alta complejidad que necesiten indicadores confiables de facturación, cartera, glosas, ocupación y costos, y que hoy los armen a mano en Excel. Señales a favor: crecimiento, apertura de servicios o sedes, cambio de gerente, problemas de cartera o glosas, auditorías de la Supersalud, interés en transformación digital, contratación de tecnología. Señales en contra: red que ya tiene inteligencia de negocios propia o un proveedor de tableros reciente.'
    check (length(perfil_ideal) <= 3000),
  -- Software hospitalario de su cliente ideal. Solo para investigar: nunca aparece en los correos.
  sistema_objetivo text not null default '' check (length(sistema_objetivo) <= 100),
  -- A quién quedan asignadas las oportunidades aprobadas (vacío = quien aprueba).
  responsable_id uuid references public.perfiles (id) on delete set null,
  actualizado_en timestamptz not null default now()
);
insert into public.agente_config (id) values (1) on conflict (id) do nothing;

alter table public.agente_config enable row level security;
drop policy if exists agente_config_leer on public.agente_config;
create policy agente_config_leer on public.agente_config for select to authenticated
  using ((select public.es_miembro()) and ((select public.tiene_permiso('agente')) or (select public.puede_aprobar())));
drop policy if exists agente_config_cambiar on public.agente_config;
create policy agente_config_cambiar on public.agente_config for update to authenticated
  using ((select public.puede_aprobar())) with check ((select public.puede_aprobar()));
revoke all on public.agente_config from anon;
revoke insert, delete, truncate on public.agente_config from authenticated;

create or replace function public.sellar_agente_config()
returns trigger language plpgsql set search_path = public as $$
begin
  new.id := 1;
  new.actualizado_en := now();
  new.sistema_objetivo := trim(new.sistema_objetivo);
  new.dias := (select coalesce(array_agg(distinct d order by d), '{}') from unnest(new.dias) d);
  new.departamentos := (select coalesce(array_agg(distinct d order by d), '{}') from unnest(new.departamentos) d where d ~ '^[0-9]{2}$');
  return new;
end $$;
drop trigger if exists sellar_agente_config on public.agente_config;
create trigger sellar_agente_config before insert or update on public.agente_config
  for each row execute function public.sellar_agente_config();

-- ---------------------------------------------------------------------------
-- 3. Corridas y prospectos
-- ---------------------------------------------------------------------------
create table if not exists public.agente_corridas (
  id uuid primary key default gen_random_uuid(),
  origen text not null check (origen in ('programada', 'manual')),
  perfil_id uuid references public.perfiles (id) on delete set null,
  estado text not null default 'preparando' check (estado in ('preparando', 'en_proceso', 'terminada', 'error')),
  lote_id text not null default '' check (length(lote_id) <= 100),
  modelo text not null default '',
  candidatos integer not null default 0,
  investigados integer not null default 0,
  errores integer not null default 0,
  costo_usd numeric(10, 4) not null default 0 check (costo_usd >= 0),
  error text not null default '' check (length(error) <= 500),
  creado_en timestamptz not null default now(),
  enviada_en timestamptz,
  terminada_en timestamptz
);
create index if not exists agente_corridas_fecha_idx on public.agente_corridas (creado_en desc);

create table if not exists public.agente_prospectos (
  id uuid primary key default gen_random_uuid(),
  codigo_habilitacion text not null unique check (codigo_habilitacion ~ '^[0-9]{10,12}$'),
  nombre text not null check (length(trim(nombre)) between 1 and 300),
  nit_base text not null default '',
  departamento text not null default '',
  municipio text not null default '',
  camas integer,
  complejidad text not null default '',
  naturaleza text not null default '',
  -- Copia del prestador del REPS en el momento de escogerlo (para crear la entidad al aprobar).
  datos_reps jsonb not null default '{}' check (length(datos_reps::text) <= 6000),
  puntaje_reglas smallint not null default 0 check (puntaje_reglas between 0 and 100),
  razones_reglas text[] not null default '{}',
  estado text not null default 'en_cola'
    check (estado in ('en_cola', 'investigado', 'aprobado', 'descartado', 'error', 'reintentar')),
  corrida_id uuid references public.agente_corridas (id) on delete set null,
  intentos smallint not null default 0,
  puntaje_ia smallint check (puntaje_ia between 0 and 100),
  puntaje smallint check (puntaje between 0 and 100),
  clasificacion text check (clasificacion in ('A', 'B', 'C')),
  investigacion jsonb check (investigacion is null or length(investigacion::text) <= 20000),
  correo jsonb check (correo is null or length(correo::text) <= 6000),
  alerta text not null default '' check (length(alerta) <= 300),
  modelo text not null default '',
  tokens_entrada integer not null default 0 check (tokens_entrada >= 0),
  tokens_salida integer not null default 0 check (tokens_salida >= 0),
  busquedas integer not null default 0 check (busquedas >= 0),
  costo_usd numeric(10, 4) not null default 0 check (costo_usd between 0 and 50),
  error text not null default '' check (length(error) <= 500),
  investigado_en timestamptz,
  entidad_id uuid references public.entidades (id) on delete set null,
  oportunidad_id uuid references public.oportunidades (id) on delete set null,
  revisado_por uuid references public.perfiles (id) on delete set null,
  revisado_en timestamptz,
  motivo_descarte text not null default '' check (length(motivo_descarte) <= 300),
  correo_enviado_en timestamptz,
  creado_en timestamptz not null default now()
);
create index if not exists agente_prospectos_estado_idx on public.agente_prospectos (estado, puntaje desc nulls last);
create index if not exists agente_prospectos_corrida_idx on public.agente_prospectos (corrida_id);

alter table public.agente_corridas enable row level security;
alter table public.agente_prospectos enable row level security;
drop policy if exists agente_corridas_leer on public.agente_corridas;
create policy agente_corridas_leer on public.agente_corridas for select to authenticated
  using ((select public.es_miembro()) and ((select public.tiene_permiso('agente')) or (select public.puede_aprobar())));
drop policy if exists agente_prospectos_leer on public.agente_prospectos;
create policy agente_prospectos_leer on public.agente_prospectos for select to authenticated
  using ((select public.es_miembro()) and ((select public.tiene_permiso('agente')) or (select public.puede_aprobar())));
-- Nadie escribe directo: todo pasa por las funciones de abajo.
revoke all on public.agente_corridas, public.agente_prospectos from anon;
revoke insert, update, delete, truncate on public.agente_corridas, public.agente_prospectos from authenticated;

-- Auditoría de la configuración y de las decisiones sobre prospectos (pestaña Seguridad › Auditoría).
drop trigger if exists auditar on public.agente_config;
create trigger auditar after insert or update or delete on public.agente_config
  for each row execute function public.auditar('id');

-- ---------------------------------------------------------------------------
-- 4. ¿Quién llama? Con clave (servidor programado) o con la sesión de una persona con el permiso.
-- ---------------------------------------------------------------------------
create or replace function public.agente_clave_valida(p_clave text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v text;
begin
  if p_clave is null or length(p_clave) < 32 then return false; end if;
  begin
    select decrypted_secret into v from vault.decrypted_secrets where name = 'agente_clave' limit 1;
  exception when others then
    return false;
  end;
  return v is not null and length(v) >= 32 and v = p_clave;
end $$;

create or replace function public.agente_autorizar(p_clave text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p_clave is not null then
    if not public.agente_clave_valida(p_clave) then
      raise exception 'Clave del agente no válida.' using errcode = '42501';
    end if;
  elsif not (public.es_miembro() and public.tiene_permiso('agente')) then
    raise exception 'Su rol no tiene el agente comercial. El administrador lo activa en Seguridad › Roles y permisos.' using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Puntaje por reglas (0 a 100) y razones, sin IA. Fácil de portar: solo aritmética.
-- ---------------------------------------------------------------------------
create or replace function public.agente_puntaje(r public.reps_prestadores, c public.agente_config)
returns table (puntaje integer, razones text[])
language plpgsql immutable set search_path = public as $$
declare
  p integer := 0;
  z text[] := '{}';
begin
  -- Tamaño (hasta 35)
  if coalesce(r.camas, 0) >= 100 then p := p + 35; z := array_append(z, (format('%s camas', r.camas))::text);
  elsif coalesce(r.camas, 0) >= 50 then p := p + 28; z := array_append(z, (format('%s camas', r.camas))::text);
  elsif coalesce(r.camas, 0) >= 20 then p := p + 20; z := array_append(z, (format('%s camas', r.camas))::text);
  elsif coalesce(r.camas, 0) >= 1 then p := p + 10; z := array_append(z, (format('%s camas', r.camas))::text);
  end if;
  -- Complejidad (hasta 25)
  p := p + case r.complejidad when 'Alta' then 25 when 'Mediana' then 18 when 'Baja' then 6 else 8 end;
  if r.complejidad <> '' then z := array_append(z, (('complejidad ' || lower(r.complejidad)))::text); end if;
  -- Servicios que generan muchos datos (hasta 15)
  if coalesce(r.camas_uci, 0) > 0 or 'Cuidado intensivo' = any (r.servicios_clave) then p := p + 8; z := array_append(z, ('tiene UCI')::text); end if;
  if 'Urgencias' = any (r.servicios_clave) then p := p + 4; z := array_append(z, ('urgencias')::text); end if;
  if 'Cirugía' = any (r.servicios_clave) then p := p + 3; end if;
  -- Varias sedes (hasta 10)
  if coalesce(r.sedes, 1) >= 3 then p := p + 10; z := array_append(z, (format('%s sedes', r.sedes))::text);
  elsif coalesce(r.sedes, 1) = 2 then p := p + 5; z := array_append(z, ('2 sedes')::text);
  end if;
  -- Naturaleza preferida (hasta 15)
  if cardinality(c.naturalezas) = 0 then p := p + 8;
  elsif r.naturaleza = any (c.naturalezas) then p := p + 15; z := array_append(z, (case r.naturaleza when 'publica' then 'pública' else r.naturaleza end)::text);
  end if;
  return query select least(100, p), z;
end $$;

-- Prestadores que cumplen los criterios, con su puntaje, de mayor a menor. Excluye los que ya están en el CRM, los que
-- el agente ya investigó (salvo los marcados para reintentar o con error y menos de 3 intentos) y los profesionales
-- independientes.
create or replace function public.agente_candidatos_internos(p_limite integer)
returns table (prestador public.reps_prestadores, puntaje integer, razones text[])
language sql stable security definer set search_path = public as $$
  select r, s.puntaje, s.razones
  from public.agente_config c
  cross join public.reps_prestadores r
  cross join lateral public.agente_puntaje(r, c) s
  where c.id = 1
    and (cardinality(c.departamentos) = 0 or left(r.municipio_codigo, 2) = any (c.departamentos))
    and coalesce(r.camas, 0) >= c.min_camas
    and (cardinality(c.naturalezas) = 0 or r.naturaleza = any (c.naturalezas))
    and (cardinality(c.complejidades) = 0 or r.complejidad = any (c.complejidades))
    and r.clase !~* 'independiente'
    and not exists (
      select 1 from public.entidades e
      where e.reps_codigo = r.codigo_habilitacion
         or (r.nit_base <> '' and e.nit <> '' and split_part(e.nit, '-', 1) = r.nit_base))
    and not exists (
      select 1 from public.agente_prospectos a
      where a.codigo_habilitacion = r.codigo_habilitacion
        and not (a.estado = 'reintentar' or (a.estado = 'error' and a.intentos < 3)))
    -- Un prestador por NIT: el de más camas.
    and not exists (
      select 1 from public.reps_prestadores r2
      where r.nit_base <> '' and r2.nit_base = r.nit_base and r2.codigo_habilitacion <> r.codigo_habilitacion
        and (coalesce(r2.camas, 0), r2.codigo_habilitacion) > (coalesce(r.camas, 0), r.codigo_habilitacion))
  order by s.puntaje desc, r.camas desc nulls last, r.nombre
  limit least(greatest(coalesce(p_limite, 10), 1), 200)
$$;

-- Vista previa para la pantalla de configuración: quiénes entrarían en la próxima corrida.
create or replace function public.agente_vista_previa(p_limite integer default 20)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.es_miembro() and (public.tiene_permiso('agente') or public.puede_aprobar())) then
    raise exception 'Sin acceso al agente comercial.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'total', (select count(*) from public.agente_candidatos_internos(200)),
    'lista', (select coalesce(jsonb_agg(jsonb_build_object(
                'codigo', (x.prestador).codigo_habilitacion, 'nombre', (x.prestador).nombre,
                'municipio', (x.prestador).municipio, 'departamento', (x.prestador).departamento,
                'camas', (x.prestador).camas, 'complejidad', (x.prestador).complejidad,
                'naturaleza', (x.prestador).naturaleza, 'puntaje', x.puntaje, 'razones', to_jsonb(x.razones))), '[]')
              from public.agente_candidatos_internos(least(greatest(coalesce(p_limite, 20), 1), 50)) x)
  );
end $$;

-- ---------------------------------------------------------------------------
-- 6. Corridas: iniciar, lote enviado, guardar cada resultado y cerrar
-- ---------------------------------------------------------------------------
create or replace function public.agente_usados_mes()
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.agente_prospectos
  where estado <> 'error'
    and coalesce(investigado_en, creado_en) >= (date_trunc('month', now() at time zone 'America/Bogota') at time zone 'America/Bogota')
$$;

create or replace function public.agente_iniciar_corrida(p_origen text, p_clave text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.agente_config;
  v_corrida uuid;
  v_n integer;
  v_cand jsonb;
  v_firma jsonb;
begin
  perform public.agente_autorizar(p_clave);
  if p_origen not in ('programada', 'manual') or (p_origen = 'programada' and p_clave is null) then
    raise exception 'Origen no válido.' using errcode = '22023';
  end if;
  select * into c from public.agente_config where id = 1;
  if not coalesce(c.activo, false) then
    raise exception 'El agente comercial está apagado. Se enciende en Agente › Configuración.' using errcode = '55000';
  end if;

  perform pg_advisory_xact_lock(hashtext('agente_corridas'));
  -- Las corridas colgadas más de un día se dan por fallidas.
  update public.agente_corridas set estado = 'error', error = 'La corrida no terminó en 24 horas.', terminada_en = now()
  where estado in ('preparando', 'en_proceso') and creado_en < now() - interval '24 hours';
  update public.agente_prospectos a set estado = 'error', intentos = intentos + 1, error = 'La corrida no terminó.'
  where a.estado = 'en_cola' and not exists (
    select 1 from public.agente_corridas k where k.id = a.corrida_id and k.estado in ('preparando', 'en_proceso'));
  if exists (select 1 from public.agente_corridas where estado in ('preparando', 'en_proceso')) then
    raise exception 'Ya hay una corrida en curso. Espere a que termine (los resultados suelen llegar en menos de una hora).' using errcode = '55000';
  end if;

  v_n := least(c.por_corrida, c.tope_mes - public.agente_usados_mes());
  if v_n <= 0 then
    raise exception 'Se llegó al tope de % prospectos investigados este mes. Se puede subir en Agente › Configuración.', c.tope_mes using errcode = '54000';
  end if;

  insert into public.agente_corridas (origen, perfil_id, modelo)
  values (p_origen, case when p_clave is null then auth.uid() end, c.modelo)
  returning id into v_corrida;

  insert into public.agente_prospectos as a (codigo_habilitacion, nombre, nit_base, departamento, municipio, camas, complejidad,
    naturaleza, datos_reps, puntaje_reglas, razones_reglas, estado, corrida_id, intentos)
  select (x.prestador).codigo_habilitacion, (x.prestador).nombre, (x.prestador).nit_base, (x.prestador).departamento,
         (x.prestador).municipio, (x.prestador).camas, (x.prestador).complejidad, (x.prestador).naturaleza,
         to_jsonb(x.prestador) - array['carga', 'cargado_por', 'cargado_en'], x.puntaje, x.razones, 'en_cola', v_corrida, 0
  from public.agente_candidatos_internos(v_n) x
  on conflict (codigo_habilitacion) do update
    set estado = 'en_cola', corrida_id = excluded.corrida_id, datos_reps = excluded.datos_reps,
        puntaje_reglas = excluded.puntaje_reglas, razones_reglas = excluded.razones_reglas, error = '',
        intentos = case when a.estado = 'reintentar' then 0 else a.intentos end;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id,
           -- Solo datos públicos del prestador: sin teléfono ni correo.
           'prestador', jsonb_build_object(
             'nombre', a.nombre, 'razon_social', a.datos_reps ->> 'razon_social', 'nit', nullif(a.nit_base, ''),
             'municipio', a.municipio, 'departamento', a.departamento, 'naturaleza', a.naturaleza,
             'es_ese', (a.datos_reps ->> 'es_ese')::boolean, 'clase', a.datos_reps ->> 'clase',
             'nivel', a.datos_reps ->> 'nivel', 'complejidad', a.complejidad, 'camas', a.camas,
             'camas_uci', (a.datos_reps ->> 'camas_uci')::integer, 'sedes', (a.datos_reps ->> 'sedes')::integer,
             'servicios_destacados', a.datos_reps -> 'servicios_clave', 'gerente_registrado', nullif(a.datos_reps ->> 'gerente', ''),
             'direccion', nullif(a.datos_reps ->> 'direccion', '')),
           'puntaje_reglas', a.puntaje_reglas) order by a.puntaje_reglas desc), '[]')
    into v_cand
  from public.agente_prospectos a where a.corrida_id = v_corrida and a.estado = 'en_cola';

  if jsonb_array_length(v_cand) = 0 then
    update public.agente_corridas set estado = 'terminada', terminada_en = now(),
      error = 'No hay prestadores nuevos que cumplan los criterios. Cargue el REPS o amplíe los criterios.'
    where id = v_corrida;
    return jsonb_build_object('corrida_id', v_corrida, 'candidatos', '[]'::jsonb);
  end if;

  update public.agente_corridas set candidatos = jsonb_array_length(v_cand) where id = v_corrida;

  select jsonb_build_object('nombre', p.nombre, 'cargo', p.cargo) into v_firma
  from public.perfiles p where p.id = coalesce(c.responsable_id, auth.uid());

  return jsonb_build_object(
    'corrida_id', v_corrida,
    'modelo', c.modelo,
    'busquedas', c.busquedas,
    'empresa', public.nombre_empresa(),
    'perfil_ideal', c.perfil_ideal,
    'sistema_objetivo', c.sistema_objetivo,
    'instrucciones', (select asistente_instrucciones from public.configuracion where id = 1),
    'firma', v_firma,
    'candidatos', v_cand
  );
end $$;

create or replace function public.agente_lote_enviado(p_corrida uuid, p_lote text, p_clave text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.agente_autorizar(p_clave);
  if p_lote is null or p_lote !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'Lote no válido.' using errcode = '22023';
  end if;
  update public.agente_corridas set estado = 'en_proceso', lote_id = p_lote, enviada_en = now()
  where id = p_corrida and estado = 'preparando';
end $$;

-- Lotes enviados que falta recoger.
create or replace function public.agente_lotes_pendientes(p_clave text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.agente_autorizar(p_clave);
  return (select coalesce(jsonb_agg(jsonb_build_object('corrida_id', id, 'lote_id', lote_id, 'modelo', modelo)
                                    order by creado_en), '[]')
          from public.agente_corridas where estado = 'en_proceso' and lote_id <> '');
end $$;

-- Clasificación final: 40 % reglas + 60 % encaje de la IA.
create or replace function public.agente_clasificar(p_reglas integer, p_ia integer)
returns table (puntaje integer, clasificacion text)
language sql immutable as $$
  select v, case when v >= 70 then 'A' when v >= 45 then 'B' else 'C' end
  from (select round(0.4 * coalesce(p_reglas, 0) + 0.6 * coalesce(p_ia, 0))::integer as v) x
$$;

-- ¿El texto nombra el software de la entidad? (regla: nunca en textos para clientes)
create or replace function public.agente_nombra_sistema(p_texto text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select c.sistema_objetivo <> ''
                          and position(lower(c.sistema_objetivo) in lower(coalesce(p_texto, ''))) > 0
                   from public.agente_config c where c.id = 1), false)
$$;

create or replace function public.agente_guardar(
  p_prospecto uuid, p_ok boolean, p_resultado jsonb, p_error text, p_modelo text,
  p_tokens_entrada integer, p_tokens_salida integer, p_busquedas integer, p_costo_usd numeric, p_clave text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  a public.agente_prospectos;
  v_ia integer;
  v_cls record;
  v_correo jsonb;
  v_alerta text := '';
begin
  perform public.agente_autorizar(p_clave);
  select * into a from public.agente_prospectos where id = p_prospecto and estado = 'en_cola' for update;
  if a.id is null then
    return;  -- ya se guardó (el lote se puede recoger dos veces sin daño)
  end if;

  if p_ok and jsonb_typeof(p_resultado) = 'object' then
    v_ia := least(100, greatest(0, coalesce((p_resultado ->> 'encaje')::integer, 0)));
    select * into v_cls from public.agente_clasificar(a.puntaje_reglas, v_ia);
    v_correo := p_resultado -> 'correo';
    if public.agente_nombra_sistema((v_correo ->> 'asunto') || ' ' || (v_correo ->> 'cuerpo')) then
      v_alerta := 'El correo nombra el software de la entidad. Edítelo antes de aprobar.';
    end if;
    update public.agente_prospectos
    set estado = 'investigado', puntaje_ia = v_ia, puntaje = v_cls.puntaje, clasificacion = v_cls.clasificacion,
        investigacion = p_resultado - 'correo', correo = v_correo, alerta = v_alerta, error = '', investigado_en = now()
    where id = a.id;
  else
    update public.agente_prospectos
    set estado = 'error', intentos = intentos + 1, error = left(coalesce(nullif(p_error, ''), 'Error'), 500), investigado_en = now()
    where id = a.id;
  end if;

  update public.agente_prospectos
  set modelo = left(coalesce(p_modelo, ''), 60),
      tokens_entrada = tokens_entrada + greatest(0, coalesce(p_tokens_entrada, 0)),
      tokens_salida = tokens_salida + greatest(0, coalesce(p_tokens_salida, 0)),
      busquedas = busquedas + greatest(0, coalesce(p_busquedas, 0)),
      costo_usd = least(50, costo_usd + greatest(0, coalesce(p_costo_usd, 0)))
  where id = a.id;

  update public.agente_corridas k
  set investigados = investigados + case when p_ok then 1 else 0 end,
      errores = errores + case when p_ok then 0 else 1 end,
      costo_usd = costo_usd + greatest(0, coalesce(p_costo_usd, 0))
  where k.id = a.corrida_id;
end $$;

create or replace function public.agente_cerrar_corrida(p_corrida uuid, p_ok boolean, p_error text default '', p_clave text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.agente_autorizar(p_clave);
  update public.agente_prospectos set estado = 'error', intentos = intentos + 1,
    error = left(coalesce(nullif(p_error, ''), 'Sin resultado en el lote.'), 500)
  where corrida_id = p_corrida and estado = 'en_cola';
  update public.agente_corridas
  set estado = case when p_ok then 'terminada' else 'error' end, error = left(coalesce(p_error, ''), 500), terminada_en = now(),
      errores = (select count(*) from public.agente_prospectos where corrida_id = p_corrida and estado = 'error')
  where id = p_corrida and estado in ('preparando', 'en_proceso');
end $$;

-- ---------------------------------------------------------------------------
-- 7. Bandeja: aprobar, descartar, reintentar y marcar el correo como enviado
-- ---------------------------------------------------------------------------
create or replace function public.agente_aprobar(
  p_prospecto uuid,
  p_asunto text,
  p_cuerpo text,
  p_contacto_nombre text,
  p_contacto_cargo text,
  p_contacto_correo text,
  p_responsable uuid default null,
  p_contacto_tratamiento text default ''
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a public.agente_prospectos;
  r jsonb;
  c public.agente_config;
  v_resp uuid;
  v_ent uuid;
  v_opp uuid;
  v_tarea uuid;
  v_nombre text := trim(coalesce(p_contacto_nombre, ''));
  v_cargo text := trim(coalesce(p_contacto_cargo, ''));
  v_correo text := lower(trim(coalesce(p_contacto_correo, '')));
  v_trat text := trim(coalesce(p_contacto_tratamiento, ''));
  v_inv jsonb;
  v_nota text;
begin
  perform public.agente_autorizar(null);
  select * into a from public.agente_prospectos where id = p_prospecto for update;
  if a.id is null then raise exception 'El prospecto no existe.' using errcode = '22023'; end if;
  if a.estado <> 'investigado' then
    raise exception 'Este prospecto ya fue revisado o todavía no tiene investigación.' using errcode = '55000';
  end if;
  if length(trim(coalesce(p_asunto, ''))) not between 3 and 200 or length(trim(coalesce(p_cuerpo, ''))) not between 20 and 4000 then
    raise exception 'Revise el asunto (3 a 200 letras) y el texto del correo (20 a 4.000).' using errcode = '22023';
  end if;
  if public.agente_nombra_sistema(p_asunto || ' ' || p_cuerpo) then
    raise exception 'El correo nombra el software de gestión de la entidad. Quítelo antes de aprobar.' using errcode = '22023';
  end if;
  if v_correo <> '' and v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'El correo del contacto no es válido.' using errcode = '22023';
  end if;
  if length(v_nombre) > 150 or length(v_cargo) > 150 or length(v_trat) > 40 then
    raise exception 'El nombre o el cargo del contacto es muy largo.' using errcode = '22023';
  end if;

  r := a.datos_reps;
  if exists (select 1 from public.entidades e
             where e.reps_codigo = a.codigo_habilitacion
                or (a.nit_base <> '' and e.nit <> '' and split_part(e.nit, '-', 1) = a.nit_base)) then
    update public.agente_prospectos set estado = 'descartado', motivo_descarte = 'Ya estaba en el CRM.',
      revisado_por = auth.uid(), revisado_en = now() where id = a.id;
    raise exception 'Esta entidad ya está en el CRM (alguien la creó mientras tanto). El prospecto quedó descartado.' using errcode = '23505';
  end if;

  select * into c from public.agente_config where id = 1;
  -- Responsable: el elegido si puede reasignar; si no, el de la configuración o quien aprueba.
  v_resp := case when p_responsable is not null and public.tiene_permiso('reasignar')
                      and exists (select 1 from public.perfiles where id = p_responsable and activo)
                 then p_responsable else coalesce(c.responsable_id, auth.uid()) end;
  if not exists (select 1 from public.perfiles where id = v_resp and activo) then v_resp := auth.uid(); end if;

  v_inv := coalesce(a.investigacion, '{}');
  insert into public.entidades (nombre, nit, tipo, complejidad, ciudad, departamento, municipio_codigo, sedes, camas, origen,
                                responsable_id, reps_codigo, reps_revisado, notas)
  values (
    left(initcap(lower(a.nombre)), 200),
    case when a.nit_base ~ '^[0-9]{5,15}$' then a.nit_base || '-' || public.dv_nit(a.nit_base) else '' end,
    case when coalesce((r ->> 'es_ese')::boolean, false) or a.naturaleza = 'publica' then 'ese' else 'privada' end,
    case when a.complejidad in ('Baja', 'Mediana', 'Alta') then a.complejidad else 'Mediana' end,
    a.municipio, a.departamento, nullif(r ->> 'municipio_codigo', ''),
    greatest(1, coalesce((r ->> 'sedes')::integer, 1)), a.camas, 'prospeccion', v_resp, a.codigo_habilitacion, now(),
    left(concat_ws(E'\n',
      'Encontrada por el agente comercial (REPS ' || a.codigo_habilitacion || ').',
      case when coalesce(v_inv ->> 'sitio_web', '') <> '' then 'Sitio web: ' || (v_inv ->> 'sitio_web') end,
      case when coalesce(r ->> 'direccion', '') <> '' then 'Dirección: ' || (r ->> 'direccion') end,
      case when coalesce(r ->> 'telefono', '') <> '' then 'Teléfono: ' || (r ->> 'telefono') end), 2000))
  returning id into v_ent;

  if v_nombre <> '' then
    insert into public.contactos (entidad_id, tratamiento, nombre, cargo, correo, rol_compra, es_gerente, notas)
    values (v_ent, v_trat, left(v_nombre, 150), left(v_cargo, 150), v_correo,
            case when v_cargo ~* 'gerente|director general|representante legal' then 'gerente' else 'decisor' end,
            v_cargo ~* 'gerente|representante legal',
            'Contacto sugerido por el agente comercial.');
  end if;

  insert into public.oportunidades (entidad_id, titulo, etapa, responsable_id)
  values (v_ent, left('Tableros ' || public.nombre_empresa(), 200), 'prospecto', v_resp)
  returning id into v_opp;

  v_nota := concat_ws(E'\n\n',
    format('Investigación del agente comercial: clasificación %s (%s de 100).', a.clasificacion, a.puntaje),
    nullif(v_inv ->> 'resumen', ''),
    case when jsonb_array_length(coalesce(v_inv -> 'necesidades', '[]')) > 0 then
      'Necesidades: ' || (select string_agg(x, '; ') from jsonb_array_elements_text(v_inv -> 'necesidades') x) end,
    case when jsonb_array_length(coalesce(v_inv -> 'fuentes', '[]')) > 0 then
      'Fuentes: ' || (select string_agg(coalesce(f ->> 'titulo', '') || ' ' || coalesce(f ->> 'url', ''), E'\n')
                      from jsonb_array_elements(v_inv -> 'fuentes') f) end,
    'Correo aprobado — ' || trim(p_asunto) || E'\n' || trim(p_cuerpo));
  insert into public.eventos (oportunidad_id, tipo, detalle, autor_id)
  values (v_opp, 'nota', left(v_nota, 6000), auth.uid());

  insert into public.tareas (oportunidad_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
  values (v_opp, left('Enviar el correo de presentación' || case when v_nombre <> '' then ' a ' || v_nombre else '' end, 300),
          'correo', (now() at time zone 'America/Bogota')::date, v_resp, auth.uid(), true)
  returning id into v_tarea;

  update public.agente_prospectos
  set estado = 'aprobado', entidad_id = v_ent, oportunidad_id = v_opp, revisado_por = auth.uid(), revisado_en = now(), alerta = '',
      correo = jsonb_build_object('asunto', trim(p_asunto), 'cuerpo', trim(p_cuerpo),
                                  'destinatario', v_nombre, 'tratamiento', v_trat, 'cargo', v_cargo, 'correo', v_correo)
  where id = a.id;

  insert into public.auditoria (actor_id, tabla, registro_id, etiqueta, operacion, cambios)
  values (auth.uid(), 'agente_prospectos', a.id::text, left('Agente · aprobado · ' || a.nombre, 200), 'cambiar',
          jsonb_build_object('estado', jsonb_build_array('investigado', 'aprobado'),
                             'clasificacion', jsonb_build_array(null, a.clasificacion),
                             'oportunidad_id', jsonb_build_array(null, v_opp)));

  return jsonb_build_object('entidad_id', v_ent, 'oportunidad_id', v_opp, 'tarea_id', v_tarea);
end $$;

create or replace function public.agente_descartar(p_prospecto uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare
  a public.agente_prospectos;
begin
  perform public.agente_autorizar(null);
  if length(trim(coalesce(p_motivo, ''))) not between 3 and 300 then
    raise exception 'Escriba el motivo (3 a 300 letras): así el agente aprende qué no buscar.' using errcode = '22023';
  end if;
  update public.agente_prospectos set estado = 'descartado', motivo_descarte = trim(p_motivo),
    revisado_por = auth.uid(), revisado_en = now()
  where id = p_prospecto and estado in ('investigado', 'error') returning * into a;
  if a.id is null then raise exception 'Este prospecto ya fue revisado.' using errcode = '55000'; end if;
  insert into public.auditoria (actor_id, tabla, registro_id, etiqueta, operacion, cambios)
  values (auth.uid(), 'agente_prospectos', a.id::text, left('Agente · descartado · ' || a.nombre, 200), 'cambiar',
          jsonb_build_object('estado', jsonb_build_array('investigado', 'descartado'), 'motivo', jsonb_build_array(null, a.motivo_descarte)));
end $$;

-- Volver a investigar en la próxima corrida (por ejemplo, después de un error o de un descarte por equivocación).
create or replace function public.agente_reintentar(p_prospecto uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.agente_autorizar(null);
  update public.agente_prospectos set estado = 'reintentar', error = '', revisado_por = auth.uid(), revisado_en = now()
  where id = p_prospecto and estado in ('error', 'descartado', 'investigado');
  if not found then raise exception 'Este prospecto no se puede reintentar.' using errcode = '55000'; end if;
end $$;

-- El vendedor envió el correo aprobado desde su buzón: queda en el historial y se cierra la tarea.
create or replace function public.agente_marcar_enviado(p_prospecto uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  a public.agente_prospectos;
begin
  perform public.agente_autorizar(null);
  update public.agente_prospectos set correo_enviado_en = now()
  where id = p_prospecto and estado = 'aprobado' and correo_enviado_en is null returning * into a;
  if a.id is null then return; end if;
  if a.oportunidad_id is not null then
    insert into public.eventos (oportunidad_id, tipo, detalle, autor_id)
    values (a.oportunidad_id, 'nota', left('Correo de presentación enviado: ' || coalesce(a.correo ->> 'asunto', ''), 600), auth.uid());
    update public.tareas set hecha = true, resultado = 'Correo enviado desde la bandeja del agente.'
    where oportunidad_id = a.oportunidad_id and automatica and not hecha and tipo = 'correo'
      and titulo like 'Enviar el correo de presentación%';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Estado para la pantalla y clave de conexión
-- ---------------------------------------------------------------------------
create or replace function public.agente_estado()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_desde timestamptz := date_trunc('month', now() at time zone 'America/Bogota') at time zone 'America/Bogota';
  v_clave boolean := false;
begin
  if not (public.es_miembro() and (public.tiene_permiso('agente') or public.puede_aprobar())) then
    raise exception 'Sin acceso al agente comercial.' using errcode = '42501';
  end if;
  begin
    v_clave := exists (select 1 from vault.decrypted_secrets where name = 'agente_clave');
  exception when others then v_clave := false;
  end;
  return jsonb_build_object(
    'usados_mes', public.agente_usados_mes(),
    'costo_mes', (select coalesce(sum(costo_usd), 0) from public.agente_corridas where creado_en >= v_desde),
    'por_revisar', (select count(*) from public.agente_prospectos where estado = 'investigado'),
    'en_curso', (select to_jsonb(k) from public.agente_corridas k where estado in ('preparando', 'en_proceso') order by creado_en desc limit 1),
    'ultima', (select to_jsonb(k) from public.agente_corridas k order by creado_en desc limit 1),
    'clave', v_clave,
    'url_crm', (select url_crm <> '' from public.configuracion where id = 1),
    'reps', (select count(*) from public.reps_prestadores),
    'proxima', public.agente_proxima_corrida()
  );
end $$;

-- Generar (o cambiar) la clave que usa el servidor programado. Solo el administrador. Se muestra una sola vez.
create or replace function public.agente_generar_clave()
returns text language plpgsql security definer set search_path = public as $$
declare
  v text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_id uuid;
begin
  if public.mi_rol() is distinct from 'admin' or not public.es_miembro() then
    raise exception 'Solo el administrador genera la clave del agente.' using errcode = '42501';
  end if;
  select id into v_id from vault.decrypted_secrets where name = 'agente_clave' limit 1;
  if v_id is null then
    perform vault.create_secret(v, 'agente_clave', 'Clave del agente comercial (Cloudflare AGENTE_CLAVE)');
  else
    perform vault.update_secret(v_id, v);
  end if;
  perform public.registrar_bitacora('agente_clave', 'Agente comercial', jsonb_build_object('nueva', v_id is null));
  return v;
end $$;

-- ---------------------------------------------------------------------------
-- 9. Programación: ¿toca correr hoy? y aviso al servidor
-- ---------------------------------------------------------------------------
-- Próxima hora programada (para mostrarla en pantalla). Null si está apagado o sin días.
create or replace function public.agente_proxima_corrida(p_ahora timestamptz default now())
returns timestamptz language sql stable security definer set search_path = public as $$
  select min(((d::date) + make_time(c.hora, 0, 0)) at time zone 'America/Bogota')
  from public.agente_config c
  cross join generate_series((p_ahora at time zone 'America/Bogota')::date, (p_ahora at time zone 'America/Bogota')::date + 7, interval '1 day') d
  where c.id = 1 and c.activo and extract(isodow from d)::smallint = any (c.dias)
    and ((d::date) + make_time(c.hora, 0, 0)) at time zone 'America/Bogota' > p_ahora
$$;

-- ¿Toca iniciar la corrida programada? Hoy es un día elegido, ya pasó la hora (hasta 3 horas después, para ponerse al día)
-- y todavía no hubo corrida programada hoy.
create or replace function public.agente_toca(p_ahora timestamptz default now())
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select c.activo
       and extract(isodow from (p_ahora at time zone 'America/Bogota'))::smallint = any (c.dias)
       and extract(hour from (p_ahora at time zone 'America/Bogota'))::integer between c.hora and c.hora + 2
       and not exists (
         select 1 from public.agente_corridas k
         where k.origen = 'programada'
           and (k.creado_en at time zone 'America/Bogota')::date = (p_ahora at time zone 'America/Bogota')::date)
    from public.agente_config c where c.id = 1), false)
$$;

-- La llama pg_cron cada 15 minutos. Le avisa al servidor qué hacer: recoger lotes listos o iniciar la corrida del día.
create or replace function public.procesar_agente(p_ahora timestamptz default now())
returns text language plpgsql security definer set search_path = public as $$
declare
  v_url text;
  v_clave text;
  v_accion text;
begin
  select url_crm into v_url from public.configuracion where id = 1;
  if coalesce(v_url, '') = '' then return 'sin_url'; end if;
  begin
    select decrypted_secret into v_clave from vault.decrypted_secrets where name = 'agente_clave' limit 1;
  exception when others then v_clave := null;
  end;
  if v_clave is null then return 'sin_clave'; end if;

  if exists (select 1 from public.agente_corridas where estado = 'en_proceso' and lote_id <> '') then
    v_accion := 'revisar';
  elsif public.agente_toca(p_ahora) then
    v_accion := 'iniciar';
  else
    return 'nada';
  end if;
  perform net.http_post(
    url := rtrim(v_url, '/') || '/api/agente',
    body := jsonb_build_object('accion', v_accion),
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Agente-Clave', v_clave),
    timeout_milliseconds := 60000);
  return v_accion;
end $$;

-- Única puerta para el servidor programado (sin sesión): exige la clave del Vault y llama a las funciones de arriba.
create or replace function public.agente_servidor(p_clave text, p_accion text, p_datos jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d jsonb := coalesce(p_datos, '{}');
begin
  if not public.agente_clave_valida(p_clave) then
    raise exception 'Clave del agente no válida.' using errcode = '42501';
  end if;
  case p_accion
    when 'iniciar' then
      return public.agente_iniciar_corrida('programada', p_clave);
    when 'pendientes' then
      return public.agente_lotes_pendientes(p_clave);
    when 'lote_enviado' then
      perform public.agente_lote_enviado((d ->> 'corrida_id')::uuid, d ->> 'lote_id', p_clave);
    when 'guardar' then
      perform public.agente_guardar((d ->> 'prospecto_id')::uuid, coalesce((d ->> 'ok')::boolean, false), d -> 'resultado',
        d ->> 'error', d ->> 'modelo', (d ->> 'tokens_entrada')::integer, (d ->> 'tokens_salida')::integer,
        (d ->> 'busquedas')::integer, (d ->> 'costo_usd')::numeric, p_clave);
    when 'cerrar' then
      perform public.agente_cerrar_corrida((d ->> 'corrida_id')::uuid, coalesce((d ->> 'ok')::boolean, false), d ->> 'error', p_clave);
    else
      raise exception 'Acción no válida.' using errcode = '22023';
  end case;
  return '{}'::jsonb;
end $$;

-- ---------------------------------------------------------------------------
-- 10. Permisos de ejecución
-- ---------------------------------------------------------------------------
revoke execute on function public.agente_clave_valida(text), public.agente_autorizar(text),
  public.agente_puntaje(public.reps_prestadores, public.agente_config), public.agente_candidatos_internos(integer),
  public.agente_usados_mes(), public.agente_nombra_sistema(text), public.agente_toca(timestamptz),
  public.procesar_agente(timestamptz), public.sellar_agente_config()
  from public, anon, authenticated;
-- La puerta del servidor la puede llamar anon: sin la clave del Vault no hace nada.
revoke execute on function public.agente_servidor(text, text, jsonb) from public;
grant execute on function public.agente_servidor(text, text, jsonb) to anon, authenticated;
revoke execute on function public.agente_clasificar(integer, integer) from public, anon;
grant execute on function public.agente_clasificar(integer, integer) to authenticated;

-- Las que usa el servidor: con la sesión de una persona (botón «Ejecutar ahora» o «Revisar resultados»).
revoke execute on function public.agente_iniciar_corrida(text, text), public.agente_lote_enviado(uuid, text, text),
  public.agente_lotes_pendientes(text),
  public.agente_guardar(uuid, boolean, jsonb, text, text, integer, integer, integer, numeric, text),
  public.agente_cerrar_corrida(uuid, boolean, text, text)
  from public, anon;
grant execute on function public.agente_iniciar_corrida(text, text), public.agente_lote_enviado(uuid, text, text),
  public.agente_lotes_pendientes(text),
  public.agente_guardar(uuid, boolean, jsonb, text, text, integer, integer, integer, numeric, text),
  public.agente_cerrar_corrida(uuid, boolean, text, text)
  to authenticated;

revoke execute on function public.agente_vista_previa(integer), public.agente_aprobar(uuid, text, text, text, text, text, uuid, text),
  public.agente_descartar(uuid, text), public.agente_reintentar(uuid), public.agente_marcar_enviado(uuid),
  public.agente_estado(), public.agente_generar_clave(), public.agente_proxima_corrida(timestamptz)
  from public, anon;
grant execute on function public.agente_vista_previa(integer), public.agente_aprobar(uuid, text, text, text, text, text, uuid, text),
  public.agente_descartar(uuid, text), public.agente_reintentar(uuid), public.agente_marcar_enviado(uuid),
  public.agente_estado(), public.agente_generar_clave(), public.agente_proxima_corrida(timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Tarea programada: cada 15 minutos (a los 2, 17, 32 y 47).
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'paih-agente';
    perform cron.schedule('paih-agente', '2,17,32,47 * * * *', 'select public.procesar_agente()');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Arreglo de paso: la validación de tratamientos (20270416) quedó abierta al visitante anónimo.
-- La usa la regla de la tabla configuracion, que solo cambian personas con sesión.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.tratamientos_validos(jsonb)') is not null then
    revoke execute on function public.tratamientos_validos(jsonb) from public, anon;
    grant execute on function public.tratamientos_validos(jsonb) to authenticated;
  end if;
end $$;
