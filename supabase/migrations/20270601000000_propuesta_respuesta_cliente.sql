-- Propuesta aprobada → correo al cliente, y la respuesta del cliente cierra la oportunidad.
--
-- Pedido de Nicolas (2026-12-18):
--   1. Cuando la gerencia aprueba una propuesta (o se aprueba sola), el sistema le envía al contacto de la entidad
--      un correo con el enlace privado para verla, descargarla y aceptarla en línea. Queda «Enviada al cliente»,
--      con sus seguimientos. Se puede apagar en Configuración › Reglas.
--   2. Si el cliente la acepta, la oportunidad pasa a Ganada aunque le falten datos o calificación (antes, si la
--      entidad no tenía camas o la calificación no alcanzaba, la aceptación quedaba registrada pero la oportunidad
--      seguía en su etapa).
--   3. Si el cliente la rechaza (en línea o el comercial marca «No aceptada»), la oportunidad pasa a Perdida con
--      el motivo y queda agendado cuándo volver a intentar según ese motivo.
--
-- A quién se envía: al gerente de la entidad; si no tiene correo, a quien decide o firma en el comité de compra.
-- El correo sale de la cola de avisos (Resend) y solo si el remitente es de un dominio propio verificado (con el
-- remitente de prueba de Resend no se puede escribir a personas de fuera) y si está la dirección del sistema.
-- Si algo falta, no sale y el comercial recibe un aviso con el motivo; la tarea «Enviar la propuesta» sigue ahí.
--
-- La lógica es SQL estándar (funciones y disparadores), sin depender de servicios de Supabase.
-- Ejecutar después de 20270515000000_registro_descargas.sql.

-- ---------------------------------------------------------------------------
-- 1. Datos nuevos
-- ---------------------------------------------------------------------------
alter table public.configuracion
  add column if not exists envio_auto_propuesta boolean not null default true;

alter table public.propuestas
  add column if not exists enviada_cliente_a text not null default '' check (length(enviada_cliente_a) <= 300);

alter table public.propuesta_enlaces
  add column if not exists rechazada_en timestamptz,
  add column if not exists rechazada_nombre text not null default '' check (length(rechazada_nombre) <= 150),
  add column if not exists rechazada_cargo text not null default '' check (length(rechazada_cargo) <= 150),
  add column if not exists rechazada_motivo text not null default '' check (length(rechazada_motivo) <= 30),
  add column if not exists rechazada_comentario text not null default '' check (length(rechazada_comentario) <= 2000);

-- Tipos de aviso nuevos (se suman a los que ya existan).
do $$
declare
  v_def text;
  v_tipos text[];
  v_nuevo text;
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = 'avisos_tipo_check' and conrelid = 'public.avisos'::regclass;
  select coalesce(array_agg(distinct m[1]), '{}') into v_tipos
  from regexp_matches(coalesce(v_def, ''), '([a-z_]+)', 'g') m where m[1] not in ('tipo', 'text', 'any', 'array');
  foreach v_nuevo in array array['propuesta_cliente', 'propuesta_no_enviada', 'propuesta_rechazada'] loop
    if not v_nuevo = any (v_tipos) then v_tipos := array_append(v_tipos, v_nuevo); end if;
  end loop;
  alter table public.avisos drop constraint if exists avisos_tipo_check;
  execute format('alter table public.avisos add constraint avisos_tipo_check check (tipo = any (%L::text[]))', v_tipos::text);
end $$;

-- ---------------------------------------------------------------------------
-- 2. Ayudas internas
-- ---------------------------------------------------------------------------
-- Pesos colombianos: $ 1.250.000
create or replace function public.pesos_texto(p numeric)
returns text language sql immutable set search_path = public as $$
  select '$ ' || replace(to_char(round(coalesce(p, 0)), 'FM999,999,999,999,990'), ',', '.')
$$;

-- Fecha larga: 15 de enero de 2027
create or replace function public.fecha_texto(p date)
returns text language sql immutable set search_path = public as $$
  select case when p is null then '' else extract(day from p)::int || ' de ' ||
    (array['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'])[extract(month from p)::int]
    || ' de ' || extract(year from p)::int end
$$;

-- Reemplaza {{variable}} por su valor; las que no tienen dato quedan vacías (el correo sale solo).
create or replace function public.llenar_variables(p_texto text, p_datos jsonb)
returns text language plpgsql immutable set search_path = public as $$
declare
  v text := regexp_replace(coalesce(p_texto, ''), '\{\{\s*([a-z_]+)\s*\}\}', '{{\1}}', 'g');
  r record;
begin
  for r in select key, value from jsonb_each_text(coalesce(p_datos, '{}')) loop
    v := replace(v, '{{' || r.key || '}}', coalesce(r.value, ''));
  end loop;
  return regexp_replace(v, '\{\{[a-z_]+\}\}', '', 'g');
end $$;

-- Contacto que recibe la propuesta: el gerente con correo; si no, quien decide o firma en el comité.
create or replace function public.contacto_para_propuesta(p_oportunidad uuid)
returns public.contactos language sql stable security definer set search_path = public as $$
  select c.* from public.oportunidades o
  join public.contactos c on c.entidad_id = o.entidad_id
  left join public.oportunidad_contactos oc on oc.oportunidad_id = o.id and oc.contacto_id = c.id
  where o.id = p_oportunidad
    and c.correo ~ '^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$'
    and (c.es_gerente or oc.papel in ('decide', 'firma'))
  order by c.es_gerente desc, (oc.papel = 'decide') desc nulls last, c.creado_en
  limit 1
$$;

-- Enlace activo de la propuesta (lo crea si no hay). Uso interno: enlace_propuesta() es la versión con permisos.
create or replace function public.enlace_interno_propuesta(p_propuesta uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_token text;
begin
  select token into v_token from public.propuesta_enlaces where propuesta_id = p_propuesta and activo;
  if v_token is null then
    v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into public.propuesta_enlaces (token, propuesta_id, creado_por) values (v_token, p_propuesta, auth.uid());
  end if;
  return v_token;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Cerrar la oportunidad por la respuesta del cliente
--    La respuesta del cliente manda: no la frenan las reglas internas de avance (datos obligatorios,
--    calificación mínima, «solo avanza»). Devuelve '' si quedó cerrada, o el error si no se pudo.
-- ---------------------------------------------------------------------------
create or replace function public.cerrar_por_cliente(p_oportunidad uuid, p_ganada boolean, p_motivo text default 'otro',
                                                     p_comentario text default '', p_competidor text default '')
returns text language plpgsql security definer set search_path = public as $$
declare
  v_op public.oportunidades;
  v_prev text := coalesce(current_setting('paih.correccion_etapa', true), '');
  v_motivo text := case when p_motivo in ('precio', 'otro_proveedor', 'presupuesto', 'sin_respuesta', 'no_prioridad', 'otro')
                        then p_motivo else 'otro' end;
  v_meses integer;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  select * into v_op from public.oportunidades where id = p_oportunidad for update;
  if not found or v_op.etapa in ('ganada', 'perdida') then return ''; end if;
  v_meses := case v_motivo when 'presupuesto' then 6 when 'no_prioridad' then 6 when 'sin_respuesta' then 3
                           when 'otro_proveedor' then 11 when 'precio' then 6 end;
  begin
    perform set_config('paih.correccion_etapa', 'on', true);
    if p_ganada then
      update public.oportunidades set etapa = 'ganada', actualizado_en = now() where id = v_op.id;
    else
      update public.oportunidades
         set etapa = 'perdida', probabilidad = 0, motivo_perdida = v_motivo,
             comentario_perdida = left(trim(coalesce(p_comentario, '')), 2000),
             competidor = left(trim(coalesce(p_competidor, '')), 200),
             reactivar_en = case when v_meses is not null then (v_hoy + make_interval(months => v_meses))::date end,
             actualizado_en = now()
       where id = v_op.id;
    end if;
    perform set_config('paih.correccion_etapa', v_prev, true);
  exception when others then
    perform set_config('paih.correccion_etapa', v_prev, true);
    return sqlerrm;
  end;
  return '';
end $$;

-- Los datos obligatorios para proponer tampoco frenan la respuesta del cliente (antes no miraban la excepción).
create or replace function public.validar_datos_para_proponer()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_faltan text[];
begin
  if coalesce(current_setting('paih.correccion_etapa', true), '') = 'on' then return new; end if;
  if new.etapa in ('propuesta', 'negociacion', 'ganada') and old.etapa in ('prospecto', 'contacto', 'demo') then
    v_faltan := public.faltantes_para_proponer(new.entidad_id);
    if cardinality(v_faltan) > 0 then
      raise exception 'Para pasar a %, registre primero %.', public.etiqueta_etapa(new.etapa), array_to_string(v_faltan, ' y ')
        using errcode = 'check_violation', hint = 'Complete los datos en la ficha de la entidad.';
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Propuesta enviada al cliente (la usan el envío automático y el botón «Marcar enviada»)
-- ---------------------------------------------------------------------------
create or replace function public.marcar_propuesta_enviada(p_propuesta uuid, p_destino text default '')
returns public.propuestas language plpgsql security definer set search_path = public as $$
declare
  v_prop public.propuestas;
  v_op public.oportunidades;
  v_dias integer;
  v_dias2 integer;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  update public.propuestas set estado_cliente = 'enviada', enviada_cliente_en = now(),
    enviada_cliente_a = left(coalesce(p_destino, ''), 300), actualizado_en = now()
  where id = p_propuesta returning * into v_prop;
  select * into v_op from public.oportunidades where id = v_prop.oportunidad_id;
  -- Cierra la tarea «Enviar la propuesta» y agenda los seguimientos (una sola vez por propuesta).
  update public.tareas set hecha = true
    where propuesta_id = v_prop.id and automatica and not hecha and titulo like 'Enviar la propuesta%';
  select dias_seguimiento, dias_segundo_seguimiento into v_dias, v_dias2 from public.configuracion where id = 1;
  if not exists (select 1 from public.tareas where propuesta_id = v_prop.id and automatica and not hecha
                   and titulo like 'Hacer seguimiento a la propuesta%') then
    insert into public.tareas (oportunidad_id, propuesta_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
    values (v_prop.oportunidad_id, v_prop.id, 'Hacer seguimiento a la propuesta ' || v_prop.numero, 'llamada',
            v_hoy + coalesce(v_dias, 3), coalesce(v_op.responsable_id, v_prop.enviada_por, auth.uid()), auth.uid(), true);
  end if;
  if coalesce(v_dias2, 0) > coalesce(v_dias, 3)
     and not exists (select 1 from public.tareas where propuesta_id = v_prop.id and automatica and not hecha
                       and titulo like 'Segundo seguimiento a la propuesta%') then
    insert into public.tareas (oportunidad_id, propuesta_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
    values (v_prop.oportunidad_id, v_prop.id, 'Segundo seguimiento a la propuesta ' || v_prop.numero, 'llamada',
            v_hoy + v_dias2, coalesce(v_op.responsable_id, v_prop.enviada_por, auth.uid()), auth.uid(), true);
  end if;
  -- La oportunidad pasa a Propuesta si estaba antes. Si una regla lo impide, la propuesta queda enviada igual.
  if v_op.etapa in ('prospecto', 'contacto', 'demo') then
    begin
      update public.oportunidades set etapa = 'propuesta' where id = v_op.id;
    exception when others then
      insert into public.eventos (oportunidad_id, tipo, detalle)
      values (v_op.id, 'propuesta', left('La oportunidad sigue en su etapa: ' || sqlerrm, 6000));
    end;
  end if;
  return v_prop;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Envío automático al aprobarse
-- ---------------------------------------------------------------------------
create or replace function public.enviar_propuesta_cliente(p_propuesta uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  c public.configuracion;
  v_prop public.propuestas;
  v_op public.oportunidades;
  v_ent public.entidades;
  v_con public.contactos;
  v_com public.perfiles;
  v_pl public.plantillas_correo;
  v_motivo text := '';
  v_token text;
  v_url text;
  v_trat jsonb;
  v_datos jsonb;
  v_asunto text;
  v_cuerpo text;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  select * into c from public.configuracion where id = 1;
  if not coalesce(c.envio_auto_propuesta, false) then return 'apagado'; end if;
  select * into v_prop from public.propuestas where id = p_propuesta;
  if v_prop.estado <> 'aprobada' or v_prop.estado_cliente in ('aceptada', 'no_aceptada') then return 'no aplica'; end if;
  select * into v_op from public.oportunidades where id = v_prop.oportunidad_id;
  if v_op.etapa in ('ganada', 'perdida') then return 'no aplica'; end if;
  select * into v_ent from public.entidades where id = v_op.entidad_id;
  select * into v_com from public.perfiles where id = coalesce(v_op.responsable_id, v_prop.enviada_por);
  v_con := public.contacto_para_propuesta(v_op.id);

  if v_con.id is null then
    v_motivo := 'la entidad no tiene gerente (ni quien decide o firma) con correo';
  elsif not coalesce(c.avisos_activos, false) then
    v_motivo := 'los avisos por correo están apagados en Configuración';
  elsif public.remitente_efectivo(c.remitente_avisos) <> trim(c.remitente_avisos) or lower(c.remitente_avisos) like '%@resend.dev%' then
    v_motivo := 'el remitente de los avisos no es de un dominio propio verificado en Resend';
  elsif trim(coalesce(c.url_crm, '')) = '' then
    v_motivo := 'falta la dirección del sistema en Configuración › Avisos';
  elsif v_prop.vigente_hasta is not null and v_prop.vigente_hasta < v_hoy then
    v_motivo := 'la propuesta ya está vencida';
  end if;

  if v_motivo <> '' then
    insert into public.eventos (oportunidad_id, tipo, detalle)
    values (v_op.id, 'propuesta', 'Propuesta ' || v_prop.numero || ': no se envió sola al cliente porque ' || v_motivo || '. Envíela desde la propuesta.');
    if coalesce(v_op.responsable_id, v_prop.enviada_por) is not null then
      perform public.encolar_aviso_unico(coalesce(v_op.responsable_id, v_prop.enviada_por), 'propuesta_no_enviada',
        'no_enviada:' || v_prop.id || ':' || v_prop.version,
        'Envíe usted la propuesta ' || v_prop.numero || ' a ' || v_ent.nombre,
        'La propuesta ' || v_prop.numero || ' de ' || v_ent.nombre || ' quedó aprobada, pero no se le pudo enviar sola al cliente porque '
        || v_motivo || '.' || E'\n\nEnvíela desde la propuesta (Correo o WhatsApp, con el enlace para aceptarla en línea) y márquela como enviada.');
    end if;
    -- Que quede la tarea de enviarla (la aprobación del director ya la crea; esto cubre cualquier otro camino).
    if not exists (select 1 from public.tareas where propuesta_id = v_prop.id and automatica and not hecha and titulo like 'Enviar la propuesta%') then
      insert into public.tareas (oportunidad_id, propuesta_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
      values (v_op.id, v_prop.id, 'Enviar la propuesta ' || v_prop.numero || ' al gerente', 'propuesta', v_hoy,
              coalesce(v_op.responsable_id, v_prop.enviada_por), auth.uid(), true);
    end if;
    return v_motivo;
  end if;

  v_token := public.enlace_interno_propuesta(v_prop.id);
  v_url := regexp_replace(trim(c.url_crm), '/+$', '') || '/propuesta/' || v_token;
  v_trat := public.saludo_contacto(v_con.nombre, v_con.tratamiento);
  v_datos := jsonb_build_object(
    'saludo', coalesce(nullif(v_trat ->> 'saludo', ''), 'Estimado(a)'),
    'gerente', trim(v_con.nombre),
    'gerente_con_tratamiento', concat_ws(' ', nullif(v_trat ->> 'abrev', ''), trim(v_con.nombre)),
    'tratamiento', coalesce(v_trat ->> 'abrev', ''),
    'gerente_cargo', coalesce(v_con.cargo, ''),
    'entidad', v_ent.nombre,
    'ciudad', coalesce(v_ent.ciudad, ''),
    'comercial', coalesce(nullif(trim(v_com.nombre), ''), 'El equipo comercial'),
    'comercial_cargo', coalesce(nullif(trim(v_com.cargo), ''), 'Asesor comercial'),
    'propuesta', v_prop.numero,
    'valor_mensual', public.pesos_texto(v_prop.valor_mensual),
    'vigencia', public.fecha_texto(v_prop.vigente_hasta),
    'enlace_propuesta', v_url);

  -- Texto: la plantilla «Envío de propuesta» si está activa; si no, uno fijo.
  select * into v_pl from public.plantillas_correo where nombre = 'Envío de propuesta' and activa order by orden limit 1;
  v_asunto := coalesce(v_pl.asunto, 'Propuesta {{propuesta}} para {{entidad}}');
  v_cuerpo := coalesce(v_pl.cuerpo, E'Hola, {{gerente}}:\n\nLe comparto la propuesta {{propuesta}} para {{entidad}}. En este enlace la puede ver y descargar y, si está de acuerdo, aceptarla en línea:\n{{enlace_propuesta}}\n\nLa suscripción es de {{valor_mensual}} al mes y la propuesta está vigente hasta el {{vigencia}}.\n\nQuedo atento a sus comentarios. Con gusto la revisamos juntos en una llamada corta.\n\nCordialmente,\n{{comercial}}\n{{comercial_cargo}}');
  -- El enlace siempre va, aunque alguien lo haya quitado de la plantilla.
  if v_cuerpo !~ '\{\{\s*enlace_propuesta\s*\}\}' then
    v_cuerpo := v_cuerpo || E'\n\nVea, descargue y acepte la propuesta en línea aquí:\n{{enlace_propuesta}}';
  end if;
  v_asunto := left(public.llenar_variables(v_asunto, v_datos), 200);
  v_cuerpo := left(public.llenar_variables(v_cuerpo, v_datos), 6000);

  insert into public.avisos (tipo, perfil_id, correo, asunto, texto, responder_a)
  values ('propuesta_cliente', null, lower(trim(v_con.correo)), v_asunto, v_cuerpo,
          case when coalesce(v_com.correo, '') like '%@%' then v_com.correo end);

  perform public.marcar_propuesta_enviada(v_prop.id, trim(v_con.nombre) || ' <' || lower(trim(v_con.correo)) || '>');
  insert into public.eventos (oportunidad_id, tipo, detalle, contacto_id)
  values (v_op.id, 'propuesta', 'Propuesta ' || v_prop.numero || ' v' || v_prop.version || ': enviada por correo a ' || trim(v_con.nombre)
          || ' (' || lower(trim(v_con.correo)) || ') con el enlace para verla y aceptarla en línea', v_con.id);
  return 'enviada';
end $$;

-- Disparador: al final de la transacción en que la propuesta quedó aprobada (así ya existe la tarea
-- «Enviar la propuesta» que crea la aprobación, y se cierra). Nunca frena la aprobación.
create or replace function public.al_aprobar_propuesta()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_actual public.propuestas;
begin
  select * into v_actual from public.propuestas where id = new.id;
  if v_actual.estado <> 'aprobada' or v_actual.version <> new.version then return null; end if;
  begin
    perform public.enviar_propuesta_cliente(new.id);
  exception when others then
    insert into public.eventos (oportunidad_id, tipo, detalle)
    values (new.oportunidad_id, 'propuesta', left('Propuesta ' || new.numero || ': no se pudo enviar sola al cliente (' || sqlerrm || '). Envíela desde la propuesta.', 6000));
  end;
  return null;
end $$;

drop trigger if exists propuesta_envio_cliente on public.propuestas;
create constraint trigger propuesta_envio_cliente
  after update of estado on public.propuestas
  deferrable initially deferred
  for each row
  when (new.estado = 'aprobada' and old.estado is distinct from 'aprobada')
  execute function public.al_aprobar_propuesta();

-- ---------------------------------------------------------------------------
-- 6. Respuesta del cliente marcada por el comercial
-- ---------------------------------------------------------------------------
create or replace function public.cliente_no_acepto(p_propuesta uuid, p_motivo text, p_comentario text default '', p_competidor text default '')
returns public.propuestas language plpgsql security definer set search_path = public as $$
declare
  v_prop public.propuestas;
  v_error text;
  v_motivo text := coalesce(nullif(trim(p_motivo), ''), 'otro');
begin
  if not public.es_miembro() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if v_motivo not in ('precio', 'otro_proveedor', 'presupuesto', 'sin_respuesta', 'no_prioridad', 'otro') then
    raise exception 'Motivo no válido' using errcode = '22023';
  end if;
  select * into v_prop from public.propuestas where id = p_propuesta for update;
  if not found or not public.puede_ver_oportunidad(v_prop.oportunidad_id) then raise exception 'La propuesta no existe' using errcode = '42501'; end if;
  if v_prop.estado <> 'aprobada' then raise exception 'Solo una propuesta aprobada puede quedar no aceptada'; end if;
  if v_prop.estado_cliente = 'aceptada' then raise exception 'Esta propuesta ya fue aceptada por el cliente.'; end if;

  update public.propuestas set estado_cliente = 'no_aceptada', actualizado_en = now() where id = v_prop.id returning * into v_prop;
  update public.tareas set hecha = true where propuesta_id = v_prop.id and automatica and not hecha;
  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (v_prop.oportunidad_id, 'propuesta', left('Propuesta ' || v_prop.numero || ': no aceptada por el cliente'
    || case when trim(coalesce(p_comentario, '')) <> '' then ': ' || trim(p_comentario) else '' end, 6000));
  v_error := public.cerrar_por_cliente(v_prop.oportunidad_id, false, v_motivo, p_comentario, p_competidor);
  if v_error <> '' then raise exception 'No se pudo pasar a Perdida: %', v_error; end if;
  return v_prop;
end $$;

-- Igual que antes, pero «aceptada» pasa a Ganada sin frenos internos y «no aceptada» pasa a Perdida.
-- «enviada» usa marcar_propuesta_enviada (mismos seguimientos que antes).
create or replace function public.estado_cliente_propuesta(p_propuesta uuid, p_estado text)
returns public.propuestas
language plpgsql security definer set search_path = public as $$
declare
  v_prop public.propuestas;
  v_error text;
begin
  if not public.es_miembro() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_estado not in ('sin_enviar', 'enviada', 'aceptada', 'no_aceptada') then raise exception 'Estado no válido'; end if;
  if p_estado = 'no_aceptada' then return public.cliente_no_acepto(p_propuesta, 'otro', '', ''); end if;
  select * into v_prop from public.propuestas where id = p_propuesta for update;
  if not found or not public.puede_ver_oportunidad(v_prop.oportunidad_id) then raise exception 'La propuesta no existe'; end if;
  if v_prop.estado <> 'aprobada' and p_estado <> 'sin_enviar' then
    raise exception 'Solo una propuesta aprobada se puede enviar al cliente';
  end if;

  if p_estado = 'enviada' then
    v_prop := public.marcar_propuesta_enviada(v_prop.id, '');
  else
    update public.propuestas set
      estado_cliente = p_estado,
      enviada_cliente_en = case when p_estado = 'sin_enviar' then null else enviada_cliente_en end,
      enviada_cliente_a = case when p_estado = 'sin_enviar' then '' else enviada_cliente_a end,
      actualizado_en = now()
    where id = v_prop.id returning * into v_prop;
  end if;

  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (v_prop.oportunidad_id, 'propuesta', 'Propuesta ' || v_prop.numero || ': ' ||
    case p_estado when 'enviada' then 'enviada al cliente' when 'aceptada' then 'aceptada por el cliente' else 'marcada sin enviar' end);

  if p_estado = 'aceptada' then
    update public.tareas set hecha = true where propuesta_id = v_prop.id and automatica and not hecha;
    v_error := public.cerrar_por_cliente(v_prop.oportunidad_id, true);
    if v_error <> '' then raise exception 'No se pudo pasar a Ganada: %', v_error; end if;
  end if;
  return v_prop;
end $$;

-- ---------------------------------------------------------------------------
-- 7. El cliente acepta en línea: como antes, pero ya no lo frenan las reglas internas.
-- ---------------------------------------------------------------------------
create or replace function public.propuesta_aceptar(p_token text, p_nombre text, p_cargo text, p_acepto boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_enl public.propuesta_enlaces;
  v_prop public.propuestas;
  v_op public.oportunidades;
  v_ent public.entidades;
  v_nombre text := left(regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), 150);
  v_cargo text := left(regexp_replace(trim(coalesce(p_cargo, '')), '\s+', ' ', 'g'), 150);
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_error text;
begin
  v_enl := public.enlace_valido(p_token);
  if v_enl.token is null then raise exception 'El enlace no es válido o ya no está activo.' using errcode = '22023'; end if;
  if not coalesce(p_acepto, false) then raise exception 'Marque la casilla para confirmar la aceptación.' using errcode = '22023'; end if;
  if length(v_nombre) < 3 then raise exception 'Escriba su nombre completo.' using errcode = '22023'; end if;
  if v_cargo = '' then raise exception 'Escriba su cargo.' using errcode = '22023'; end if;

  select * into v_prop from public.propuestas where id = v_enl.propuesta_id for update;
  if v_prop.estado_cliente = 'aceptada' then
    return jsonb_build_object('ok', true, 'ya', true);
  end if;
  if v_prop.estado <> 'aprobada' then raise exception 'Esta propuesta se está actualizando. Pida la versión nueva a su asesor.' using errcode = '22023'; end if;
  if v_prop.estado_cliente = 'no_aceptada' then raise exception 'Esta propuesta quedó cerrada. Comuníquese con su asesor.' using errcode = '22023'; end if;
  if v_prop.vigente_hasta is not null and v_prop.vigente_hasta < v_hoy then
    raise exception 'Esta propuesta venció el %. Pida a su asesor una propuesta actualizada.', to_char(v_prop.vigente_hasta, 'DD/MM/YYYY') using errcode = '22023';
  end if;
  select * into v_op from public.oportunidades where id = v_prop.oportunidad_id;
  select * into v_ent from public.entidades where id = v_op.entidad_id;

  update public.propuesta_enlaces set aceptada_en = now(), aceptada_nombre = v_nombre, aceptada_cargo = v_cargo
    where token = v_enl.token;
  update public.propuestas set estado_cliente = 'aceptada', actualizado_en = now() where id = v_prop.id;
  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (v_op.id, 'propuesta', 'Propuesta ' || v_prop.numero || ': aceptada en línea por ' || v_nombre || ' (' || v_cargo || ')');
  update public.tareas set hecha = true where propuesta_id = v_prop.id and automatica and not hecha;

  -- La oportunidad pasa a Ganada (con su postventa y su contrato). Si algo lo impide, la aceptación queda
  -- registrada igual y el comercial recibe una tarea para terminar el paso.
  v_error := public.cerrar_por_cliente(v_op.id, true);
  if v_error <> '' then
    insert into public.eventos (oportunidad_id, tipo, detalle)
    values (v_op.id, 'propuesta', left('No se pudo pasar a Ganada automáticamente: ' || v_error, 6000));
    insert into public.tareas (oportunidad_id, propuesta_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
    values (v_op.id, v_prop.id, left('Pasar a Ganada: el cliente aceptó en línea la propuesta ' || v_prop.numero, 300),
            'otro', v_hoy, v_op.responsable_id, null, false);
  end if;

  if v_op.responsable_id is not null then
    perform public.encolar_aviso_unico(v_op.responsable_id, 'propuesta_aceptada', 'aceptada:' || v_prop.id,
      v_ent.nombre || ' aceptó la propuesta ' || v_prop.numero,
      v_nombre || ' (' || v_cargo || ') aceptó en línea la propuesta ' || v_prop.numero || ' de ' || v_ent.nombre || '.' ||
      case when v_error = '' then E'\n\nLa oportunidad ya está en Ganada y se agendaron las tareas de implementación.'
           else E'\n\nNo se pudo pasar a Ganada sola: revise la oportunidad (' || v_error || ').' end);
  end if;
  return jsonb_build_object('ok', true, 'ya', false);
end $$;

-- ---------------------------------------------------------------------------
-- 8. El cliente rechaza en línea → Perdida con su motivo
-- ---------------------------------------------------------------------------
create or replace function public.propuesta_rechazar(p_token text, p_nombre text, p_cargo text, p_motivo text, p_comentario text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_enl public.propuesta_enlaces;
  v_prop public.propuestas;
  v_op public.oportunidades;
  v_ent public.entidades;
  v_nombre text := left(regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), 150);
  v_cargo text := left(regexp_replace(trim(coalesce(p_cargo, '')), '\s+', ' ', 'g'), 150);
  v_motivo text := coalesce(nullif(trim(p_motivo), ''), 'otro');
  v_comentario text := left(trim(coalesce(p_comentario, '')), 2000);
  v_etiqueta text;
  v_error text;
begin
  v_enl := public.enlace_valido(p_token);
  if v_enl.token is null then raise exception 'El enlace no es válido o ya no está activo.' using errcode = '22023'; end if;
  if v_motivo not in ('precio', 'otro_proveedor', 'presupuesto', 'no_prioridad', 'otro') then
    raise exception 'Escoja el motivo.' using errcode = '22023';
  end if;
  if length(v_nombre) < 3 then raise exception 'Escriba su nombre completo.' using errcode = '22023'; end if;
  if v_cargo = '' then raise exception 'Escriba su cargo.' using errcode = '22023'; end if;

  select * into v_prop from public.propuestas where id = v_enl.propuesta_id for update;
  if v_prop.estado_cliente = 'no_aceptada' then return jsonb_build_object('ok', true, 'ya', true); end if;
  if v_prop.estado_cliente = 'aceptada' then raise exception 'Esta propuesta ya fue aceptada. Comuníquese con su asesor.' using errcode = '22023'; end if;
  if v_prop.estado <> 'aprobada' then raise exception 'Esta propuesta se está actualizando. Pida la versión nueva a su asesor.' using errcode = '22023'; end if;
  select * into v_op from public.oportunidades where id = v_prop.oportunidad_id;
  select * into v_ent from public.entidades where id = v_op.entidad_id;
  v_etiqueta := case v_motivo when 'precio' then 'el precio' when 'otro_proveedor' then 'eligió otro proveedor'
                  when 'presupuesto' then 'no hay presupuesto' when 'no_prioridad' then 'no es prioridad ahora' else 'otro motivo' end;

  update public.propuesta_enlaces set rechazada_en = now(), rechazada_nombre = v_nombre, rechazada_cargo = v_cargo,
    rechazada_motivo = v_motivo, rechazada_comentario = v_comentario
  where token = v_enl.token;
  update public.propuestas set estado_cliente = 'no_aceptada', actualizado_en = now() where id = v_prop.id;
  update public.tareas set hecha = true where propuesta_id = v_prop.id and automatica and not hecha;
  insert into public.eventos (oportunidad_id, tipo, detalle)
  values (v_op.id, 'propuesta', left('Propuesta ' || v_prop.numero || ': rechazada en línea por ' || v_nombre || ' (' || v_cargo || '). Motivo: '
    || v_etiqueta || case when v_comentario <> '' then '. «' || v_comentario || '»' else '' end, 6000));

  v_error := public.cerrar_por_cliente(v_op.id, false, v_motivo,
    'Rechazó la propuesta ' || v_prop.numero || ' en línea: ' || v_nombre || ' (' || v_cargo || ')'
    || case when v_comentario <> '' then '. ' || v_comentario else '' end, '');
  if v_error <> '' then
    insert into public.eventos (oportunidad_id, tipo, detalle)
    values (v_op.id, 'propuesta', left('No se pudo pasar a Perdida automáticamente: ' || v_error, 6000));
  end if;

  if v_op.responsable_id is not null then
    perform public.encolar_aviso_unico(v_op.responsable_id, 'propuesta_rechazada', 'rechazada:' || v_prop.id,
      v_ent.nombre || ' no aceptó la propuesta ' || v_prop.numero,
      v_nombre || ' (' || v_cargo || ') indicó en línea que ' || v_ent.nombre || ' no acepta la propuesta ' || v_prop.numero
      || '. Motivo: ' || v_etiqueta || '.' || case when v_comentario <> '' then E'\n\nComentario: «' || v_comentario || '»' else '' end
      || case when v_error = '' then E'\n\nLa oportunidad quedó en Perdida y se agendó cuándo volver a intentar.'
              else E'\n\nNo se pudo pasar a Perdida sola: revise la oportunidad (' || v_error || ').' end);
  end if;
  return jsonb_build_object('ok', true, 'ya', false);
end $$;

-- ---------------------------------------------------------------------------
-- 9. Permisos
-- ---------------------------------------------------------------------------
revoke execute on function public.pesos_texto(numeric), public.fecha_texto(date), public.llenar_variables(text, jsonb),
  public.contacto_para_propuesta(uuid), public.enlace_interno_propuesta(uuid), public.cerrar_por_cliente(uuid, boolean, text, text, text),
  public.validar_datos_para_proponer(), public.marcar_propuesta_enviada(uuid, text), public.enviar_propuesta_cliente(uuid),
  public.al_aprobar_propuesta()
  from public, anon, authenticated;

revoke execute on function public.cliente_no_acepto(uuid, text, text, text), public.estado_cliente_propuesta(uuid, text) from public, anon;
grant execute on function public.cliente_no_acepto(uuid, text, text, text), public.estado_cliente_propuesta(uuid, text) to authenticated;

-- Públicas a propósito (enlace privado /propuesta/<token>).
revoke execute on function public.propuesta_aceptar(text, text, text, boolean), public.propuesta_rechazar(text, text, text, text, text) from public;
grant execute on function public.propuesta_aceptar(text, text, text, boolean), public.propuesta_rechazar(text, text, text, text, text) to anon, authenticated;
