-- Pruebas de plantillas de correo. Correr con 20261222000000_plantillas_correo.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

-- 1. Vienen las plantillas iniciales y el comercial las lee.
do $$ begin
  if (select count(*) from plantillas_correo where activa) < 6 then raise exception 'FALLA: plantillas iniciales'; end if;
  if exists (select 1 from plantillas_correo where cuerpo ilike '%dinámica%') then raise exception 'FALLA: nombra al ERP'; end if;
  raise notice 'OK: plantillas iniciales';
end $$;

-- 2. El comercial no las cambia ni crea.
do $$ begin insert into plantillas_correo (nombre, asunto, cuerpo) values ('X', 'X', 'X'); raise exception 'FALLA';
exception when insufficient_privilege then raise notice 'OK: el comercial no crea plantillas'; end $$;
update plantillas_correo set asunto = 'Cambiado' where nombre = 'Envío de propuesta';
do $$ begin
  if exists (select 1 from plantillas_correo where asunto = 'Cambiado') then raise exception 'FALLA: el comercial editó'; end if;
  raise notice 'OK: el comercial no edita';
end $$;

-- 3. El director crea y edita; textos vacíos se rechazan.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
insert into plantillas_correo (nombre, etapa, asunto, cuerpo) values ('  Bienvenida  ', 'ganada', 'Bienvenidos a PAIH', 'Hola {{gerente}}');
update plantillas_correo set activa = false where nombre = 'Bienvenida';
do $$ begin
  if not exists (select 1 from plantillas_correo where nombre = 'Bienvenida' and not activa and actualizado_por = '00000000-0000-0000-0000-000000000003') then
    raise exception 'FALLA: director';
  end if;
  raise notice 'OK: el director crea y edita';
end $$;
do $$ begin insert into plantillas_correo (nombre, asunto, cuerpo) values ('Vacía', '  ', 'x'); raise exception 'FALLA';
exception when check_violation then raise notice 'OK: asunto vacío rechazado'; end $$;

reset role;
set role anon;
do $$ begin perform 1 from plantillas_correo; raise exception 'FALLA: anónimo';
exception when insufficient_privilege then raise notice 'OK: anónimo sin plantillas'; end $$;
reset role;
\echo PLANTILLAS OK
