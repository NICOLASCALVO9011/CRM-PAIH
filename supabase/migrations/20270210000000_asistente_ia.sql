-- Asistente con IA: resume cada oportunidad, sugiere el siguiente paso y redacta correos.
-- Ejecutar después de 20270205000000_auditoria.sql.
--
-- Cómo funciona:
--   1. En la oportunidad, el comercial pide «Analizar» o «Redactar correo».
--   2. El servidor de Cloudflare (functions/api/asistente.ts) llama a asistente_iniciar() con la sesión del
--      usuario: aquí se revisan el permiso «asistente», que pueda ver la oportunidad, que el asistente esté
--      encendido y los topes de uso. Si todo está bien, se reserva la consulta y se devuelven los datos.
--   3. El servidor le pide el análisis a Claude (Anthropic) con la clave que solo vive en Cloudflare.
--   4. asistente_terminar() guarda el resultado, los tokens y el costo, y lo deja en la Auditoría.
-- La clave de Anthropic nunca pasa por el navegador ni por la base de datos.

-- ---------------------------------------------------------------------------
-- 1. Permiso «asistente» (se agrega a la lista que exista, sin borrar otros permisos nuevos)
-- ---------------------------------------------------------------------------
do $$
declare
  v text[] := public.permisos_validos();
begin
  if not ('asistente' = any (v)) then
    v := v || array['asistente'];
    execute format(
      'create or replace function public.permisos_validos() returns text[] language sql immutable as %L',
      'select ' || quote_literal(v::text) || '::text[]');
  end if;
end $$;

insert into public.permisos_rol (rol, permiso, permitido)
values ('director', 'asistente', true), ('comercial', 'asistente', true)
on conflict (rol, permiso) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Opciones (Configuración › Asistente IA). Viene apagado: se enciende después de poner la clave.
-- ---------------------------------------------------------------------------
alter table public.configuracion
  add column if not exists asistente_activo boolean not null default false,
  add column if not exists asistente_modelo text not null default 'claude-opus-5-5'
    check (asistente_modelo in ('claude-opus-5-5', 'claude-sonnet-5-5')),
  add column if not exists asistente_tope_mes integer not null default 300 check (asistente_tope_mes between 0 and 20000),
  add column if not exists asistente_tope_dia integer not null default 30 check (asistente_tope_dia between 1 and 500),
  add column if not exists asistente_instrucciones text not null default
    'PAIH vende tableros analíticos en Power BI para clínicas y hospitales de Colombia. Se paga una suscripción mensual anticipada y la propuesta incluye un periodo de acompañamiento profesional. Los módulos que no entran en el paquete se ofrecen como «Opción de compra». En los textos para el cliente no nombre el software de gestión hospitalaria (ERP o HIS) de la entidad por su marca.'
    check (length(asistente_instrucciones) <= 3000);

-- ---------------------------------------------------------------------------
-- 3. Registro de cada consulta
-- ---------------------------------------------------------------------------
create table if not exists public.asistente_uso (
  id uuid primary key default gen_random_uuid(),
  creado_en timestamptz not null default now(),
  terminado_en timestamptz,
  perfil_id uuid references public.perfiles (id) on delete set null default auth.uid(),
  oportunidad_id uuid references public.oportunidades (id) on delete cascade,
  tipo text not null check (tipo in ('analisis', 'correo')),
  indicacion text not null default '' check (length(indicacion) <= 500),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'listo', 'error')),
  modelo text not null default '',
  tokens_entrada integer not null default 0 check (tokens_entrada >= 0),
  tokens_salida integer not null default 0 check (tokens_salida >= 0),
  costo_usd numeric(10, 4) not null default 0 check (costo_usd between 0 and 50),
  resultado jsonb,
  error text not null default '' check (length(error) <= 500),
  constraint asistente_resultado_tamano check (resultado is null or length(resultado::text) <= 20000)
);
create index if not exists asistente_uso_oportunidad_idx on public.asistente_uso (oportunidad_id, creado_en desc);
create index if not exists asistente_uso_fecha_idx on public.asistente_uso (creado_en desc);
create index if not exists asistente_uso_perfil_idx on public.asistente_uso (perfil_id, creado_en desc);

alter table public.asistente_uso enable row level security;
drop policy if exists asistente_uso_leer on public.asistente_uso;
-- Lo ve quien puede ver la oportunidad y tiene el asistente; la gerencia ve el consumo de todos.
create policy asistente_uso_leer on public.asistente_uso for select to authenticated
  using (
    (select public.es_miembro()) and (
      (select public.puede_aprobar())
      or ((select public.tiene_permiso('asistente')) and public.puede_ver_oportunidad(oportunidad_id))
    )
  );
revoke all on public.asistente_uso from anon;
revoke insert, update, delete, truncate on public.asistente_uso from authenticated;

-- ---------------------------------------------------------------------------
-- 4. Estado y topes (para mostrar cuántas consultas quedan)
-- ---------------------------------------------------------------------------
create or replace function public.asistente_estado()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'activo', c.asistente_activo,
    'permiso', public.tiene_permiso('asistente'),
    'modelo', c.asistente_modelo,
    'tope_mes', c.asistente_tope_mes,
    'tope_dia', c.asistente_tope_dia,
    'usadas_mes', (select count(*) from public.asistente_uso u
                    where u.estado <> 'error'
                      and u.creado_en >= (date_trunc('month', now() at time zone 'America/Bogota') at time zone 'America/Bogota')),
    'usadas_hoy', (select count(*) from public.asistente_uso u
                    where u.estado <> 'error' and u.perfil_id = auth.uid()
                      and u.creado_en >= (date_trunc('day', now() at time zone 'America/Bogota') at time zone 'America/Bogota'))
  )
  from public.configuracion c
  where c.id = 1 and public.es_miembro()
$$;
revoke execute on function public.asistente_estado() from public, anon;
grant execute on function public.asistente_estado() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Iniciar una consulta: revisa todo, la reserva y devuelve los datos de la oportunidad
-- ---------------------------------------------------------------------------
create or replace function public.asistente_iniciar(p_oportunidad uuid, p_tipo text, p_indicacion text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.configuracion;
  o public.oportunidades;
  v_desde_mes timestamptz := date_trunc('month', now() at time zone 'America/Bogota') at time zone 'America/Bogota';
  v_desde_dia timestamptz := date_trunc('day', now() at time zone 'America/Bogota') at time zone 'America/Bogota';
  v_uso uuid;
  v_datos jsonb;
begin
  if not public.es_miembro() or not public.tiene_permiso('asistente') then
    raise exception 'Su rol no tiene el asistente con IA. El administrador lo activa en Seguridad › Roles y permisos.' using errcode = '42501';
  end if;
  if p_tipo is null or p_tipo not in ('analisis', 'correo') then
    raise exception 'Tipo de consulta no válido.' using errcode = '22023';
  end if;
  if length(coalesce(p_indicacion, '')) > 500 then
    raise exception 'La indicación es muy larga (máximo 500 caracteres).' using errcode = '22023';
  end if;
  select * into c from public.configuracion where id = 1;
  if not coalesce(c.asistente_activo, false) then
    raise exception 'El asistente con IA está apagado. El gerente comercial lo enciende en Configuración › Asistente IA.' using errcode = '55000';
  end if;
  select * into o from public.oportunidades where id = p_oportunidad;
  if o.id is null or not public.puede_ver_oportunidad(o.id) then
    raise exception 'No tiene acceso a esta oportunidad.' using errcode = '42501';
  end if;

  -- Topes: no cuentan las consultas que fallaron.
  perform pg_advisory_xact_lock(hashtext('asistente_uso'));
  if (select count(*) from public.asistente_uso where estado <> 'error' and creado_en >= v_desde_mes) >= c.asistente_tope_mes then
    raise exception 'Se llegó al tope de % consultas del mes para todo el equipo. El gerente comercial puede subirlo en Configuración › Asistente IA.', c.asistente_tope_mes using errcode = '54000';
  end if;
  if (select count(*) from public.asistente_uso where estado <> 'error' and perfil_id = auth.uid() and creado_en >= v_desde_dia) >= c.asistente_tope_dia then
    raise exception 'Ya usó sus % consultas de hoy. Mañana tiene de nuevo.', c.asistente_tope_dia using errcode = '54000';
  end if;
  -- Una consulta a la vez por persona y oportunidad.
  if exists (select 1 from public.asistente_uso where perfil_id = auth.uid() and oportunidad_id = o.id
             and estado = 'pendiente' and creado_en > now() - interval '3 minutes') then
    raise exception 'Ya hay una consulta en curso para esta oportunidad. Espere a que termine.' using errcode = '54000';
  end if;
  -- Las que quedaron colgadas más de 10 minutos se dan por fallidas.
  update public.asistente_uso set estado = 'error', error = 'Sin respuesta del servidor.', terminado_en = now()
  where estado = 'pendiente' and creado_en < now() - interval '10 minutes';

  insert into public.asistente_uso (perfil_id, oportunidad_id, tipo, indicacion, modelo)
  values (auth.uid(), o.id, p_tipo, coalesce(trim(p_indicacion), ''), c.asistente_modelo)
  returning id into v_uso;

  -- Solo datos comerciales. Los correos y teléfonos de los contactos no se envían.
  v_datos := jsonb_build_object(
    'hoy', (now() at time zone 'America/Bogota')::date,
    'oportunidad', (to_jsonb(o) - array['id', 'entidad_id', 'responsable_id', 'origen_id', 'reactivada_desde', 'actualizado_en', 'cadencia_etapa', 'cadencia_hasta_respuesta'])
                   || jsonb_build_object('etapa_nombre', public.etiqueta_etapa(o.etapa),
                                         'dias_en_etapa', greatest(0, (now() at time zone 'America/Bogota')::date - (o.etapa_desde at time zone 'America/Bogota')::date)),
    'responsable', (select jsonb_build_object('nombre', p.nombre, 'cargo', p.cargo) from public.perfiles p where p.id = o.responsable_id),
    'entidad', (select to_jsonb(e) - array['id', 'responsable_id', 'creado_por', 'actualizado_en', 'municipio_codigo']
                from public.entidades e where e.id = o.entidad_id),
    'contactos', (select coalesce(jsonb_agg(jsonb_build_object(
                    'nombre', ct.nombre, 'cargo', ct.cargo, 'rol_compra', ct.rol_compra, 'es_gerente', ct.es_gerente,
                    'tiene_correo', ct.correo <> '', 'tiene_telefono', ct.telefono <> '', 'notas', left(ct.notas, 300),
                    'en_comite', oc.contacto_id is not null, 'papel', oc.papel, 'postura', oc.postura, 'nota_comite', oc.nota)
                    order by ct.es_gerente desc, ct.nombre), '[]')
                  from public.contactos ct
                  left join public.oportunidad_contactos oc on oc.contacto_id = ct.id and oc.oportunidad_id = o.id
                  where ct.entidad_id = o.entidad_id),
    'historial', (select coalesce(jsonb_agg(h order by h.fecha desc), '[]') from (
                    select ev.creado_en as fecha, ev.tipo, ev.canal, ev.resultado, left(ev.detalle, 600) as detalle,
                           ct.nombre as con, pf.nombre as autor
                    from public.eventos ev
                    left join public.contactos ct on ct.id = ev.contacto_id
                    left join public.perfiles pf on pf.id = ev.autor_id
                    where ev.oportunidad_id = o.id
                    order by ev.creado_en desc limit 30) h),
    'tareas_pendientes', (select coalesce(jsonb_agg(jsonb_build_object('titulo', t.titulo, 'tipo', t.tipo, 'vence', t.vence) order by t.vence), '[]')
                          from public.tareas t where t.oportunidad_id = o.id and not t.hecha),
    'tareas_hechas', (select coalesce(jsonb_agg(x order by x.hecha_en desc), '[]') from (
                        select t.titulo, t.tipo, t.hecha_en, left(t.resultado, 300) as resultado
                        from public.tareas t where t.oportunidad_id = o.id and t.hecha
                        order by t.hecha_en desc nulls last limit 8) x),
    'propuestas', (select coalesce(jsonb_agg(x order by x.creado_en desc), '[]') from (
                     select p.numero, p.version, p.estado, p.estado_cliente, p.paquete, p.usuarios, p.valor_implementacion,
                            p.valor_mensual, p.valor_primer_anio, p.con_iva, p.enviada_cliente_en, p.vigente_hasta,
                            left(p.comentario, 300) as comentario, p.creado_en
                     from public.propuestas p where p.oportunidad_id = o.id
                     order by p.creado_en desc limit 5) x),
    'salud', (select to_jsonb(s) - array['oportunidad_id', 'id', 'entidad_id', 'responsable_id']
              from public.salud_oportunidades s where s.oportunidad_id = o.id),
    'guia_etapa', (select jsonb_build_object('consejo', g.consejo, 'para_avanzar', g.criterios)
                   from public.guia_etapas g where g.etapa = o.etapa and g.activa)
  );

  return jsonb_build_object(
    'uso_id', v_uso,
    'modelo', c.asistente_modelo,
    'instrucciones', c.asistente_instrucciones,
    'comercial', (select jsonb_build_object('nombre', p.nombre, 'cargo', p.cargo) from public.perfiles p where p.id = auth.uid()),
    'datos', v_datos
  );
end $$;
revoke execute on function public.asistente_iniciar(uuid, text, text) from public, anon;
grant execute on function public.asistente_iniciar(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Terminar una consulta: guarda el resultado y lo deja en la Auditoría
-- ---------------------------------------------------------------------------
create or replace function public.asistente_terminar(
  p_uso uuid, p_ok boolean, p_resultado jsonb, p_error text,
  p_modelo text, p_tokens_entrada integer, p_tokens_salida integer, p_costo_usd numeric
) returns void
language plpgsql security definer set search_path = public as $$
declare
  u public.asistente_uso;
begin
  update public.asistente_uso
  set estado = case when p_ok then 'listo' else 'error' end,
      resultado = case when p_ok then p_resultado end,
      error = case when p_ok then '' else left(coalesce(p_error, 'Error'), 500) end,
      modelo = left(coalesce(nullif(p_modelo, ''), modelo), 60),
      tokens_entrada = greatest(0, coalesce(p_tokens_entrada, 0)),
      tokens_salida = greatest(0, coalesce(p_tokens_salida, 0)),
      costo_usd = least(50, greatest(0, coalesce(p_costo_usd, 0))),
      terminado_en = now()
  where id = p_uso and perfil_id = auth.uid() and estado = 'pendiente'
  returning * into u;
  if u.id is null then
    raise exception 'La consulta no existe o ya terminó.' using errcode = '22023';
  end if;

  insert into public.auditoria (actor_id, tabla, registro_id, etiqueta, operacion, cambios)
  values (auth.uid(), 'asistente_uso', u.id::text,
          left('Asistente IA · ' || coalesce((select titulo from public.oportunidades where id = u.oportunidad_id), ''), 200),
          'crear',
          jsonb_build_object(
            'tipo', jsonb_build_array(null, u.tipo),
            'estado', jsonb_build_array(null, u.estado),
            'oportunidad_id', jsonb_build_array(null, u.oportunidad_id),
            'modelo', jsonb_build_array(null, u.modelo),
            'tokens', jsonb_build_array(null, u.tokens_entrada + u.tokens_salida),
            'costo_usd', jsonb_build_array(null, u.costo_usd))
          || case when u.indicacion <> '' then jsonb_build_object('indicacion', jsonb_build_array(null, u.indicacion)) else '{}' end
          || case when u.estado = 'error' then jsonb_build_object('error', jsonb_build_array(null, u.error)) else '{}' end);
end $$;
revoke execute on function public.asistente_terminar(uuid, boolean, jsonb, text, text, integer, integer, numeric) from public, anon;
grant execute on function public.asistente_terminar(uuid, boolean, jsonb, text, text, integer, integer, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Consumo del mes por persona (Configuración › Asistente IA, gerencia)
-- ---------------------------------------------------------------------------
create or replace function public.asistente_consumo(p_mes date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_mes date := date_trunc('month', coalesce(p_mes, (now() at time zone 'America/Bogota')::date))::date;
  v_desde timestamptz := v_mes::timestamp at time zone 'America/Bogota';
  v_hasta timestamptz := (v_mes + interval '1 month')::timestamp at time zone 'America/Bogota';
begin
  if not public.puede_aprobar() then
    raise exception 'Solo la gerencia ve el consumo del asistente.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'mes', v_mes,
    'consultas', (select count(*) from public.asistente_uso where estado = 'listo' and creado_en >= v_desde and creado_en < v_hasta),
    'fallidas', (select count(*) from public.asistente_uso where estado = 'error' and creado_en >= v_desde and creado_en < v_hasta),
    'costo_usd', (select coalesce(sum(costo_usd), 0) from public.asistente_uso where creado_en >= v_desde and creado_en < v_hasta),
    'por_persona', (select coalesce(jsonb_agg(x order by x.costo_usd desc), '[]') from (
                      select u.perfil_id, coalesce(p.nombre, '—') as nombre, count(*) filter (where u.estado = 'listo') as consultas,
                             coalesce(sum(u.costo_usd), 0) as costo_usd
                      from public.asistente_uso u left join public.perfiles p on p.id = u.perfil_id
                      where u.creado_en >= v_desde and u.creado_en < v_hasta
                      group by u.perfil_id, p.nombre) x)
  );
end $$;
revoke execute on function public.asistente_consumo(date) from public, anon;
grant execute on function public.asistente_consumo(date) to authenticated;
