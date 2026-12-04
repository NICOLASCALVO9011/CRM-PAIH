-- Pruebas de permisos por rol. Correr con 20270110000000_permisos_roles.sql aplicada (después de comisiones.sql).
-- Usuarios de flujo.sql: ...001 administrador, ...002 vendedor (comercial), ...003 gerente comercial (director).
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';

-- Escenario: una oportunidad del gerente y otra del vendedor en la misma entidad.
insert into oportunidades (entidad_id, titulo, responsable_id)
select id, 'Perm del gerente', '00000000-0000-0000-0000-000000000003' from entidades where nombre = 'Clínica Prueba';
insert into oportunidades (entidad_id, titulo, responsable_id)
select id, 'Perm del vendedor', '00000000-0000-0000-0000-000000000002' from entidades where nombre = 'Clínica Prueba';
insert into eventos (oportunidad_id, tipo, detalle) select id, 'nota', 'nota privada del gerente' from oportunidades where titulo = 'Perm del gerente';
insert into tareas (oportunidad_id, titulo, responsable_id, creado_por)
select id, 'Tarea del gerente', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000003' from oportunidades where titulo = 'Perm del gerente';

-- 1. Permisos por defecto.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if mis_permisos() <> array['embudo', 'entidades', 'pronostico', 'propuestas', 'tareas', 'visitas'] then
    raise exception 'FALLA: permisos del vendedor %', mis_permisos();
  end if;
  if puede_aprobar() then raise exception 'FALLA: vendedor con gerencia'; end if;
  raise notice 'OK: permisos por defecto del vendedor';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  if cardinality(mis_permisos()) <> cardinality(permisos_validos()) or not puede_aprobar() then
    raise exception 'FALLA: permisos del gerente %', mis_permisos();
  end if;
  raise notice 'OK: el gerente tiene todo por defecto';
end $$;

-- 2. El vendedor solo ve lo suyo.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if exists (select 1 from oportunidades where titulo = 'Perm del gerente') then raise exception 'FALLA: ve oportunidad ajena'; end if;
  if not exists (select 1 from oportunidades where titulo = 'Perm del vendedor') then raise exception 'FALLA: no ve la suya'; end if;
  if exists (select 1 from eventos where detalle = 'nota privada del gerente') then raise exception 'FALLA: ve historial ajeno'; end if;
  if exists (select 1 from tareas where titulo = 'Tarea del gerente') then raise exception 'FALLA: ve tarea ajena'; end if;
  if exists (select 1 from propuestas p join oportunidades o on o.id = p.oportunidad_id where o.responsable_id <> auth.uid()) then
    raise exception 'FALLA: ve propuesta ajena';
  end if;
  if not exists (select 1 from entidades where nombre = 'Clínica Prueba') then raise exception 'FALLA: entidades deben verse'; end if;
  update oportunidades set titulo = 'hackeada' where titulo = 'Perm del gerente';
  raise notice 'OK: el vendedor solo ve sus oportunidades, propuestas, tareas e historial';
end $$;
reset role;
do $$ begin
  if not exists (select 1 from oportunidades where titulo = 'Perm del gerente') then raise exception 'FALLA: editó oportunidad ajena'; end if;
  raise notice 'OK: no edita oportunidades ajenas';
end $$;
set role authenticated;

-- 3. Comisiones e informes: bloqueados para el vendedor, también llamando directo a la base de datos.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin perform * from calcular_comisiones(current_date); raise exception 'FALLA: vendedor calculó comisiones';
exception when insufficient_privilege then raise notice 'OK: el vendedor no ve comisiones'; end $$;
do $$ begin
  if exists (select 1 from comisiones) or exists (select 1 from liquidaciones) then raise exception 'FALLA: vendedor lee tablas de comisiones'; end if;
  raise notice 'OK: tablas de comisiones vacías para el vendedor';
end $$;
do $$ begin perform informe_ventas(current_date - 30, current_date); raise exception 'FALLA: vendedor vio informes';
exception when insufficient_privilege then raise notice 'OK: el vendedor no ve informes'; end $$;
do $$ begin
  if puede_ver_comisiones() then raise exception 'FALLA: puede_ver_comisiones para el vendedor'; end if;
  update oportunidades set pago_recibido = current_date where titulo = 'Perm del vendedor';
  raise exception 'FALLA: vendedor marcó pago';
exception when insufficient_privilege then raise notice 'OK: el vendedor no marca pagos'; end $$;

-- 4. Eliminar: no para el vendedor.
do $$ begin
  delete from oportunidades where titulo = 'Perm del vendedor';
  if found then raise exception 'FALLA: vendedor eliminó'; end if;
  raise notice 'OK: el vendedor no elimina';
end $$;

-- 5. Solo el administrador cambia permisos.
do $$ begin
  update permisos_rol set permitido = true where rol = 'comercial' and permiso = 'comisiones';
  if found then raise exception 'FALLA: vendedor se dio permisos'; end if;
  raise notice 'OK: el vendedor no cambia permisos';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  update permisos_rol set permitido = true where rol = 'comercial' and permiso = 'comisiones';
  if found then raise exception 'FALLA: gerente cambió permisos'; end if;
  raise notice 'OK: el gerente no cambia permisos';
end $$;
do $$ begin
  if not exists (select 1 from oportunidades where titulo = 'Perm del vendedor') then raise exception 'FALLA: gerente no ve todo'; end if;
  perform * from calcular_comisiones(current_date);
  perform informe_ventas(current_date - 30, current_date);
  raise notice 'OK: el gerente ve todo, comisiones e informes';
end $$;

-- 6. El administrador activa «ver todo» e «informes» al vendedor y luego lo devuelve.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update permisos_rol set permitido = true where rol = 'comercial' and permiso in ('ver_todo', 'informes');
do $$ begin
  if (select actualizado_por from permisos_rol where rol = 'comercial' and permiso = 'ver_todo') <> auth.uid() then raise exception 'FALLA: sello'; end if;
end $$;
do $$ begin
  insert into permisos_rol (rol, permiso, permitido) values ('admin', 'ver_todo', false);
  raise exception 'FALLA: se pudo crear permiso para admin';
exception when insufficient_privilege or check_violation then raise notice 'OK: el administrador siempre tiene todo'; end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if not exists (select 1 from oportunidades where titulo = 'Perm del gerente') then raise exception 'FALLA: ver_todo no aplica'; end if;
  perform informe_ventas(current_date - 30, current_date);
  raise notice 'OK: el administrador amplía los permisos del vendedor';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update permisos_rol set permitido = false where rol = 'comercial' and permiso in ('ver_todo', 'informes');

-- 7. Sin la casilla «gerencia», el gerente ya no aprueba (puede_aprobar sigue a la matriz).
update permisos_rol set permitido = false where rol = 'director' and permiso = 'gerencia';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  if puede_aprobar() then raise exception 'FALLA: gerencia no aplica'; end if;
  raise notice 'OK: la casilla gerencia controla la aprobación';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update permisos_rol set permitido = true where rol = 'director' and permiso = 'gerencia';

reset role;
set request.jwt.claim.sub = '';
delete from tareas where titulo = 'Tarea del gerente';
delete from oportunidades where titulo in ('Perm del gerente', 'Perm del vendedor');
\echo PERMISOS OK
