-- Auditoría y control de cambios: quién cambió qué, cuándo, con el valor anterior y el nuevo.
-- Ejecutar después de 20270201000000_seguridad_controles.sql.
--
-- Cubre las opciones del CRM (configuración, permisos, guía, plantillas, reparto, metas) y los registros
-- clave (usuarios, entidades, contactos, oportunidades, propuestas, tareas, comité de compra, enlaces de
-- aceptación, solicitudes web y liquidaciones). Solo la lee el administrador en Seguridad › Auditoría;
-- nadie la edita ni la borra desde el CRM.

create table if not exists public.auditoria (
  id bigint generated always as identity primary key,
  creado_en timestamptz not null default now(),
  actor_id uuid references public.perfiles (id) on delete set null,
  tabla text not null,
  registro_id text not null default '',
  etiqueta text not null default '',
  operacion text not null check (operacion in ('crear', 'cambiar', 'eliminar')),
  cambios jsonb not null default '{}'
);
create index if not exists auditoria_fecha_idx on public.auditoria (creado_en desc);
create index if not exists auditoria_tabla_idx on public.auditoria (tabla, creado_en desc);
create index if not exists auditoria_registro_idx on public.auditoria (tabla, registro_id);
create index if not exists auditoria_actor_idx on public.auditoria (actor_id, creado_en desc);

alter table public.auditoria enable row level security;
drop policy if exists auditoria_leer on public.auditoria;
create policy auditoria_leer on public.auditoria for select to authenticated
  using ((select public.mi_rol()) = 'admin');
revoke all on public.auditoria from anon;
revoke insert, update, delete, truncate on public.auditoria from authenticated;

-- Campos que cambian solos y no aportan (sellos de fecha, contadores, turnos).
create or replace function public.auditoria_ignorar(p_campo text)
returns boolean language sql immutable as $$
  select p_campo in ('actualizado_en', 'actualizado_por', 'creado_en', 'vistas', 'ultima_vista', 'primera_vista',
                     'preguntas_dia', 'preguntas_hoy', 'reparto_ultimo', 'etapa_desde')
$$;

-- Campos que nunca se guardan en claro.
create or replace function public.auditoria_oculto(p_campo text)
returns boolean language sql immutable as $$
  select p_campo ~* '(token|clave|secret|password|contrasena)'
$$;

-- Diferencias entre dos filas: {campo: [antes, después]}. Si el campo es un objeto JSON, compara un nivel
-- más adentro (por ejemplo «tarifas.paquetes»), para ver exactamente qué opción cambió.
create or replace function public.auditoria_diferencias(p_antes jsonb, p_despues jsonb)
returns jsonb language plpgsql immutable as $$
declare
  k text;
  s text;
  a jsonb;
  d jsonb;
  res jsonb := '{}';
begin
  for k in select x from jsonb_object_keys(coalesce(p_antes, '{}') || coalesce(p_despues, '{}')) x loop
    continue when public.auditoria_ignorar(k);
    a := p_antes -> k;
    d := p_despues -> k;
    continue when a is not distinct from d;
    if public.auditoria_oculto(k) then
      res := res || jsonb_build_object(k, jsonb_build_array(case when a is null then null else '«oculto»' end,
                                                            case when d is null then null else '«oculto»' end));
    elsif jsonb_typeof(a) = 'object' and jsonb_typeof(d) = 'object' then
      for s in select y from jsonb_object_keys(a || d) y loop
        if (a -> s) is distinct from (d -> s) then
          res := res || jsonb_build_object(k || '.' || s, jsonb_build_array(a -> s, d -> s));
        end if;
      end loop;
    else
      res := res || jsonb_build_object(k, jsonb_build_array(a, d));
    end if;
  end loop;
  return res;
end $$;

-- Disparador genérico. TG_ARGV[0]: columnas que identifican el registro, separadas por coma.
create or replace function public.auditar()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_fila jsonb := coalesce(v_new, v_old);
  v_cambios jsonb;
  v_id text;
  v_etiqueta text;
begin
  v_cambios := case tg_op
    when 'UPDATE' then public.auditoria_diferencias(v_old, v_new)
    when 'INSERT' then public.auditoria_diferencias('{}', (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(v_new) where value <> 'null' and value <> '""'))
    else public.auditoria_diferencias((select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(v_old) where value <> 'null' and value <> '""'), '{}')
  end;
  if tg_op = 'UPDATE' and v_cambios = '{}' then
    return new;
  end if;
  select string_agg(v_fila ->> trim(c), ' · ') into v_id from unnest(string_to_array(tg_argv[0], ',')) c;
  v_etiqueta := coalesce(nullif(v_fila ->> 'nombre', ''), nullif(v_fila ->> 'titulo', ''), nullif(v_fila ->> 'numero', ''),
                         nullif(v_fila ->> 'correo', ''), nullif(v_fila ->> 'departamento', ''), nullif(v_fila ->> 'etapa', ''), '');
  insert into public.auditoria (actor_id, tabla, registro_id, etiqueta, operacion, cambios)
  values (auth.uid(), tg_table_name, coalesce(v_id, ''), left(v_etiqueta, 200),
          case tg_op when 'INSERT' then 'crear' when 'UPDATE' then 'cambiar' else 'eliminar' end, v_cambios);
  return coalesce(new, old);
end $$;
revoke execute on function public.auditar() from public, anon, authenticated;

do $$
declare
  t record;
begin
  for t in select * from (values
    ('configuracion', 'id'), ('permisos_rol', 'rol,permiso'), ('perfiles', 'id'), ('guia_etapas', 'etapa'),
    ('plantillas_correo', 'id'), ('reparto_departamentos', 'departamento'), ('metas', 'perfil_id,mes'),
    ('entidades', 'id'), ('contactos', 'id'), ('oportunidades', 'id'), ('oportunidad_contactos', 'oportunidad_id,contacto_id'),
    ('propuestas', 'id'), ('propuesta_enlaces', 'propuesta_id'), ('tareas', 'id'), ('solicitudes_contacto', 'id'),
    ('liquidaciones', 'mes')
  ) v(tabla, llave) loop
    if to_regclass('public.' || t.tabla) is not null then
      execute format('drop trigger if exists auditar on public.%I', t.tabla);
      execute format('create trigger auditar after insert or update or delete on public.%I for each row execute function public.auditar(%L)',
                     t.tabla, t.llave);
    end if;
  end loop;
end $$;
