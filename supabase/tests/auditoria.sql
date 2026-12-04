-- Pruebas de auditoría. Correr con 20270205000000_auditoria.sql aplicada (al final).
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
set role authenticated;

-- 1. Cambiar una opción de configuración guarda el valor anterior y el nuevo, por clave interna.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
update configuracion set dias_seguimiento = dias_seguimiento + 1 where id = 1;
update configuracion set tarifas = jsonb_set(tarifas, '{vigencia_dias}', '45') where id = 1;
update configuracion set dias_seguimiento = dias_seguimiento where id = 1;

-- 2. Crear, cambiar y eliminar una oportunidad.
insert into oportunidades (entidad_id, titulo) select id, 'Audit 1' from entidades where nombre = 'Clínica Prueba';
update oportunidades set valor_mensual = 1234567 where titulo = 'Audit 1';
delete from oportunidades where titulo = 'Audit 1';

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ declare r record; begin
  select * into r from auditoria where tabla = 'configuracion' and cambios ? 'dias_seguimiento' order by id desc limit 1;
  if r.actor_id <> '00000000-0000-0000-0000-000000000003' or (r.cambios -> 'dias_seguimiento' ->> 1)::int <> (r.cambios -> 'dias_seguimiento' ->> 0)::int + 1 then
    raise exception 'FALLA: configuración %', r.cambios;
  end if;
  if not exists (select 1 from auditoria where tabla = 'configuracion' and cambios -> 'tarifas.vigencia_dias' ->> 1 = '45') then
    raise exception 'FALLA: detalle dentro de tarifas';
  end if;
  if (select count(*) from auditoria where tabla = 'configuracion' and creado_en > now() - interval '1 minute') <> 2 then
    raise exception 'FALLA: un guardado sin cambios no debe registrarse';
  end if;
  raise notice 'OK: opciones con valor anterior, nuevo y autor';
  if (select string_agg(operacion, ',' order by id) from auditoria where tabla = 'oportunidades' and etiqueta = 'Audit 1') <> 'crear,cambiar,eliminar' then
    raise exception 'FALLA: ciclo de la oportunidad';
  end if;
  if (select cambios -> 'valor_mensual' ->> 1 from auditoria where tabla = 'oportunidades' and etiqueta = 'Audit 1' and operacion = 'cambiar' limit 1) <> '1234567' then
    raise exception 'FALLA: valor nuevo';
  end if;
  raise notice 'OK: crear, cambiar y eliminar registros';
end $$;

-- 3. Campos secretos no quedan en claro.
do $$ begin
  if public.auditoria_diferencias('{"token":"a"}', '{"token":"b"}') -> 'token' ->> 1 <> '«oculto»' then raise exception 'FALLA: token visible'; end if;
  raise notice 'OK: los secretos se ocultan';
end $$;

-- 4. Solo el administrador la lee; nadie la escribe ni la borra.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  if exists (select 1 from auditoria) then raise exception 'FALLA: el gerente lee la auditoría'; end if;
  raise notice 'OK: solo el administrador lee la auditoría';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin delete from auditoria; raise exception 'FALLA: borró';
exception when insufficient_privilege then raise notice 'OK: la auditoría no se borra'; end $$;
do $$ begin update auditoria set etiqueta = 'x'; raise exception 'FALLA: editó';
exception when insufficient_privilege then raise notice 'OK: la auditoría no se edita'; end $$;

-- 5. La revisión de seguridad sigue en verde (la tabla nueva tiene RLS).
do $$ begin
  if exists (select 1 from jsonb_array_elements(revision_seguridad()) e where e ->> 'id' in ('rls', 'funciones') and e ->> 'estado' <> 'ok') then
    raise exception 'FALLA: revisión';
  end if;
  raise notice 'OK: revisión en verde';
end $$;
reset role;
set request.jwt.claim.sub = '';
\echo AUDITORIA OK
