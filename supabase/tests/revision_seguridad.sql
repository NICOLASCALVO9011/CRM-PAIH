-- Pruebas de la revisión de seguridad (20270301000000_revision_seguridad.sql).
-- Usuarios de flujo.sql: ...001 administrador, ...002 vendedor, ...003 gerente comercial, ...004 otro vendedor.
\set ON_ERROR_STOP on
reset role;
set request.jwt.claim.sub = '';
create temp table t_rs (propia uuid, ajena uuid, prop_ajena uuid);
insert into t_rs
select (select id from oportunidades where responsable_id = '00000000-0000-0000-0000-000000000002' order by creado_en limit 1),
       (select id from oportunidades where responsable_id is distinct from '00000000-0000-0000-0000-000000000002' order by creado_en limit 1),
       (select p.id from propuestas p join oportunidades o on o.id = p.oportunidad_id
         where o.responsable_id is distinct from '00000000-0000-0000-0000-000000000002' order by p.creado_en limit 1);
grant select on t_rs to authenticated;
do $$ begin
  if (select propia from t_rs) is null or (select ajena from t_rs) is null then raise exception 'FALLA: faltan datos de flujo.sql'; end if;
end $$;
set role authenticated;

-- 1. El vendedor no crea tareas en una oportunidad ni en una propuesta que no tiene a cargo.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  insert into tareas (oportunidad_id, titulo, vence, responsable_id)
  values ((select ajena from t_rs), 'Intruso', current_date, auth.uid());
  raise exception 'FALLA: creó una tarea en una oportunidad ajena';
exception when insufficient_privilege then raise notice 'OK: no crea tareas en oportunidades ajenas';
end $$;
do $$ begin
  if (select prop_ajena from t_rs) is null then raise notice 'OK: (sin propuesta ajena para probar)'; return; end if;
  insert into tareas (propuesta_id, titulo, vence, responsable_id)
  values ((select prop_ajena from t_rs), 'Intruso', current_date, auth.uid());
  raise exception 'FALLA: creó una tarea en una propuesta ajena';
exception when insufficient_privilege then raise notice 'OK: no crea tareas en propuestas ajenas';
end $$;

-- 2. Tampoco mueve una tarea suya a una oportunidad ajena.
insert into tareas (oportunidad_id, titulo, vence, responsable_id)
values ((select propia from t_rs), 'Llamar al gerente', current_date, auth.uid());
do $$ begin
  update tareas set oportunidad_id = (select ajena from t_rs) where titulo = 'Llamar al gerente' and responsable_id = auth.uid();
  raise exception 'FALLA: movió la tarea a una oportunidad ajena';
exception when insufficient_privilege then raise notice 'OK: no mueve tareas a oportunidades ajenas';
end $$;

-- 3. Sigue funcionando lo normal: tareas en lo suyo, tareas sueltas y marcar como hecha.
update tareas set hecha = true where titulo = 'Llamar al gerente' and responsable_id = auth.uid();
insert into tareas (titulo, vence, responsable_id) values ('Tarea suelta', current_date, auth.uid());
do $$ begin
  if not exists (select 1 from tareas where titulo = 'Llamar al gerente' and hecha) then raise exception 'FALLA: no marcó la tarea'; end if;
  raise notice 'OK: el vendedor sigue creando y cerrando sus tareas';
end $$;

-- 4. El gerente comercial (ve todo) sí crea tareas en cualquier oportunidad.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
insert into tareas (oportunidad_id, titulo, vence, responsable_id)
values ((select propia from t_rs), 'Acompañar visita', current_date, '00000000-0000-0000-0000-000000000002');
do $$ begin raise notice 'OK: el gerente crea tareas en oportunidades del equipo'; end $$;

reset role;
set request.jwt.claim.sub = '';
delete from tareas where titulo in ('Llamar al gerente', 'Tarea suelta', 'Acompañar visita');
do $$ begin raise notice 'REVISION SEGURIDAD OK'; end $$;
