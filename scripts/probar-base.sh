#!/usr/bin/env bash
# Prueba la base de datos completa en un Postgres local (o en el de GitHub Actions): crea una base vacía,
# aplica todas las migraciones en orden con las imitaciones de Supabase y corre todas las pruebas.
# Uso:  bash scripts/probar-base.sh            (base «crmtest» en el Postgres local)
#       PGHOST=... PGUSER=... PGPASSWORD=... bash scripts/probar-base.sh
# Nunca la corra contra la base real: borra y crea la base de prueba.
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="${BASE_PRUEBAS:-crmtest}"
case "$BASE" in postgres|template0|template1) echo "Nombre de base no permitido: $BASE"; exit 1;; esac

ARCHIVOS=(
  supabase/tests/stub_supabase.sql
  supabase/migrations/20261203000000_crm_inicial.sql
  supabase/migrations/20261204000000_calidad_datos.sql
  supabase/migrations/20261205000000_embudo_sin_retroceso.sql
  supabase/migrations/20261206000000_nombre_completo.sql
  supabase/migrations/20261206000100_versiones_aprobadas.sql
  supabase/migrations/20261206000200_responsable_oportunidad.sql
  supabase/migrations/20261207000000_seguridad.sql
  supabase/tests/stub_avisos.sql
  supabase/migrations/20261208000000_avisos.sql
  supabase/migrations/20261209000000_actividades.sql
  supabase/migrations/20261210000000_avisos_diarios.sql
  supabase/migrations/20261211000000_dias_por_etapa.sql
  supabase/migrations/20261212000000_guia_etapas.sql
  supabase/migrations/20261213000000_comite_compra.sql
  supabase/migrations/20261214000000_avisos_diagnostico.sql
  supabase/migrations/20261215000000_plan_visitas.sql
  supabase/migrations/20261216000000_seguimiento_propuestas.sql
  supabase/migrations/20261217000000_reactivar_perdidas.sql
  supabase/migrations/20261218000000_aprobacion_automatica.sql
  supabase/migrations/20261219000000_pronostico_metas.sql
  supabase/migrations/20261220000000_salud_oportunidad.sql
  supabase/migrations/20261221000000_probabilidad_real.sql
  supabase/migrations/20261222000000_plantillas_correo.sql
  supabase/migrations/20261223000000_informes_ventas.sql
  supabase/migrations/20261224000000_postventa.sql
  supabase/migrations/20261225000000_mi_dia.sql
  supabase/migrations/20261226000000_entidades_momentos_compra.sql
  supabase/migrations/20261227000000_formulario_contacto.sql
  supabase/migrations/20261228000000_fusionar_entidades.sql
  supabase/migrations/20270101000000_comisiones.sql
  supabase/tests/flujo.sql
  supabase/tests/seguridad.sql
  supabase/tests/avisos.sql
  supabase/tests/actividades.sql
  supabase/tests/avisos_diarios.sql
  supabase/tests/dias_por_etapa.sql
  supabase/tests/guia_etapas.sql
  supabase/tests/comite_compra.sql
  supabase/tests/avisos_diagnostico.sql
  supabase/tests/plan_visitas.sql
  supabase/tests/seguimiento_propuestas.sql
  supabase/tests/reactivar_perdidas.sql
  supabase/tests/aprobacion_automatica.sql
  supabase/tests/pronostico_metas.sql
  supabase/tests/salud_oportunidad.sql
  supabase/tests/probabilidad_real.sql
  supabase/tests/plantillas_correo.sql
  supabase/tests/informes_ventas.sql
  supabase/tests/postventa.sql
  supabase/tests/mi_dia.sql
  supabase/tests/entidades_momentos_compra.sql
  supabase/tests/formulario_contacto.sql
  supabase/tests/fusionar_entidades.sql
  supabase/tests/comisiones.sql
  supabase/migrations/20270110000000_permisos_roles.sql
  supabase/tests/permisos_roles.sql
  supabase/migrations/20270115000000_reps.sql
  supabase/tests/reps.sql
  supabase/migrations/20270120000000_aceptacion_en_linea.sql
  supabase/tests/aceptacion_en_linea.sql
  supabase/migrations/20270125000000_reparto_solicitudes.sql
  supabase/tests/reparto_solicitudes.sql
  supabase/migrations/20270201000000_seguridad_controles.sql
  supabase/tests/seguridad_controles.sql
  supabase/migrations/20270205000000_auditoria.sql
  supabase/tests/auditoria.sql
  supabase/migrations/20270210000000_asistente_ia.sql
  supabase/tests/asistente_ia.sql
  supabase/migrations/20270215000000_whatsapp.sql
  supabase/tests/whatsapp.sql
  supabase/migrations/20270220000000_endurecer_permisos.sql
  supabase/migrations/20270225000000_nombre_sistema.sql
  supabase/tests/nombre_sistema.sql
  supabase/migrations/20270301000000_revision_seguridad.sql
  supabase/tests/revision_seguridad.sql
  supabase/migrations/20270305000000_invitar_usuario.sql
  supabase/tests/invitar_usuario.sql
  supabase/migrations/20270310000000_resumenes_automaticos.sql
  supabase/tests/resumenes_automaticos.sql
  supabase/migrations/20270315000000_calificacion_oportunidades.sql
  supabase/tests/calificacion_oportunidades.sql
  supabase/tests/stub_storage.sql
  supabase/migrations/20270318000000_marca_sistema.sql
  supabase/tests/marca_sistema.sql
  supabase/migrations/20270320000000_gestion_usuarios.sql
  supabase/tests/gestion_usuarios.sql
  supabase/migrations/20270325000000_erp_bases.sql
  supabase/tests/erp_bases.sql
  supabase/migrations/20270330000000_erp_facturacion.sql
  supabase/tests/erp_facturacion.sql
  supabase/migrations/20270405000000_nombre_en_todo.sql
  supabase/tests/nombre_en_todo.sql
  supabase/migrations/20270410000000_plan_ventas.sql
  supabase/tests/plan_ventas.sql
  supabase/migrations/20270415000000_erp_tesoreria.sql
  supabase/tests/erp_tesoreria.sql
  supabase/migrations/20270415100000_no_interesado.sql
  supabase/tests/no_interesado.sql
  supabase/tests/endurecer_permisos.sql
  supabase/migrations/20270416000000_tratamiento_contactos.sql
  supabase/tests/tratamiento_contactos.sql
  supabase/migrations/20270420000000_agente_comercial.sql
  supabase/tests/agente_comercial.sql
  supabase/migrations/20270425000000_reps_depuracion.sql
  supabase/tests/reps_depuracion.sql
  supabase/migrations/20270505000000_cierre_inactividad.sql
  supabase/tests/cierre_inactividad.sql
  supabase/migrations/20270510000000_codigo_celular.sql
  supabase/tests/codigo_celular.sql
  supabase/migrations/20270515000000_registro_descargas.sql
  supabase/tests/registro_descargas.sql
  supabase/migrations/20270520000000_sesiones_abiertas.sql
  supabase/tests/sesiones_abiertas.sql
  supabase/migrations/20270525000000_entidades_a_cargo.sql
  supabase/tests/entidades_a_cargo.sql
  supabase/migrations/20270601000000_propuesta_respuesta_cliente.sql
  supabase/tests/propuesta_respuesta_cliente.sql
  supabase/tests/endurecer_permisos.sql
)

# Toda migración debe estar en la lista (así nadie olvida agregar la suya).
for m in supabase/migrations/*.sql; do
  if ! printf '%s\n' "${ARCHIVOS[@]}" | grep -qx "$m"; then echo "FALTA en scripts/probar-base.sh: $m"; exit 1; fi
done

dropdb --if-exists "$BASE"
createdb "$BASE"
args=()
for f in "${ARCHIVOS[@]}"; do args+=(-f "$f"); done
salida=$(psql -X -q -v ON_ERROR_STOP=1 -d "$BASE" "${args[@]}" 2>&1) || { echo "$salida" | tail -40; echo "PRUEBAS FALLARON"; exit 1; }
if echo "$salida" | grep -q "FALLA"; then echo "$salida" | grep "FALLA"; exit 1; fi
lineas=$(echo "$salida" | grep -E "(^|[: ])[A-Z][A-Z ]+ OK *$" | sed -E 's/.*NOTICE: +//; s/^ +//; s/ +$//')
echo "$lineas"
ok=$(echo "$lineas" | grep -c . || true)
echo "Listo: $ok grupos de pruebas OK."
