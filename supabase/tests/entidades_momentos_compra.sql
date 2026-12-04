-- Pruebas de los campos de entidad y los momentos de compra. Correr con 20261226000000_entidades_momentos_compra.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

-- 1. Los campos nuevos se guardan y se validan.
insert into entidades (nombre, ciudad, departamento, sistema_informacion, sistema_version, informes_actuales, mes_presupuesto)
values ('Clínica Momentos', 'Popayán', 'Cauca', 'ERP propio', '2024.1', 'excel', 10);
do $$ begin
  update entidades set informes_actuales = 'tableros_magicos' where nombre = 'Clínica Momentos';
  raise exception 'FALLA: aceptó un valor raro';
exception when check_violation then raise notice 'OK: valida con qué hacen los informes';
end $$;
do $$ begin
  update entidades set mes_presupuesto = 13 where nombre = 'Clínica Momentos';
  raise exception 'FALLA: aceptó el mes 13';
exception when check_violation then raise notice 'OK: valida el mes del presupuesto';
end $$;

-- 2. El último contacto se actualiza solo al registrar una actividad.
insert into oportunidades (entidad_id, titulo) select id, 'Momentos 1' from entidades where nombre = 'Clínica Momentos';
do $$ begin
  if (select ultimo_contacto from entidades where nombre = 'Clínica Momentos') is not null then raise exception 'FALLA: sin actividad'; end if;
end $$;
select registrar_actividad((select id from oportunidades where titulo = 'Momentos 1'), 'llamada', 'interesado', 'Habló con el gerente', null, null,
  jsonb_build_object('titulo', 'Enviar la demo', 'tipo', 'correo', 'vence', current_date + 2)) is not null;
do $$ begin
  if (select ultimo_contacto from entidades where nombre = 'Clínica Momentos') is null then raise exception 'FALLA: no marcó el último contacto'; end if;
  raise notice 'OK: último contacto automático';
end $$;
-- Una nota no cuenta como contacto.
reset role;
update entidades set ultimo_contacto = now() - interval '5 days' where nombre = 'Clínica Momentos';
insert into eventos (oportunidad_id, tipo, detalle) select id, 'nota', 'Nota interna' from oportunidades where titulo = 'Momentos 1';
do $$ begin
  if (select ultimo_contacto from entidades where nombre = 'Clínica Momentos') > now() - interval '4 days' then raise exception 'FALLA: la nota contó'; end if;
  raise notice 'OK: las notas no cuentan';
end $$;

-- 3. Próximo presupuesto: este año si el mes no ha llegado, si no el siguiente.
do $$ begin
  if proximo_presupuesto(10::smallint, '2026-03-15') <> '2026-10-01' then raise exception 'FALLA: mismo año'; end if;
  if proximo_presupuesto(2::smallint, '2026-03-15') <> '2027-02-01' then raise exception 'FALLA: año siguiente'; end if;
  if proximo_presupuesto(3::smallint, '2026-03-15') <> '2026-03-01' then raise exception 'FALLA: mes en curso'; end if;
  raise notice 'OK: fecha del próximo presupuesto';
end $$;

-- 4. La revisión crea la tarea del presupuesto (60 días antes) y la del contrato (90 días antes), una sola vez.
update entidades
   set mes_presupuesto = extract(month from (now() at time zone 'America/Bogota')::date + 40)::smallint,
       informes_vencen = (now() at time zone 'America/Bogota')::date + 80,
       responsable_id = '00000000-0000-0000-0000-000000000002'
 where nombre = 'Clínica Momentos';
-- Otra entidad con fechas lejanas no genera nada.
insert into entidades (nombre, ciudad, departamento, mes_presupuesto, informes_vencen)
values ('Clínica Lejana', 'Tunja', 'Boyacá',
        extract(month from (now() at time zone 'America/Bogota')::date + 150)::smallint,
        (now() at time zone 'America/Bogota')::date + 200);
do $$ declare n int; begin
  n := revisar_momentos_compra();
  if (select count(*) from tareas t join entidades e on e.id = t.entidad_id where e.nombre = 'Clínica Momentos' and t.titulo like 'Presupuesto %') <> 1 then
    raise exception 'FALLA: tarea de presupuesto';
  end if;
  if (select count(*) from tareas t join entidades e on e.id = t.entidad_id where e.nombre = 'Clínica Momentos' and t.titulo like 'Su contrato actual de informes vence%') <> 1 then
    raise exception 'FALLA: tarea de contrato';
  end if;
  if exists (select 1 from tareas t join entidades e on e.id = t.entidad_id where e.nombre = 'Clínica Lejana') then
    raise exception 'FALLA: la lejana no debía tener tareas';
  end if;
  if (select oportunidad_id from tareas where titulo like 'Presupuesto %' and entidad_id = (select id from entidades where nombre = 'Clínica Momentos'))
     <> (select id from oportunidades where titulo = 'Momentos 1') then
    raise exception 'FALLA: no quedó en la oportunidad abierta';
  end if;
  if revisar_momentos_compra() <> 0 then raise exception 'FALLA: repitió tareas'; end if;
  raise notice 'OK: momentos de compra, una sola vez';
end $$;
-- Si cambia la fecha del contrato, se crea una tarea nueva.
update entidades set informes_vencen = informes_vencen + 10 where nombre = 'Clínica Momentos';
do $$ begin
  if revisar_momentos_compra() <> 1 then raise exception 'FALLA: no avisó con la nueva fecha'; end if;
  raise notice 'OK: nueva fecha, nueva tarea';
end $$;

-- 5. La revisión diaria las incluye; un comercial no puede correrla a mano.
do $$ begin perform revision_diaria(); raise notice 'OK: revisión diaria corre'; end $$;
set role authenticated;
do $$ begin
  perform revisar_momentos_compra();
  raise exception 'FALLA: el comercial la corrió';
exception when insufficient_privilege then raise notice 'OK: solo el servidor la corre';
end $$;
reset role;
select 'MOMENTOS OK';
