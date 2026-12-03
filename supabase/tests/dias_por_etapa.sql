-- Pruebas de los días máximos por etapa. Correr con 20261211000000_dias_por_etapa.sql aplicada.
\set ON_ERROR_STOP on
reset role;
do $$ begin
  if (select limites_etapa ->> 'propuesta' from configuracion) <> '10' then raise exception 'FALLA: valor por defecto'; end if;
  raise notice 'OK: límites por defecto';
end $$;
set role authenticated;
-- El director cambia los límites.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
update configuracion set limites_etapa = '{"prospecto": 30, "contacto": 14, "demo": 7, "propuesta": 5, "negociacion": 15}';
-- Valores no válidos se rechazan.
do $$ begin update configuracion set limites_etapa = '{"propuesta": 0}'; raise exception 'FALLA: aceptó 0';
exception when check_violation then raise notice 'OK: rechaza 0 días'; end $$;
do $$ begin update configuracion set limites_etapa = '{"ganada": 5}'; raise exception 'FALLA: aceptó etapa final';
exception when check_violation then raise notice 'OK: rechaza etapas que no existen o finales'; end $$;
do $$ begin update configuracion set limites_etapa = '{"demo": "<script>"}'; raise exception 'FALLA: aceptó texto';
exception when check_violation then raise notice 'OK: rechaza texto'; end $$;
do $$ begin update configuracion set limites_etapa = '{"demo": 2.5}'; raise exception 'FALLA: aceptó decimales';
exception when check_violation then raise notice 'OK: rechaza decimales'; end $$;
-- El comercial no puede cambiarlos.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
update configuracion set limites_etapa = '{"propuesta": 99}';
reset role;
do $$ begin
  if (select limites_etapa ->> 'propuesta' from configuracion) <> '5' then raise exception 'FALLA: el comercial cambió los límites'; end if;
  raise notice 'OK: solo la dirección cambia los límites';
end $$;
do $$ begin raise notice 'DIAS POR ETAPA OK'; end $$;
