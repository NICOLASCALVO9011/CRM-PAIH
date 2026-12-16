-- Pruebas del agente comercial (tramo 1: prospectar). Correr con 20270420000000_agente_comercial.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
-- Prestadores de prueba en el REPS (los dos primeros entran; el tercero es profesional independiente; el cuarto ya está en el CRM).
delete from reps_prestadores where codigo_habilitacion like '0500199%';
insert into reps_prestadores (codigo_habilitacion, nit_base, nombre, naturaleza, municipio_codigo, departamento, municipio, gerente,
                              sedes, camas, camas_uci, complejidad, servicios_clave, clase, telefono, correo)
values ('050019900001', '890900001', 'CLINICA AGENTE GRANDE', 'privada', '05001', 'Antioquia', 'Medellín', 'Ana Gerente', 3, 150, 12,
        'Alta', '{Urgencias,"Cuidado intensivo"}', 'Instituciones - IPS', '6041234567', 'info@grande.co'),
       ('050019900002', '890900002', 'HOSPITAL AGENTE MEDIANO', 'publica', '05001', 'Antioquia', 'Medellín', '', 1, 30, 0,
        'Mediana', '{}', 'Instituciones - IPS', '', ''),
       ('050019900003', '890900003', 'DOCTOR INDEPENDIENTE', 'privada', '05001', 'Antioquia', 'Medellín', '', 1, 0, 0,
        'Baja', '{}', 'Profesional Independiente', '', ''),
       ('050019900004', '900123456', 'CLINICA PRUEBA REPS', 'privada', '76001', 'Valle del Cauca', 'Cali', '', 1, 40, 0,
        'Mediana', '{}', 'Instituciones - IPS', '', '');

set role authenticated;

-- 1. El vendedor no tiene el agente por defecto; el gerente comercial sí.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  perform agente_iniciar_corrida('manual');
  raise exception 'FALLA: el vendedor inició una corrida';
exception when sqlstate '42501' then raise notice 'OK: el vendedor no tiene el agente';
end $$;
do $$ begin
  if exists (select 1 from agente_prospectos) or exists (select 1 from agente_config) then raise exception 'FALLA: el vendedor ve el agente'; end if;
  raise notice 'OK: el vendedor no ve la bandeja';
end $$;

-- 2. Viene apagado; el gerente lo configura y lo enciende (queda en la auditoría).
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  perform agente_iniciar_corrida('manual');
  raise exception 'FALLA: debió estar apagado';
exception when sqlstate '55000' then raise notice 'OK: viene apagado';
end $$;
update agente_config set activo = true, departamentos = '{05,05,xx}', por_corrida = 5, tope_mes = 3, sistema_objetivo = ' SistemaX ' where id = 1;
do $$ begin
  if (select departamentos from agente_config) <> '{05}' or (select sistema_objetivo from agente_config) <> 'SistemaX' then
    raise exception 'FALLA: no limpió la configuración %', (select row_to_json(c) from agente_config c);
  end if;
  raise notice 'OK: configuración limpia';
end $$;

-- 3. Vista previa: solo los de Antioquia, sin el independiente ni el que ya está en el CRM, el grande primero.
do $$ declare v jsonb; begin
  v := agente_vista_previa(10);
  if (v ->> 'total')::int <> 2 or v -> 'lista' -> 0 ->> 'codigo' <> '050019900001' then raise exception 'FALLA: vista previa %', v; end if;
  if (v -> 'lista' -> 0 ->> 'puntaje')::int <= (v -> 'lista' -> 1 ->> 'puntaje')::int then raise exception 'FALLA: orden %', v; end if;
  raise notice 'OK: candidatos filtrados y ordenados por puntaje';
end $$;

-- 4. Corrida manual: reserva los candidatos sin teléfono ni correo; una a la vez.
do $$ declare r jsonb; v_cor uuid; begin
  r := agente_iniciar_corrida('manual');
  v_cor := (r ->> 'corrida_id')::uuid;
  if jsonb_array_length(r -> 'candidatos') <> 2 then raise exception 'FALLA: candidatos %', r; end if;
  if r::text ~ '6041234567' or r::text ~ 'info@grande.co' then raise exception 'FALLA: envió teléfono o correo a la IA'; end if;
  if r ->> 'sistema_objetivo' <> 'SistemaX' or r ->> 'empresa' is null then raise exception 'FALLA: contexto %', r; end if;
  begin
    perform agente_iniciar_corrida('manual');
    raise exception 'FALLA: dos corridas a la vez';
  exception when sqlstate '55000' then raise notice 'OK: una corrida a la vez';
  end;
  perform agente_lote_enviado(v_cor, 'msgbatch_prueba01');
  if (select estado from agente_corridas where id = v_cor) <> 'en_proceso' then raise exception 'FALLA: lote no quedó en proceso'; end if;
  if jsonb_array_length(agente_lotes_pendientes()) <> 1 then raise exception 'FALLA: pendientes'; end if;

  -- Resultado del grande (con el software nombrado en el correo → alerta) y error en el mediano.
  perform agente_guardar((select id from agente_prospectos where codigo_habilitacion = '050019900001'), true,
    '{"encaje": 90, "resumen": "Clínica en crecimiento.", "necesidades": ["Indicadores de cartera"], "fuentes": [{"titulo": "Sitio", "url": "https://grande.co"}],
      "sitio_web": "https://grande.co", "correo": {"asunto": "Indicadores", "cuerpo": "Vimos que usan sistemax para facturar."}}',
    null, 'claude-opus-5-5', 20000, 3000, 4, 0.09);
  perform agente_guardar((select id from agente_prospectos where codigo_habilitacion = '050019900002'), false, null, 'La IA no respondió', 'claude-opus-5-5', 0, 0, 0, 0);
  -- Guardar dos veces no daña nada.
  perform agente_guardar((select id from agente_prospectos where codigo_habilitacion = '050019900001'), false, null, 'repetido', 'x', 1, 1, 1, 1);
  perform agente_cerrar_corrida(v_cor, true);
end $$;
do $$ declare a agente_prospectos; k agente_corridas; begin
  select * into a from agente_prospectos where codigo_habilitacion = '050019900001';
  -- 0,4·reglas + 0,6·90
  if a.estado <> 'investigado' or a.clasificacion <> 'A' or a.puntaje <> round(0.4 * a.puntaje_reglas + 54) then raise exception 'FALLA: clasificación %', row_to_json(a); end if;
  if a.alerta = '' then raise exception 'FALLA: no alertó el software en el correo'; end if;
  if a.costo_usd <> 0.09 or a.busquedas <> 4 then raise exception 'FALLA: costo %', row_to_json(a); end if;
  if (select estado from agente_prospectos where codigo_habilitacion = '050019900002') <> 'error' then raise exception 'FALLA: error'; end if;
  select * into k from agente_corridas order by creado_en desc limit 1;
  if k.estado <> 'terminada' or k.investigados <> 1 or k.errores <> 1 or k.costo_usd <> 0.09 then raise exception 'FALLA: corrida %', row_to_json(k); end if;
  raise notice 'OK: resultados guardados, clasificados y con costo';
end $$;

-- 5. Tope del mes (3): ya van 1 investigado (el error no cuenta) → la siguiente corrida reintenta el mediano.
do $$ declare r jsonb; begin
  r := agente_iniciar_corrida('manual');
  if jsonb_array_length(r -> 'candidatos') <> 1 or r -> 'candidatos' -> 0 -> 'prestador' ->> 'nombre' <> 'HOSPITAL AGENTE MEDIANO' then
    raise exception 'FALLA: reintento del error %', r; end if;
  perform agente_cerrar_corrida((r ->> 'corrida_id')::uuid, false, 'No se pudo crear el lote');
  raise notice 'OK: los errores se reintentan';
end $$;
update agente_config set tope_mes = 1 where id = 1;
do $$ begin
  perform agente_iniciar_corrida('manual');
  raise exception 'FALLA: pasó el tope';
exception when sqlstate '54000' then raise notice 'OK: tope mensual';
end $$;

-- 6. No se aprueba un correo que nombra el software; con el correo corregido crea todo.
do $$ declare v_id uuid := (select id from agente_prospectos where codigo_habilitacion = '050019900001'); r jsonb; begin
  begin
    perform agente_aprobar(v_id, 'Indicadores', 'Vimos que usan SISTEMAX para facturar y queremos ayudar.', 'Ana Gerente', 'Gerente', 'ana@grande.co');
    raise exception 'FALLA: aprobó un correo con el software';
  exception when sqlstate '22023' then raise notice 'OK: bloquea el nombre del software';
  end;
  r := agente_aprobar(v_id, 'Indicadores para su clínica', 'Doctora Ana, queremos mostrarle cómo tener la cartera al día en un tablero.',
                      'Ana Gerente', 'Gerente general', 'Ana@Grande.co', null, 'Doctora');
  if not exists (select 1 from entidades where id = (r ->> 'entidad_id')::uuid and reps_codigo = '050019900001' and origen = 'prospeccion' and camas = 150) then
    raise exception 'FALLA: entidad'; end if;
  if not exists (select 1 from contactos where entidad_id = (r ->> 'entidad_id')::uuid and es_gerente and correo = 'ana@grande.co' and tratamiento = 'Doctora') then
    raise exception 'FALLA: contacto'; end if;
  if not exists (select 1 from oportunidades where id = (r ->> 'oportunidad_id')::uuid and etapa = 'prospecto'
                 and responsable_id = '00000000-0000-0000-0000-000000000003') then raise exception 'FALLA: oportunidad'; end if;
  if not exists (select 1 from eventos where oportunidad_id = (r ->> 'oportunidad_id')::uuid and detalle like '%clasificación A%') then
    raise exception 'FALLA: nota'; end if;
  if not exists (select 1 from tareas where id = (r ->> 'tarea_id')::uuid and tipo = 'correo' and not hecha) then raise exception 'FALLA: tarea'; end if;
  begin
    perform agente_aprobar(v_id, 'Otra vez', 'Texto suficiente para un correo de prueba.', '', '', '');
    raise exception 'FALLA: aprobó dos veces';
  exception when sqlstate '55000' then raise notice 'OK: se aprueba una sola vez';
  end;
  perform agente_marcar_enviado(v_id);
  if not exists (select 1 from tareas where id = (r ->> 'tarea_id')::uuid and hecha) then raise exception 'FALLA: no cerró la tarea'; end if;
  if (select correo_enviado_en from agente_prospectos where id = v_id) is null then raise exception 'FALLA: enviado'; end if;
  raise notice 'OK: aprobar crea entidad, contacto, oportunidad, nota y tarea';
end $$;

-- 7. Descartar pide motivo; reintentar lo devuelve a la cola.
do $$ declare v_id uuid := (select id from agente_prospectos where codigo_habilitacion = '050019900002'); begin
  begin
    perform agente_descartar(v_id, '');
    raise exception 'FALLA: descartó sin motivo';
  exception when sqlstate '22023' then null;
  end;
  perform agente_descartar(v_id, 'Es un puesto de salud sin facturación propia');
  if (select estado from agente_prospectos where id = v_id) <> 'descartado' then raise exception 'FALLA: descartar'; end if;
  raise notice 'OK: descartar pide motivo';
end $$;
do $$ begin
  perform agente_candidatos_internos(10);
  raise exception 'FALLA: llamó una función interna';
exception when insufficient_privilege then raise notice 'OK: funciones internas cerradas';
end $$;
do $$ begin
  if (select (agente_vista_previa(10) ->> 'total')::int) <> 0 then raise exception 'FALLA: el descartado volvió a la lista'; end if;
  perform agente_reintentar((select id from agente_prospectos where codigo_habilitacion = '050019900002'));
  if (select (agente_vista_previa(10) ->> 'total')::int) <> 1 then raise exception 'FALLA: reintentar'; end if;
  raise notice 'OK: los descartados no vuelven, salvo que se pida reintentar';
end $$;

-- 8. Nadie escribe directo en las tablas del agente.
do $$ begin
  begin
    update agente_prospectos set estado = 'aprobado';
    raise exception 'FALLA: escribió directo';
  exception when insufficient_privilege then raise notice 'OK: sin escritura directa';
  end;
end $$;

-- 9. El servidor programado: sin clave no entra; con la clave del Vault sí. Solo el administrador genera la clave.
do $$ begin
  perform agente_generar_clave();
  raise exception 'FALLA: el gerente generó la clave';
exception when sqlstate '42501' then raise notice 'OK: solo el administrador genera la clave';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select set_config('prueba.clave', agente_generar_clave(), false);
reset role;
set role anon;
set request.jwt.claim.sub = '';
do $$ begin
  perform agente_servidor('clave-falsa-clave-falsa-clave-falsa', 'pendientes', '{}');
  raise exception 'FALLA: entró sin clave';
exception when sqlstate '42501' then raise notice 'OK: sin clave no entra';
end $$;
do $$ begin
  perform agente_iniciar_corrida('programada', current_setting('prueba.clave'));
  raise exception 'FALLA: anon llamó una función interna';
exception when insufficient_privilege then raise notice 'OK: anon solo usa la puerta del servidor';
end $$;
do $$ begin
  if jsonb_typeof(agente_servidor(current_setting('prueba.clave'), 'pendientes', '{}')) <> 'array' then raise exception 'FALLA: pendientes'; end if;
  raise notice 'OK: con la clave del Vault el servidor entra';
end $$;
reset role;

-- 10. Programación: toca el lunes a las 6 a. m. (Bogotá) hasta las 8:59, una vez al día; procesar_agente avisa al servidor.
update agente_config set dias = '{1}', hora = 6 where id = 1;
update configuracion set url_crm = 'https://crm.ejemplo.co' where id = 1;
do $$ begin
  if not agente_toca('2027-01-04 11:30+00') then raise exception 'FALLA: lunes 6:30 debía tocar'; end if;
  if agente_toca('2027-01-04 10:59+00') or agente_toca('2027-01-04 14:00+00') or agente_toca('2027-01-05 11:30+00') then
    raise exception 'FALLA: tocó fuera de horario'; end if;
  if agente_proxima_corrida('2027-01-04 12:00+00') <> '2027-01-11 11:00+00' then raise exception 'FALLA: próxima %', agente_proxima_corrida('2027-01-04 12:00+00'); end if;
  if procesar_agente('2027-01-04 11:30+00') <> 'iniciar' then raise exception 'FALLA: no avisó'; end if;
  if not exists (select 1 from net.enviados where url = 'https://crm.ejemplo.co/api/agente' and body ->> 'accion' = 'iniciar'
                 and headers ->> 'X-Agente-Clave' = current_setting('prueba.clave')) then raise exception 'FALLA: llamada HTTP'; end if;
  if procesar_agente('2027-01-05 11:30+00') <> 'nada' then raise exception 'FALLA: avisó el martes'; end if;
  raise notice 'OK: programación por día y hora';
end $$;
do $$ begin
  if not exists (select 1 from auditoria where tabla = 'agente_config') or not exists (select 1 from auditoria where tabla = 'agente_prospectos')
     or not exists (select 1 from bitacora_seguridad where accion = 'agente_clave') then raise exception 'FALLA: sin auditoría'; end if;
  raise notice 'OK: configuración, decisiones y clave auditadas';
end $$;
update configuracion set url_crm = '' where id = 1;
update agente_config set activo = false where id = 1;
delete from reps_prestadores where codigo_habilitacion like '0500199%';
do $$ begin raise notice 'AGENTE COMERCIAL OK'; end $$;
