-- El nombre configurado (Configuración › Sistema) en todo lugar donde antes decía «PAIH».
--
-- Dos nombres, ambos salen del mismo dato configuracion.nombre_sistema:
--   * Nombre del sistema (nombre_sistema()): «CRM PAIH» por defecto. Va donde se habla del programa: menú, ingreso,
--     pestaña del navegador, «Su día en el CRM …», remitente de los avisos.
--   * Nombre de la empresa (nombre_empresa()): el mismo nombre sin la palabra «CRM» o «Sistema» al inicio
--     («CRM PAIH» → «PAIH», «CRM Analítica Salud» → «Analítica Salud», «Zeus» → «Zeus»). Va donde se habla
--     de quien vende: «un asesor de …», «Tableros …», plantillas de correo y de WhatsApp, propuesta.
-- Los datos legales de quien factura (razón social, NIT) siguen en ERP › Emisor y no cambian aquí.
--
-- 1. empresa_de(), nombre_empresa(), cambiar_nombre() y con_empresa(): las reglas, en un solo lugar.
-- 2. identidad_publica(): nombre y logo para las páginas sin sesión (formulario de contacto, propuesta en línea).
-- 3. Textos que escriben los procesos de la base: se reemplaza «PAIH» por el nombre configurado en las funciones
--    que lo tenían escrito fijo (tareas automáticas, contratos, solicitudes web, revisión de seguridad, propuesta
--    en línea, remitente por defecto). Los avisos por correo ya pasaban por un disparador; ahora también cambian «PAIH».
-- 4. Textos editables que venían con «PAIH» (plantillas de correo y de WhatsApp, respuesta del formulario, guía de
--    etapas, calificación, instrucciones del asistente): se cambian una vez ahora y de nuevo cada vez que el
--    administrador cambia el nombre. En las plantillas de WhatsApp ya activas (aprobadas por Meta) solo cambia el
--    título interno: su texto debe ser idéntico al aprobado, así que con el nombre nuevo se crean de nuevo en Meta.
-- No cambia: el prefijo del consecutivo de propuestas (Configuración › Propuestas), ni nombres internos.

-- ---------------------------------------------------------------------------
-- 1. Reglas
-- ---------------------------------------------------------------------------
create or replace function public.empresa_de(p_nombre text)
returns text language sql immutable set search_path = public as $$
  select coalesce(
    nullif(btrim(regexp_replace(regexp_replace(coalesce(p_nombre, ''),
      '^\s*(crm|sistema)(\s+de)?\s+', '', 'i'), '\s+crm\s*$', '', 'i')), ''),
    btrim(coalesce(p_nombre, '')))
$$;

create or replace function public.nombre_empresa()
returns text language sql stable security definer set search_path = public as $$
  select public.empresa_de(public.nombre_sistema())
$$;

-- Cambia en un texto el nombre del sistema y el de la empresa viejos por los nuevos.
-- La empresa se cambia como palabra completa y no dentro de un consecutivo («PAIH-2026-0001» se queda igual).
-- Con p_json, el nombre nuevo va escapado para JSON (guía de etapas).
create or replace function public.cambiar_nombre(p_texto text, p_viejo text, p_nuevo text, p_json boolean default false)
returns text language plpgsql immutable set search_path = public as $$
declare
  v_ev text := public.empresa_de(p_viejo);
  v_en text := public.empresa_de(p_nuevo);
  v_sn text := p_nuevo;
  v_pat text;
begin
  if p_texto is null or p_viejo is null or p_nuevo is null or p_viejo = p_nuevo then return p_texto; end if;
  if p_json then
    v_sn := substr(to_jsonb(p_nuevo)::text, 2, length(to_jsonb(p_nuevo)::text) - 2);
    v_en := substr(to_jsonb(v_en)::text, 2, length(to_jsonb(v_en)::text) - 2);
  end if;
  -- Marcas temporales para no volver a cambiar lo que ya se cambió (p. ej. de «PAIH» a «PAIH Salud»).
  -- Si el nombre viejo no traía «CRM» (sistema = empresa), se toma como nombre de la empresa.
  if p_viejo <> v_ev then p_texto := replace(p_texto, p_viejo, chr(1)); end if;
  if v_ev <> '' then
    v_pat := regexp_replace(v_ev, '([^[:alnum:][:space:]])', '\\\1', 'g');
    if v_ev ~ '^\w' and v_ev ~ '\w$' then v_pat := '\m' || v_pat || '\M(?!-[0-9])'; end if;
    p_texto := regexp_replace(p_texto, v_pat, chr(2), 'g');
  end if;
  return replace(replace(p_texto, chr(1), v_sn), chr(2), v_en);
end $$;

-- Texto escrito con «CRM PAIH» / «PAIH» → con el nombre configurado hoy.
create or replace function public.con_empresa(p_texto text)
returns text language sql stable security definer set search_path = public as $$
  select public.cambiar_nombre(p_texto, 'CRM PAIH', public.nombre_sistema())
$$;

-- ---------------------------------------------------------------------------
-- 2. Identidad para las páginas públicas (sin sesión): solo nombre y logo, nada más de la configuración.
-- ---------------------------------------------------------------------------
create or replace function public.identidad_publica()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('sistema', public.nombre_sistema(), 'empresa', public.nombre_empresa(),
                            'logo', (select logo_ruta from public.configuracion where id = 1))
$$;

-- ---------------------------------------------------------------------------
-- 3. Procesos de la base que tenían «PAIH» escrito fijo
-- ---------------------------------------------------------------------------
-- Correos de aviso: además de «CRM PAIH», también «PAIH» suelto (p. ej. tareas y revisión de seguridad).
create or replace function public.avisos_con_nombre_sistema()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.asunto := left(public.con_empresa(new.asunto), 200);
  new.texto := left(public.con_empresa(new.texto), 6000);
  return new;
end $$;

-- En cada función de la lista, cada «CRM PAIH» y cada «PAIH» escritos dentro de un texto fijo pasan a leer el
-- nombre configurado al momento de correr. Se hace sobre la versión vigente de cada función, sin copiarla aquí.
do $$
declare
  f text;
  d text;
begin
  foreach f in array array['contrato_desde_oportunidad()', 'registrar_solicitud_contacto(jsonb,text)',
                           'revisar_momentos_compra()', 'revision_seguridad()', 'propuesta_publica(text,boolean)',
                           'remitente_efectivo(text)']
  loop
    if to_regprocedure('public.' || f) is null then continue; end if;
    d := pg_get_functiondef(('public.' || f)::regprocedure);
    if position('PAIH' in d) = 0 then continue; end if;
    d := replace(d, 'CRM PAIH', ''' || public.nombre_sistema() || ''');
    d := replace(d, 'PAIH', ''' || public.nombre_empresa() || ''');
    execute d;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Textos editables: cambiar el nombre en ellos ahora y cada vez que cambie
-- ---------------------------------------------------------------------------
create or replace function public.renombrar_textos(p_viejo text, p_nuevo text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_ev text := public.empresa_de(p_viejo);
begin
  if p_viejo is null or p_nuevo is null or p_viejo = p_nuevo then return; end if;
  update public.plantillas_correo set
    nombre = public.cambiar_nombre(nombre, p_viejo, p_nuevo),
    asunto = public.cambiar_nombre(asunto, p_viejo, p_nuevo),
    cuerpo = public.cambiar_nombre(cuerpo, p_viejo, p_nuevo)
  where strpos(nombre || asunto || cuerpo, v_ev) > 0;
  update public.guia_etapas set
    consejo = public.cambiar_nombre(consejo, p_viejo, p_nuevo),
    criterios = public.cambiar_nombre(criterios::text, p_viejo, p_nuevo, true)::jsonb,
    cadencia = public.cambiar_nombre(cadencia::text, p_viejo, p_nuevo, true)::jsonb
  where strpos(consejo || criterios::text || cadencia::text, v_ev) > 0;
  update public.calificacion_criterios set
    nombre = public.cambiar_nombre(nombre, p_viejo, p_nuevo),
    pregunta = public.cambiar_nombre(pregunta, p_viejo, p_nuevo),
    guia = public.cambiar_nombre(guia, p_viejo, p_nuevo),
    ejemplo = public.cambiar_nombre(ejemplo, p_viejo, p_nuevo)
  where strpos(nombre || pregunta || guia || ejemplo, v_ev) > 0;
  -- WhatsApp: el título es solo para el equipo; el texto, solo en las plantillas que aún no están activas.
  update public.whatsapp_plantillas set
    titulo = public.cambiar_nombre(titulo, p_viejo, p_nuevo),
    cuerpo = case when activa then cuerpo else public.cambiar_nombre(cuerpo, p_viejo, p_nuevo) end
  where strpos(titulo || cuerpo, v_ev) > 0;
end $$;

create or replace function public.proteger_nombre_sistema()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.nombre_sistema := btrim(regexp_replace(coalesce(new.nombre_sistema, ''), '\s+', ' ', 'g'));
  if new.nombre_sistema is distinct from old.nombre_sistema then
    -- auth.uid() nulo = SQL Editor o proceso del servidor, que ya tienen acceso total.
    if auth.uid() is not null and public.mi_rol() is distinct from 'admin' then
      raise exception 'Solo el administrador cambia el nombre del sistema' using errcode = '42501';
    end if;
    -- Si el remitente de los avisos usaba el nombre anterior («CRM PAIH <correo>»), se actualiza con él.
    if new.remitente_avisos = old.remitente_avisos and old.remitente_avisos like old.nombre_sistema || ' <%' then
      new.remitente_avisos := new.nombre_sistema || substr(old.remitente_avisos, length(old.nombre_sistema) + 1);
    end if;
    -- Textos de esta misma fila que traen el nombre.
    new.respuesta_asunto := left(public.cambiar_nombre(new.respuesta_asunto, old.nombre_sistema, new.nombre_sistema), 200);
    new.respuesta_texto := left(public.cambiar_nombre(new.respuesta_texto, old.nombre_sistema, new.nombre_sistema), 4000);
    new.asistente_instrucciones := left(public.cambiar_nombre(new.asistente_instrucciones, old.nombre_sistema, new.nombre_sistema), 3000);
    -- Y los de las demás tablas (cada cambio queda en Seguridad › Auditoría).
    perform public.renombrar_textos(old.nombre_sistema, new.nombre_sistema);
  end if;
  return new;
end $$;

-- Una vez ahora: lo que todavía dice «PAIH» pasa al nombre que ya está configurado.
do $$
declare
  v_nombre text := public.nombre_sistema();
begin
  if v_nombre <> 'CRM PAIH' then
    update public.configuracion set
      respuesta_asunto = left(public.cambiar_nombre(respuesta_asunto, 'CRM PAIH', v_nombre), 200),
      respuesta_texto = left(public.cambiar_nombre(respuesta_texto, 'CRM PAIH', v_nombre), 4000),
      asistente_instrucciones = left(public.cambiar_nombre(asistente_instrucciones, 'CRM PAIH', v_nombre), 3000)
    where id = 1;
    perform public.renombrar_textos('CRM PAIH', v_nombre);
  end if;
end $$;

-- Contratos nuevos (ERP) y oportunidades nuevas: el concepto y el título por defecto con el nombre configurado.
create or replace function public.titulo_con_empresa()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'contratos' then
    new.concepto := left(public.con_empresa(new.concepto), 200);
  else
    new.titulo := public.con_empresa(new.titulo);
  end if;
  return new;
end $$;
drop trigger if exists concepto_con_empresa on public.contratos;
create trigger concepto_con_empresa before insert on public.contratos
  for each row execute function public.titulo_con_empresa();
drop trigger if exists titulo_con_empresa on public.oportunidades;
create trigger titulo_con_empresa before insert on public.oportunidades
  for each row execute function public.titulo_con_empresa();

-- Permisos: la identidad es pública; las reglas, solo con sesión; los disparadores no se llaman por la API.
revoke execute on function public.empresa_de(text) from public, anon;
revoke execute on function public.nombre_empresa() from public, anon;
revoke execute on function public.cambiar_nombre(text, text, text, boolean) from public, anon, authenticated;
revoke execute on function public.con_empresa(text) from public, anon, authenticated;
revoke execute on function public.renombrar_textos(text, text) from public, anon, authenticated;
revoke execute on function public.titulo_con_empresa() from public, anon, authenticated;
revoke execute on function public.identidad_publica() from public;
grant execute on function public.empresa_de(text) to authenticated;
grant execute on function public.nombre_empresa() to authenticated;
grant execute on function public.identidad_publica() to anon, authenticated;
