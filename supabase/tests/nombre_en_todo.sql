-- Pruebas del nombre configurado en todo lugar. Correr con 20270405000000_nombre_en_todo.sql aplicada y los usuarios
-- de flujo.sql (01 administrador).
\set ON_ERROR_STOP on
reset role;
update configuracion set nombre_sistema = 'CRM PAIH' where id = 1;

-- 1. Nombre de la empresa a partir del nombre del sistema.
do $$ begin
  if empresa_de('CRM PAIH') <> 'PAIH' or empresa_de('crm de Analítica Salud') <> 'Analítica Salud'
     or empresa_de('Zeus') <> 'Zeus' or empresa_de('Zeus CRM') <> 'Zeus' or empresa_de('Sistema Norte') <> 'Norte'
     or empresa_de('CRM') <> 'CRM' then
    raise exception 'FALLA: empresa_de';
  end if;
  if cambiar_nombre('Propuesta PAIH-2026-0001 de PAIH en el CRM PAIH', 'CRM PAIH', 'CRM PAIH Salud')
     <> 'Propuesta PAIH-2026-0001 de PAIH Salud en el CRM PAIH Salud' then
    raise exception 'FALLA: cambiar_nombre %', cambiar_nombre('Propuesta PAIH-2026-0001 de PAIH en el CRM PAIH', 'CRM PAIH', 'CRM PAIH Salud');
  end if;
  if cambiar_nombre('PAIHX y PAIH.', 'CRM PAIH', 'A\1 & b') <> 'PAIHX y A\1 & b.' then
    raise exception 'FALLA: caracteres especiales %', cambiar_nombre('PAIHX y PAIH.', 'CRM PAIH', 'A\1 & b');
  end if;
  if con_empresa('Tableros PAIH') <> 'Tableros PAIH' then raise exception 'FALLA: con el nombre por defecto no cambia nada'; end if;
  raise notice 'OK: reglas del nombre de la empresa';
end $$;

-- 2. Ninguna función de la base deja «PAIH» fijo donde lo ve una persona.
do $$
declare v text;
begin
  select string_agg(proname, ', ') into v from pg_proc
   where pronamespace = 'public'::regnamespace and prosrc like '%PAIH%'
     and proname not in ('nombre_sistema', 'proteger_nombre_sistema', 'con_empresa', 'cambiar_nombre', 'avisos_con_nombre_sistema',
                         'enviar_propuesta', 'whatsapp_guardar_clave',
                         -- estos escriben «CRM PAIH» en avisos, que el disparador de avisos cambia al encolar:
                         'encolar_aviso', 'encolar_aviso_unico', 'enviar_resumen_diario', 'enviar_informe_semanal',
                         'probar_automatizacion', 'probar_aviso');
  if v is not null then raise exception 'FALLA: «PAIH» fijo en: %', v; end if;
  raise notice 'OK: funciones sin «PAIH» fijo';
end $$;

-- Plantillas de WhatsApp de prueba: una activa (aprobada por Meta) no se toca.
insert into whatsapp_plantillas (nombre, titulo, cuerpo, variables, activa)
values ('prueba_activa_paih', 'Activa PAIH', 'Hola {{1}}, le escribe PAIH ya', array['gerente'], true);
update whatsapp_plantillas set activa = false where nombre = 'presentacion_paih';

-- 3. El administrador cambia el nombre: textos editables, avisos, oportunidades y página pública.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update configuracion set nombre_sistema = 'CRM Analítica Salud' where id = 1;
reset role;
do $$ begin
  if nombre_empresa() <> 'Analítica Salud' then raise exception 'FALLA: nombre_empresa %', nombre_empresa(); end if;
  if exists (select 1 from plantillas_correo where asunto || cuerpo like '%PAIH%') then raise exception 'FALLA: plantillas de correo con PAIH'; end if;
  if not exists (select 1 from plantillas_correo where cuerpo like '%le escribo de Analítica Salud%') then raise exception 'FALLA: plantilla sin el nombre'; end if;
  if (select respuesta_asunto from configuracion where id = 1) <> 'Recibimos su solicitud · Analítica Salud' then raise exception 'FALLA: respuesta del formulario'; end if;
  if (select asistente_instrucciones from configuracion where id = 1) not like 'Analítica Salud vende%' then raise exception 'FALLA: instrucciones del asistente'; end if;
  if exists (select 1 from guia_etapas where cadencia::text like '%PAIH%') then raise exception 'FALLA: guía de etapas'; end if;
  if exists (select 1 from calificacion_criterios where pregunta || guia like '%PAIH%') then raise exception 'FALLA: calificación'; end if;
  if not exists (select 1 from whatsapp_plantillas where nombre = 'presentacion_paih' and cuerpo like 'Buen día {{1}}. Soy {{2}} de Analítica Salud.%'
                 and titulo = 'Presentación de Analítica Salud (primer contacto)') then raise exception 'FALLA: plantilla de WhatsApp'; end if;
  if (select cuerpo from whatsapp_plantillas where nombre = 'prueba_activa_paih') <> 'Hola {{1}}, le escribe PAIH ya'
     or (select titulo from whatsapp_plantillas where nombre = 'prueba_activa_paih') <> 'Activa Analítica Salud' then
    raise exception 'FALLA: cambió una plantilla de WhatsApp aprobada';
  end if;
  if not exists (select 1 from auditoria where tabla = 'plantillas_correo' and actor_id = '00000000-0000-0000-0000-000000000001') then
    raise exception 'FALLA: el cambio de las plantillas no quedó en auditoría';
  end if;
  raise notice 'OK: textos editables con el nombre nuevo';
end $$;

select public.encolar_aviso('00000000-0000-0000-0000-000000000001', 'prueba', 'Prueba de avisos del CRM PAIH',
                            'Ofrecer PAIH a la clínica (propuesta PAIH-2027-0001)');
do $$ declare r record; begin
  select * into r from avisos where tipo = 'prueba' order by creado_en desc limit 1;
  if r.asunto <> 'Prueba de avisos del CRM Analítica Salud'
     or r.texto not like 'Ofrecer Analítica Salud a la clínica (propuesta PAIH-2027-0001)%Aviso automático del CRM Analítica Salud' then
    raise exception 'FALLA: aviso % / %', r.asunto, r.texto;
  end if;
  raise notice 'OK: avisos con el nombre nuevo';
end $$;

do $$ declare v_ent uuid; v_op uuid; begin
  select id into v_ent from entidades limit 1;
  insert into oportunidades (entidad_id, titulo, etapa) values (v_ent, 'Tableros PAIH', 'prospecto') returning id into v_op;
  if (select titulo from oportunidades where id = v_op) <> 'Tableros Analítica Salud' then raise exception 'FALLA: título de la oportunidad'; end if;
  delete from oportunidades where id = v_op;
  if remitente_efectivo('') not like 'CRM Analítica Salud <%' and remitente_efectivo('') not like '%Analítica Salud%' then
    raise exception 'FALLA: remitente por defecto %', remitente_efectivo('');
  end if;
  raise notice 'OK: oportunidades y remitente con el nombre nuevo';
end $$;

set role anon;
do $$ begin
  if identidad_publica() ->> 'empresa' <> 'Analítica Salud' or identidad_publica() ->> 'sistema' <> 'CRM Analítica Salud' then
    raise exception 'FALLA: identidad pública %', identidad_publica();
  end if;
  raise notice 'OK: identidad pública sin sesión';
end $$;
reset role;

-- 4. Otro cambio y de vuelta: los textos vuelven a quedar como estaban.
update configuracion set nombre_sistema = 'Zeus' where id = 1;
do $$ begin
  if not exists (select 1 from plantillas_correo where cuerpo like '%le escribo de Zeus%') then raise exception 'FALLA: segundo cambio'; end if;
end $$;
update configuracion set nombre_sistema = 'CRM PAIH' where id = 1;
do $$ begin
  if not exists (select 1 from plantillas_correo where cuerpo like '%le escribo de PAIH.%')
     or (select respuesta_asunto from configuracion where id = 1) <> 'Recibimos su solicitud · PAIH' then
    raise exception 'FALLA: no volvió al nombre original';
  end if;
  raise notice 'OK: los textos siguen al nombre en cada cambio';
end $$;

delete from whatsapp_plantillas where nombre = 'prueba_activa_paih';
update whatsapp_plantillas set activa = true where nombre = 'presentacion_paih';
select 'NOMBRE EN TODO OK' as resultado;
