-- Pruebas del plan de visitas. Correr con 20261215000000_plan_visitas.sql aplicada.
\set ON_ERROR_STOP on
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

insert into entidades (nombre, ciudad, departamento, municipio_codigo) values
  ('Hospital Gira Uno', 'Palmira', 'Valle del Cauca', '76520'),
  ('Clínica Gira Dos', 'Palmira', 'Valle del Cauca', '76520');
insert into contactos (entidad_id, nombre, cargo, es_gerente, rol_compra) select id, 'Dr. Gira', 'Gerente', true, 'gerente' from entidades where nombre = 'Hospital Gira Uno';
insert into oportunidades (entidad_id, titulo) select id, 'Gira tableros' from entidades where nombre = 'Hospital Gira Uno';

-- 1. La vista trae las entidades del municipio con su oportunidad y gerente.
do $$ begin
  if (select count(*) from visitas_candidatas where municipio_codigo = '76520') <> 2 then raise exception 'FALLA: vista'; end if;
  if (select gerente from visitas_candidatas where nombre = 'Hospital Gira Uno') <> 'Dr. Gira' then raise exception 'FALLA: gerente'; end if;
  if (select oportunidad from visitas_candidatas where nombre = 'Hospital Gira Uno') <> 'Gira tableros' then raise exception 'FALLA: oportunidad'; end if;
  if (select oportunidad_id from visitas_candidatas where nombre = 'Clínica Gira Dos') is not null then raise exception 'FALLA: oportunidad fantasma'; end if;
  raise notice 'OK: candidatas por municipio';
end $$;

-- 2. Planear la gira crea una visita por entidad, ligada a la oportunidad abierta.
select planear_visitas(array(select id from entidades where municipio_codigo = '76520'), current_date + 7) as creadas \gset
do $$ begin
  if (select count(*) from tareas t join entidades e on e.id = t.entidad_id where e.municipio_codigo = '76520' and t.tipo = 'visita') <> 2 then
    raise exception 'FALLA: no creó las visitas';
  end if;
  if not exists (select 1 from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Gira tableros' and t.tipo = 'visita' and t.titulo like 'Visitar a Dr. Gira en%') then
    raise exception 'FALLA: la visita no quedó en la oportunidad';
  end if;
  if (select proxima_visita from visitas_candidatas where nombre = 'Clínica Gira Dos') <> current_date + 7 then raise exception 'FALLA: próxima visita'; end if;
  raise notice 'OK: gira agendada';
end $$;

-- 3. Repetir no duplica.
do $$ begin
  if planear_visitas(array(select id from entidades where municipio_codigo = '76520'), current_date + 7) <> 0 then raise exception 'FALLA: duplicó'; end if;
  raise notice 'OK: no duplica visitas del mismo día';
end $$;

-- 4. Validaciones.
do $$ begin perform planear_visitas(array(select id from entidades limit 1), current_date - 3); raise exception 'FALLA';
exception when raise_exception then if sqlerrm not like 'La fecha%' then raise; end if; raise notice 'OK: fecha pasada'; end $$;
do $$ begin perform planear_visitas('{}'::uuid[], current_date); raise exception 'FALLA';
exception when raise_exception then if sqlerrm not like 'Elija%' then raise; end if; raise notice 'OK: sin entidades'; end $$;

-- 5. La visita registrada cuenta como última visita.
select registrar_actividad((select id from oportunidades where titulo = 'Gira tableros'), 'visita', 'interesado', 'Visita a la gerente',
  null, (select t.id from tareas t join oportunidades o on o.id = t.oportunidad_id where o.titulo = 'Gira tableros' and t.tipo = 'visita'),
  ('{"titulo": "Agendar demo", "tipo": "demo", "vence": "' || (current_date + 10)::text || '"}')::jsonb) is not null;
do $$ begin
  if (select ultima_visita from visitas_candidatas where nombre = 'Hospital Gira Uno') is null then raise exception 'FALLA: última visita'; end if;
  raise notice 'OK: la visita registrada actualiza la última visita';
end $$;

-- 6. Anónimo no ve ni agenda.
reset role;
set role anon;
do $$ begin perform 1 from visitas_candidatas; raise exception 'FALLA';
exception when insufficient_privilege then raise notice 'OK: anónimo no ve la vista'; end $$;
do $$ begin perform planear_visitas(array[gen_random_uuid()], current_date); raise exception 'FALLA';
exception when insufficient_privilege then raise notice 'OK: anónimo no agenda'; end $$;
reset role;
do $$ begin raise notice 'VISITAS OK'; end $$;
