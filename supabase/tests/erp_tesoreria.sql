-- Pruebas de la fase 2 del ERP: tesorería y cartera (20270415000000_erp_tesoreria.sql).
-- Usuarios de flujo.sql: ...002 vendedor, ...003 gerente comercial. Usa el cliente de erp_facturacion.sql.
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
-- Cuentas con saldo inicial desde hace tres meses, para poder conciliar meses pasados.
update tesoreria_cuentas set saldo_inicial = 1000000, fecha_saldo_inicial = (date_trunc('month', current_date) - interval '3 months')::date
where nombre = 'Banco de Bogotá';
update tesoreria_cuentas set fecha_saldo_inicial = (date_trunc('month', current_date) - interval '3 months')::date
where nombre in ('Nequi', 'Caja general');
update erp_emisor set modo_emision = 'cuenta_cobro' where id = 1;
set role authenticated;

-- 1. Cuentas sembradas y vendedor sin acceso.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if exists (select 1 from tesoreria_cuentas) or exists (select 1 from cartera_facturas) then
    raise exception 'FALLA: el vendedor ve tesorería'; end if;
  begin
    insert into tesoreria_movimientos (cuenta_id, tipo, categoria, valor)
    values (gen_random_uuid(), 'egreso', 'proveedores', 1000);
    raise exception 'FALLA: el vendedor registró un movimiento';
  exception when insufficient_privilege or foreign_key_violation then null;
  end;
  raise notice 'OK: el vendedor no ve ni registra tesorería';
end $$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  if (select count(*) from tesoreria_cuentas) <> 3
     or (select cuenta_contable from tesoreria_cuentas where nombre = 'Nequi') <> '11100502' then
    raise exception 'FALLA: cuentas sembradas'; end if;
  raise notice 'OK: Banco de Bogotá, Nequi y caja con su cuenta contable';
end $$;

-- 2. Recaudo: abono parcial con retención, saldo y edad de la cartera; no se pasa del saldo; no se anula con pagos.
do $$
declare
  v_t uuid := (select id from terceros where entidad_id = (select id from entidades where nombre = 'Clínica Factura Prueba'));
  v_banco uuid := (select id from tesoreria_cuentas where nombre = 'Banco de Bogotá');
  v_f uuid;
  c cartera_facturas;
begin
  insert into facturas (tipo, tercero_id, concepto, fecha_emision, fecha_vencimiento)
  values ('cuenta_cobro', v_t, 'otro', current_date - 40, current_date - 35) returning id into v_f;
  insert into factura_items (factura_id, descripcion, valor_unitario) values (v_f, 'Tableros', 1000000);
  -- En borrador no recibe pagos.
  begin
    insert into tesoreria_movimientos (cuenta_id, tipo, categoria, valor, factura_id) values (v_banco, 'ingreso', 'recaudo', 100, v_f);
    raise exception 'FALLA: abonó a un borrador';
  exception when invalid_parameter_value then null;
  end;
  update facturas set estado = 'emitida' where id = v_f;
  select * into c from cartera_facturas where id = v_f;
  if c.saldo <> 1000000 or c.edad <> '31_60' or c.dias_vencida <> 35 then raise exception 'FALLA: cartera inicial %', row_to_json(c); end if;

  insert into tesoreria_movimientos (cuenta_id, fecha, tipo, categoria, valor, retencion, factura_id, referencia)
  values (v_banco, current_date - 1, 'ingreso', 'recaudo', 600000, 40000, v_f, 'TRF-1');
  select * into c from cartera_facturas where id = v_f;
  if c.pagado <> 600000 or c.retenido <> 40000 or c.saldo <> 360000 then raise exception 'FALLA: abono parcial %', row_to_json(c); end if;
  if (select tercero_id from tesoreria_movimientos where factura_id = v_f) <> v_t then raise exception 'FALLA: tercero del recaudo'; end if;

  begin
    insert into tesoreria_movimientos (cuenta_id, tipo, categoria, valor, factura_id) values (v_banco, 'ingreso', 'recaudo', 360001, v_f);
    raise exception 'FALLA: abonó más que el saldo';
  exception when invalid_parameter_value then null;
  end;
  begin
    update facturas set estado = 'anulada', anulada_motivo = 'prueba' where id = v_f;
    raise exception 'FALLA: anuló una factura con pagos';
  exception when invalid_parameter_value then null;
  end;
  insert into tesoreria_movimientos (cuenta_id, tipo, categoria, valor, factura_id) values (v_banco, 'ingreso', 'recaudo', 360000, v_f);
  if (select edad from cartera_facturas where id = v_f) <> 'pagada' then raise exception 'FALLA: no quedó pagada'; end if;
  -- Una retención sin factura o un egreso con factura no se aceptan.
  begin
    insert into tesoreria_movimientos (cuenta_id, tipo, categoria, valor, retencion) values (v_banco, 'ingreso', 'otro_ingreso', 10, 5);
    raise exception 'FALLA: retención sin factura';
  exception when check_violation then null;
  end;
  begin
    insert into tesoreria_movimientos (cuenta_id, tipo, categoria, valor) values (v_banco, 'egreso', 'recaudo', 10);
    raise exception 'FALLA: categoría de ingreso en un egreso';
  exception when check_violation then null;
  end;
  raise notice 'OK: recaudo con retención, saldo y edad de cartera; sin pasarse ni anular con pagos';
end $$;

-- 3. Saldos y traslados: el traslado mueve entre cuentas y borrar un lado borra el otro.
do $$
declare
  v_banco uuid := (select id from tesoreria_cuentas where nombre = 'Banco de Bogotá');
  v_nequi uuid := (select id from tesoreria_cuentas where nombre = 'Nequi');
  v_tr uuid;
begin
  insert into tesoreria_movimientos (cuenta_id, fecha, tipo, categoria, valor, descripcion)
  values (v_nequi, current_date - 1, 'ingreso', 'aporte', 500000, 'Aporte inicial');
  v_tr := registrar_traslado(v_nequi, v_banco, current_date - 1, 200000, 'Pasar a banco');
  if (select saldo from tesoreria_saldos where id = v_nequi) <> 300000
     or (select saldo from tesoreria_saldos where id = v_banco) <> 1000000 + 960000 + 200000 then
    raise exception 'FALLA: saldos % %', (select saldo from tesoreria_saldos where id = v_nequi), (select saldo from tesoreria_saldos where id = v_banco);
  end if;
  begin
    update tesoreria_movimientos set valor = 1 where traslado_id = v_tr and tipo = 'egreso';
    raise exception 'FALLA: editó un traslado';
  exception when invalid_parameter_value then null;
  end;
  delete from tesoreria_movimientos where traslado_id = v_tr and tipo = 'egreso';
  if exists (select 1 from tesoreria_movimientos where traslado_id = v_tr) then raise exception 'FALLA: quedó medio traslado'; end if;
  if (select saldo from tesoreria_saldos where id = v_nequi) <> 500000 then raise exception 'FALLA: saldo tras borrar traslado'; end if;
  raise notice 'OK: saldos por cuenta; traslado enlazado que se borra completo';
end $$;

-- 4. Conciliación: solo cierra si cuadra, en orden, y un mes cerrado no se toca.
do $$
declare
  v_caja uuid := (select id from tesoreria_cuentas where nombre = 'Caja general');
  v_m2 date := (date_trunc('month', current_date) - interval '2 months')::date;
  v_m1 date := (date_trunc('month', current_date) - interval '1 month')::date;
  v_a uuid;
  r tesoreria_conciliaciones;
begin
  insert into tesoreria_movimientos (cuenta_id, fecha, tipo, categoria, valor) values (v_caja, v_m2 + 3, 'ingreso', 'aporte', 100000) returning id into v_a;
  insert into tesoreria_movimientos (cuenta_id, fecha, tipo, categoria, valor) values (v_caja, v_m2 + 5, 'egreso', 'proveedores', 30000);
  insert into tesoreria_movimientos (cuenta_id, fecha, tipo, categoria, valor) values (v_caja, v_m1 + 2, 'egreso', 'licencias', 20000);
  -- El mes 3 (sin movimientos) va antes: se cierra en cero.
  perform cerrar_conciliacion(v_caja, (date_trunc('month', current_date) - interval '3 months')::date, 0);
  update tesoreria_movimientos set conciliado = true where id = v_a;
  begin
    perform cerrar_conciliacion(v_caja, v_m2, 70000);
    raise exception 'FALLA: cerró sin cuadrar';
  exception when invalid_parameter_value then null;
  end;
  r := cerrar_conciliacion(v_caja, v_m2, 100000);   -- el egreso de 30.000 no ha salido en el extracto
  if r.saldo_libros <> 70000 or r.pendientes <> -30000 or not r.cerrada then raise exception 'FALLA: conciliación %', row_to_json(r); end if;
  begin
    update tesoreria_movimientos set valor = 1 where id = v_a;
    raise exception 'FALLA: cambió un mes cerrado';
  exception when invalid_parameter_value then null;
  end;
  begin
    insert into tesoreria_movimientos (cuenta_id, fecha, tipo, categoria, valor) values (v_caja, v_m2 + 9, 'egreso', 'otro_egreso', 5);
    raise exception 'FALLA: registró en un mes cerrado';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform cerrar_conciliacion(v_caja, current_date, 0);
    raise exception 'FALLA: cerró el mes en curso';
  exception when invalid_parameter_value then null;
  end;
  begin
    insert into tesoreria_conciliaciones (cuenta_id, periodo, cerrada) values (v_caja, v_m1, true);
    raise exception 'FALLA: escribió la conciliación directo';
  exception when insufficient_privilege then null;
  end;
  -- Mes siguiente: el pendiente de 30.000 ya salió en el extracto.
  -- Marcarlo en el mes 1 se puede aunque su mes (2) esté cerrado; marcarlo en el mes 2 cerrado no.
  begin
    update tesoreria_movimientos set conciliado = true, conciliado_en = v_m2 where cuenta_id = v_caja and categoria = 'proveedores';
    raise exception 'FALLA: concilió en un mes cerrado';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform cerrar_conciliacion(v_caja, v_m1, 50000);
    raise exception 'FALLA: cerró con el pendiente sin marcar';
  exception when invalid_parameter_value then null;
  end;
  update tesoreria_movimientos set conciliado = true where cuenta_id = v_caja and categoria in ('proveedores', 'licencias');
  if (select conciliado_en from tesoreria_movimientos where cuenta_id = v_caja and categoria = 'proveedores') <> v_m1 then
    raise exception 'FALLA: mes de conciliación del pendiente'; end if;
  r := cerrar_conciliacion(v_caja, v_m1, 50000);
  if r.pendientes <> 0 then raise exception 'FALLA: pendientes del mes 1'; end if;
  begin
    update tesoreria_movimientos set conciliado = false where cuenta_id = v_caja and categoria = 'proveedores';
    raise exception 'FALLA: desmarcó en un mes cerrado';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform reabrir_conciliacion(v_caja, v_m2);
    raise exception 'FALLA: reabrió un mes con otro posterior cerrado';
  exception when invalid_parameter_value then null;
  end;
  perform reabrir_conciliacion(v_caja, v_m1);
  if (select cerrada from tesoreria_conciliaciones where cuenta_id = v_caja and periodo = v_m1) then raise exception 'FALLA: no reabrió'; end if;
  raise notice 'OK: conciliación cuadrada y en orden; mes cerrado no cambia; reabrir el último';
end $$;

reset role;
set request.jwt.claim.sub = '';
update erp_emisor set modo_emision = 'dian_gratuita' where id = 1;
do $$ begin raise notice 'ERP TESORERIA OK'; end $$;
