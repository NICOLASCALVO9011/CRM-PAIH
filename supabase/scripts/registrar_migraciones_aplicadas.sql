-- UNA SOLA VEZ, antes de activar la publicación automática de la base (GitHub › Actions › «Base de datos»).
-- Pegar completo en Supabase › SQL Editor › Run.
--
-- Qué hace: anota en el registro estándar de migraciones (supabase_migrations.schema_migrations) las
-- actualizaciones que usted ya ejecutó a mano, para que la publicación automática no las repita.
-- Antes de anotar las tres más recientes revisa que de verdad estén en su base; si falta alguna,
-- la deja sin anotar y la publicación automática la ejecuta por usted.
-- No cambia ningún dato del CRM. Se puede ejecutar dos veces sin problema.

create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text not null primary key,
  statements text[],
  name text
);

do $$
declare
  v_ya text[] := array[
    '20261203000000:crm_inicial',
    '20261204000000:calidad_datos',
    '20261205000000:embudo_sin_retroceso',
    '20261206000000:nombre_completo',
    '20261206000100:versiones_aprobadas',
    '20261206000200:responsable_oportunidad',
    '20261207000000:seguridad',
    '20261208000000:avisos',
    '20261209000000:actividades',
    '20261210000000:avisos_diarios',
    '20261211000000:dias_por_etapa',
    '20261212000000:guia_etapas',
    '20261213000000:comite_compra',
    '20261214000000:avisos_diagnostico',
    '20261215000000:plan_visitas',
    '20261216000000:seguimiento_propuestas',
    '20261217000000:reactivar_perdidas',
    '20261218000000:aprobacion_automatica',
    '20261219000000:pronostico_metas',
    '20261220000000:salud_oportunidad',
    '20261221000000:probabilidad_real',
    '20261222000000:plantillas_correo',
    '20261223000000:informes_ventas',
    '20261224000000:postventa',
    '20261225000000:mi_dia',
    '20261226000000:entidades_momentos_compra',
    '20261227000000:formulario_contacto',
    '20261228000000:fusionar_entidades',
    '20270101000000:comisiones',
    '20270110000000:permisos_roles',
    '20270115000000:reps',
    '20270120000000:aceptacion_en_linea',
    '20270125000000:reparto_solicitudes',
    '20270201000000:seguridad_controles',
    '20270205000000:auditoria'
  ];
  x text;
  v_falta text := '';
begin
  -- Si la base no tiene la Auditoría (20270205), va más atrás de lo esperado: mejor no anotar nada.
  if to_regclass('public.auditoria') is null then
    raise exception 'Su base no tiene la actualización 20270205 (auditoría). No se anotó nada: avise para revisarlo.';
  end if;
  foreach x in array v_ya loop
    insert into supabase_migrations.schema_migrations (version, name)
    values (split_part(x, ':', 1), split_part(x, ':', 2)) on conflict (version) do nothing;
  end loop;

  -- 20270210 asistente con IA
  if to_regclass('public.asistente_uso') is not null then
    insert into supabase_migrations.schema_migrations (version, name) values ('20270210000000', 'asistente_ia') on conflict do nothing;
  else v_falta := v_falta || ' 20270210 (asistente IA)'; end if;
  -- 20270215 WhatsApp
  if to_regclass('public.whatsapp_mensajes') is not null then
    insert into supabase_migrations.schema_migrations (version, name) values ('20270215000000', 'whatsapp') on conflict do nothing;
  else v_falta := v_falta || ' 20270215 (WhatsApp)'; end if;
  -- 20270220 endurecer permisos: el visitante anónimo ya no ejecuta funciones internas.
  if not has_function_privilege('anon', 'public.es_miembro()', 'execute') then
    insert into supabase_migrations.schema_migrations (version, name) values ('20270220000000', 'endurecer_permisos') on conflict do nothing;
  else v_falta := v_falta || ' 20270220 (endurecer permisos)'; end if;

  raise notice 'Listo. Anotadas: %. %', (select count(*) from supabase_migrations.schema_migrations),
    case when v_falta = '' then 'Todas las anteriores estaban aplicadas.'
         else 'Faltaban y las aplicará la publicación automática:' || v_falta end;
end $$;

select version, name from supabase_migrations.schema_migrations order by version;
