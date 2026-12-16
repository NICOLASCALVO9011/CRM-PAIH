-- Tratamiento de los contactos (Doctor, Doctora, Señor, Señora, Ingeniero…) para la propuesta y los correos.
--
-- 1. contactos.tratamiento: el título completo («Doctora»). Vacío = sin tratamiento. Los contactos que ya
--    existen quedan vacíos: el sistema no lo adivina por el nombre; se llena en la ficha o con la importación.
-- 2. configuracion.tratamientos: la lista que se ofrece al elegir (Configuración › Reglas › Tratamientos):
--    [{ "titulo": "Doctora", "abrev": "Dra.", "genero": "f" }, …]. genero (f, m o vacío) concuerda el saludo:
--    «Estimada Dra. Ana Pérez», «Estimado Dr. Luis Gómez» o, sin género, «Estimado(a) …».
-- 3. public.saludo_contacto(nombre, tratamiento): el saludo armado, para el asistente con IA.
-- 4. El asistente con IA recibe el tratamiento y el saludo de cada contacto (sin copiar la función aquí).
-- 5. La propuesta en línea recibe el tratamiento del gerente (para las propuestas hechas antes de este cambio).
-- 6. Plantillas: las de correo que siguen con el saludo de fábrica pasan a {{saludo}}; las de WhatsApp para
--    clientes que siguen de fábrica usan el nombre con tratamiento. Las que alguien ya cambió no se tocan.
--
-- Portabilidad: SQL estándar más funciones PL/pgSQL; la misma lógica está en src/lib/tratamientos.ts.

-- ---------------------------------------------------------------------------
-- 1 y 2. Columnas
-- ---------------------------------------------------------------------------
alter table public.contactos add column if not exists tratamiento text not null default '';
alter table public.contactos drop constraint if exists contactos_tratamiento;
alter table public.contactos add constraint contactos_tratamiento check (length(tratamiento) <= 30);

create or replace function public.tratamientos_validos(p jsonb)
returns boolean language plpgsql immutable set search_path = public as $$
declare
  t jsonb;
  vistos text[] := '{}';
  k text;
begin
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 30 then return false; end if;
  for t in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(t) <> 'object'
       or jsonb_typeof(t -> 'titulo') <> 'string' or jsonb_typeof(t -> 'abrev') <> 'string'
       or coalesce(t ->> 'genero', '') not in ('f', 'm', '')
       or length(trim(t ->> 'titulo')) not between 1 and 30
       or length(trim(t ->> 'abrev')) not between 1 and 12 then
      return false;
    end if;
    k := lower(trim(t ->> 'titulo'));
    if k = any (vistos) then return false; end if;
    vistos := vistos || k;
  end loop;
  return true;
end $$;

alter table public.configuracion add column if not exists tratamientos jsonb not null default '[
  {"titulo": "Doctor", "abrev": "Dr.", "genero": "m"},
  {"titulo": "Doctora", "abrev": "Dra.", "genero": "f"},
  {"titulo": "Señor", "abrev": "Sr.", "genero": "m"},
  {"titulo": "Señora", "abrev": "Sra.", "genero": "f"},
  {"titulo": "Ingeniero", "abrev": "Ing.", "genero": "m"},
  {"titulo": "Ingeniera", "abrev": "Ing.", "genero": "f"},
  {"titulo": "Licenciado", "abrev": "Lic.", "genero": "m"},
  {"titulo": "Licenciada", "abrev": "Lic.", "genero": "f"}
]'::jsonb;
alter table public.configuracion drop constraint if exists configuracion_tratamientos;
alter table public.configuracion add constraint configuracion_tratamientos check (public.tratamientos_validos(tratamientos));

-- ---------------------------------------------------------------------------
-- 3. Saludo
-- ---------------------------------------------------------------------------
-- Devuelve {"abrev": "Dra.", "saludo": "Estimada Dra. Ana Pérez"}. Si el tratamiento ya no está en la lista,
-- se usa tal cual y el saludo queda «Estimado(a)».
create or replace function public.saludo_contacto(p_nombre text, p_tratamiento text)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_t jsonb;
  v_abrev text := '';
  v_genero text := '';
  v_nombre text := trim(coalesce(p_nombre, ''));
begin
  if trim(coalesce(p_tratamiento, '')) <> '' then
    select t into v_t from public.configuracion c, jsonb_array_elements(c.tratamientos) t
    where c.id = 1 and lower(trim(t ->> 'titulo')) = lower(trim(p_tratamiento)) limit 1;
    v_abrev := coalesce(trim(v_t ->> 'abrev'), trim(p_tratamiento));
    v_genero := coalesce(v_t ->> 'genero', '');
  end if;
  return jsonb_build_object(
    'abrev', v_abrev,
    'saludo', case when v_nombre = '' then ''
                   else (case v_genero when 'f' then 'Estimada' when 'm' then 'Estimado' else 'Estimado(a)' end)
                        || ' ' || concat_ws(' ', nullif(v_abrev, ''), v_nombre) end);
end $$;
revoke execute on function public.saludo_contacto(text, text) from public, anon;
grant execute on function public.saludo_contacto(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4 y 5. Asistente con IA y propuesta en línea: se agrega el dato a la versión vigente de cada función,
-- sin copiarla aquí (así no se pisa un cambio de otra migración). Si el texto esperado no está, se avisa
-- y la función queda como estaba.
-- ---------------------------------------------------------------------------
do $$
declare
  d text;
  antes text;
begin
  if to_regprocedure('public.asistente_iniciar(uuid,text,text)') is not null then
    d := pg_get_functiondef('public.asistente_iniciar(uuid,text,text)'::regprocedure);
    antes := '''nombre'', ct.nombre, ''cargo'', ct.cargo,';
    if position('saludo_contacto' in d) > 0 then
      null;
    elsif position(antes in d) > 0 then
      execute replace(d, antes, '''nombre'', ct.nombre, ''tratamiento'', ct.tratamiento, ''saludo'', public.saludo_contacto(ct.nombre, ct.tratamiento) ->> ''saludo'', ''cargo'', ct.cargo,');
    else
      raise warning 'asistente_iniciar cambió: no se le agregó el tratamiento de los contactos';
    end if;
  end if;

  if to_regprocedure('public.propuesta_publica(text,boolean)') is not null then
    d := pg_get_functiondef('public.propuesta_publica(text,boolean)'::regprocedure);
    antes := '''gerente'', coalesce(v_ger.nombre, ''''),';
    if position('gerente_tratamiento' in d) > 0 then
      null;
    elsif position(antes in d) > 0 then
      execute replace(d, antes, antes || ' ''gerente_tratamiento'', coalesce(v_ger.tratamiento, ''''),');
    else
      raise warning 'propuesta_publica cambió: no se le agregó el tratamiento del gerente';
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Plantillas
-- ---------------------------------------------------------------------------
-- Correo: «Hola, {{gerente}}:» y «Buenos días, {{gerente}}:» de fábrica → «{{saludo}}:» («Estimada Dra. Ana Pérez:»).
update public.plantillas_correo
set cuerpo = '{{saludo}}:' || substr(cuerpo, length('Hola, {{gerente}}:') + 1)
where cuerpo like 'Hola, {{gerente}}:%';
update public.plantillas_correo
set cuerpo = '{{saludo}}:' || substr(cuerpo, length('Buenos días, {{gerente}}:') + 1)
where cuerpo like 'Buenos días, {{gerente}}:%';

-- WhatsApp: se pueden usar las variables nuevas; las plantillas de clientes de fábrica saludan con el tratamiento.
create or replace function public.whatsapp_variables_validas()
returns text[] language sql immutable as $$
  select array['gerente', 'gerente_cargo', 'entidad', 'ciudad', 'comercial', 'comercial_cargo', 'propuesta',
               'valor_mensual', 'vigencia', 'enlace_propuesta', 'destinatario', 'aviso', 'libre',
               'tratamiento', 'gerente_con_tratamiento', 'saludo']
$$;
do $$
begin
  if to_regclass('public.whatsapp_plantillas') is not null then
    update public.whatsapp_plantillas
    set variables[1] = 'gerente_con_tratamiento'
    where nombre in ('confirmar_reunion', 'seguimiento_propuesta', 'presentacion_paih')
      and uso = 'clientes' and variables[1] = 'gerente' and cuerpo like 'Buen día {{1}}.%';
  end if;
end $$;
