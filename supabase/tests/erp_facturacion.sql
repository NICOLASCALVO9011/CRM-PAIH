-- Pruebas de la fase 1 del ERP: contratos y facturas (20270330000000_erp_facturacion.sql).
-- Usuarios de flujo.sql: ...002 vendedor, ...003 gerente comercial.
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
insert into entidades (nombre, nit, ciudad, departamento, municipio_codigo, estado)
values ('Clínica Factura Prueba', '900777111-0', 'Montería', 'Córdoba', '23001', 'negociacion');
update entidades set nit = '900777111-' || public.dv_nit('900777111') where nombre = 'Clínica Factura Prueba';
insert into oportunidades (entidad_id, titulo, etapa, valor_mensual, responsable_id)
select id, 'Factura prueba', 'negociacion', 800000, '00000000-0000-0000-0000-000000000002' from entidades where nombre = 'Clínica Factura Prueba';
insert into propuestas (oportunidad_id, numero, estado, estado_cliente, paquete, valor_implementacion, valor_mensual, con_iva, cotizacion)
select id, 'PAIH-FAC-0001', 'aprobada', 'aceptada', 'Gerencial', 3000000, 900000, true, '{}' from oportunidades where titulo = 'Factura prueba';
update oportunidades set etapa = 'ganada' where titulo = 'Factura prueba';
set role authenticated;

-- 1. La oportunidad ganada crea el contrato en borrador con los valores de la propuesta aceptada.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$
declare
  c contratos_lista;
begin
  select * into c from contratos_lista where cliente = 'Clínica Factura Prueba';
  if c.id is null then raise exception 'FALLA: no se creó el contrato'; end if;
  if c.estado <> 'borrador' or c.valor_mensual <> 900000 or c.valor_implementacion <> 3000000 or c.iva_porcentaje <> 19
     or c.concepto <> 'Suscripción tableros PAIH Gerencial' then
    raise exception 'FALLA: contrato con datos equivocados: %', row_to_json(c);
  end if;
  if (select count(*) from generar_facturas(current_date)) <> 1 or exists (select 1 from facturas where contrato_id = c.id) then
    raise exception 'FALLA: facturó un contrato en borrador';
  end if;
  begin
    update contratos set estado = 'activo' where id = c.id;
    raise exception 'FALLA: activó sin fecha de inicio';
  exception when check_violation then null;
  end;
  raise notice 'OK: oportunidad ganada crea el contrato en borrador; sin activar no factura';
end $$;

-- 2. Activo desde el mes pasado con implementación en 3 cuotas: genera mensualidad y cuota, sin repetir.
update contratos set estado = 'activo', fecha_inicio = (date_trunc('month', current_date) - interval '1 month')::date + 14,
  cuotas_implementacion = 3, meses = 12
where id = (select id from contratos_lista where cliente = 'Clínica Factura Prueba');
do $$
declare
  v_c uuid := (select id from contratos_lista where cliente = 'Clínica Factura Prueba');
  v_mes date := date_trunc('month', current_date)::date;
  f facturas;
begin
  if (select fecha_inicio from contratos where id = v_c) <> v_mes - interval '1 month' then
    raise exception 'FALLA: la fecha de inicio no quedó en el primer día del mes'; end if;
  if generar_facturas((v_mes - interval '1 month')::date) <> 2 then raise exception 'FALLA: mes pasado debía crear 2'; end if;
  if generar_facturas(v_mes) <> 2 then raise exception 'FALLA: este mes debía crear 2'; end if;
  if generar_facturas(v_mes) <> 0 then raise exception 'FALLA: repitió facturas'; end if;
  select * into f from facturas where contrato_id = v_c and concepto = 'mensualidad' and periodo = v_mes;
  if f.subtotal <> 900000 or f.iva <> 171000 or f.total <> 1071000 or f.estado <> 'borrador' or f.tipo <> 'factura' then
    raise exception 'FALLA: totales de la mensualidad: %', row_to_json(f);
  end if;
  if (select sum(subtotal) from facturas where contrato_id = v_c and concepto = 'implementacion') <> 2000000 then
    raise exception 'FALLA: cuotas de implementación'; end if;
  perform generar_facturas((v_mes + interval '1 month')::date);
  if (select sum(subtotal) from facturas where contrato_id = v_c and concepto = 'implementacion') <> 3000000
     or exists (select 1 from facturas where contrato_id = v_c and concepto = 'implementacion' and cuota = 4) then
    raise exception 'FALLA: la implementación no suma exacto en 3 cuotas'; end if;
  raise notice 'OK: mensualidad anticipada con IVA y cuotas de implementación, sin repetir';
end $$;

-- 3. Emitir: pide número y CUFE, respeta el rango de la resolución; emitida ya no se cambia; se anula con nota crédito.
update erp_emisor set nombre = 'Nicolas Prueba', tipo_documento = 'cc', numero_documento = '10203040', prefijo = 'pa',
  rango_desde = 1, rango_hasta = 100 where id = 1;
do $$
declare
  v_f uuid := (select f.id from facturas f join contratos c on c.id = f.contrato_id join terceros_lista t on t.id = c.tercero_id
               where t.nombre = 'Clínica Factura Prueba' and f.concepto = 'mensualidad' and f.periodo = date_trunc('month', current_date));
  v_cufe text := repeat('a1', 48);
begin
  if (select prefijo from erp_emisor) <> 'PA' or (select dv from erp_emisor) is null then raise exception 'FALLA: emisor no se preparó'; end if;
  begin
    update facturas set estado = 'emitida', numero = '5' where id = v_f;
    raise exception 'FALLA: emitió sin CUFE';
  exception when check_violation then null;
  end;
  begin
    update facturas set estado = 'emitida', numero = '500', cufe = v_cufe where id = v_f;
    raise exception 'FALLA: aceptó un número fuera del rango';
  exception when invalid_parameter_value then null;
  end;
  update facturas set estado = 'emitida', numero = '5', cufe = upper(v_cufe) where id = v_f;
  if (select numero_completo from facturas_lista where id = v_f) <> 'PA5' or (select cufe from facturas where id = v_f) <> v_cufe
     or (select emitida_por from facturas where id = v_f) <> '00000000-0000-0000-0000-000000000003' then
    raise exception 'FALLA: emisión mal registrada'; end if;
  begin
    update facturas set total = 1 where id = v_f;
    raise exception 'FALLA: cambió una factura emitida';
  exception when invalid_parameter_value then null;
  end;
  begin
    update factura_items set valor_unitario = 1 where factura_id = v_f;
    raise exception 'FALLA: cambió una línea emitida';
  exception when invalid_parameter_value then null;
  end;
  update facturas set pdf_ruta = v_f || '/PA5.pdf' where id = v_f;
  begin
    update facturas set estado = 'anulada', anulada_motivo = 'Valor equivocado' where id = v_f;
    raise exception 'FALLA: anuló sin nota crédito';
  exception when invalid_parameter_value then null;
  end;
  update facturas set estado = 'anulada', anulada_motivo = 'Valor equivocado', nota_credito = 'NC1' where id = v_f;
  -- Anulada, el mes se puede volver a generar.
  if generar_facturas(current_date) <> 1 then raise exception 'FALLA: no regeneró la mensualidad anulada'; end if;
  raise notice 'OK: emisión con número, CUFE y rango; emitida no cambia; anulación con nota crédito';
end $$;

-- 4. Cuenta de cobro: toma su consecutivo sola y no pide CUFE.
update erp_emisor set modo_emision = 'cuenta_cobro' where id = 1;
do $$
declare
  v_t uuid := (select id from terceros where entidad_id = (select id from entidades where nombre = 'Clínica Factura Prueba'));
  v_f uuid;
begin
  insert into facturas (tipo, tercero_id, concepto) values ('cuenta_cobro', v_t, 'otro') returning id into v_f;
  insert into factura_items (factura_id, descripcion, valor_unitario) values (v_f, 'Ajuste de tableros', 250000);
  update facturas set estado = 'emitida' where id = v_f;
  if (select numero from facturas where id = v_f) <> '1' or (select total from facturas where id = v_f) <> 250000 then
    raise exception 'FALLA: cuenta de cobro'; end if;
  raise notice 'OK: la cuenta de cobro toma su consecutivo y no pide CUFE';
end $$;
update erp_emisor set modo_emision = 'dian_gratuita' where id = 1;

-- 5. El vendedor no ve ni genera facturas.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if exists (select 1 from facturas) or exists (select 1 from contratos) or exists (select 1 from erp_emisor) then
    raise exception 'FALLA: el vendedor ve facturación'; end if;
  begin
    perform generar_facturas(current_date);
    raise exception 'FALLA: el vendedor generó facturas';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: el vendedor no ve facturación';
end $$;

-- 6. Programada: respeta el día de facturación y queda en auditoría.
reset role;
set request.jwt.claim.sub = '';
do $$ begin
  update erp_emisor set dia_facturacion = 28 where id = 1;
  if generar_facturas_programadas(date_trunc('month', now()) + interval '2 months' + interval '5 days 15 hours') <> 0 then
    raise exception 'FALLA: facturó antes del día de facturación'; end if;
  if generar_facturas_programadas(date_trunc('month', now()) + interval '2 months' + interval '27 days 15 hours') <> 1 then
    raise exception 'FALLA: no facturó en su día'; end if;
  if not exists (select 1 from auditoria where tabla = 'facturas' and operacion = 'cambiar' and cambios ? 'estado') then
    raise exception 'FALLA: emisión sin auditoría'; end if;
  raise notice 'OK: facturación programada desde el día del emisor; todo auditado';
end $$;
update erp_emisor set dia_facturacion = 1, nombre = '', numero_documento = '', prefijo = '', rango_desde = null, rango_hasta = null where id = 1;
do $$ begin raise notice 'ERP FACTURACION OK'; end $$;
