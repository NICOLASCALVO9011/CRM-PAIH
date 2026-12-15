// Pruebas del cálculo del plan estratégico de ventas (src/lib/planVentas.ts), sin base de datos.
// Uso: npm run probar:plan   (Node 22: node --experimental-strip-types scripts/probar-plan.ts)
import assert from "node:assert/strict";
import {
  factorArranque,
  medirHistorico,
  metasDelPlan,
  proyectar,
  sumarMeses,
  SUPUESTOS_BASE,
  type PlanVentas,
  type VendedorPlan,
} from "../src/lib/planVentas.ts";

let ok = 0;
const prueba = (nombre: string, f: () => void) => {
  f();
  ok++;
  console.log("OK: " + nombre);
};

const vend = (id: string, extra: Partial<VendedorPlan> = {}): VendedorPlan => ({
  id,
  nombre: id,
  perfil_id: null,
  desde: "2026-01-01",
  hasta: null,
  entidades_mes: 1,
  meses_sin_cierre: 0,
  meses_rampa: 0,
  ...extra,
});
const sup = { ...SUPUESTOS_BASE, ticket_mensual: 1_000_000, ticket_implementacion: 2_000_000, retiro_mensual: 0, mrr_inicial: 0, costo_vendedor: 3_000_000, comision: 5, conversion: 25, ciclo_meses: 2 };

prueba("curva de arranque: 2 meses sin cierre y rampa de 3", () => {
  const f = [0, 1, 2, 3, 4, 5, 6].map((k) => factorArranque(k, 2, 3));
  assert.deepEqual(f, [0, 0, 0.25, 0.5, 0.75, 1, 1]);
  assert.equal(factorArranque(0, 0, 0), 1);
});

prueba("meses: suma y cambio de año", () => {
  assert.equal(sumarMeses("2027-11-01", 3), "2028-02-01");
  assert.equal(sumarMeses("2027-01-01", -1), "2026-12-01");
});

prueba("4 vendedores a plena capacidad: 48 entidades y MRR de 48 M", () => {
  const plan: PlanVentas = { anio: 2027, supuestos: sup, vendedores: ["a", "b", "c", "d"].map((x) => vend(x)) };
  const r = proyectar(plan);
  assert.equal(Math.round(r.totales.entidades), 48);
  assert.equal(Math.round(r.totales.mrr_final), 48_000_000);
  // Ingresos: mensualidades acumuladas 4+8+…+48 = 312 M, más 48 implementaciones de 2 M.
  assert.equal(Math.round(r.totales.ingresos), 312_000_000 + 96_000_000);
  assert.equal(r.totales.costo_equipo, 4 * 12 * 3_000_000);
  // Oportunidades por abrir: 4 entidades al mes / 25 % = 16 al mes.
  assert.equal(Math.round(r.meses[0].oportunidades_abrir), 16);
});

prueba("10 vendedores: 6 contratados en abril con arranque proyectan más que 4", () => {
  const cuatro: PlanVentas = { anio: 2027, supuestos: sup, vendedores: ["a", "b", "c", "d"].map((x) => vend(x)) };
  const diez: PlanVentas = {
    anio: 2027,
    supuestos: sup,
    vendedores: [...cuatro.vendedores, ...[1, 2, 3, 4, 5, 6].map((n) => vend("n" + n, { desde: "2027-04-01", meses_sin_cierre: 2, meses_rampa: 3 }))],
  };
  const r4 = proyectar(cuatro);
  const r10 = proyectar(diez);
  // Nuevo de abril: sin cierres abril y mayo; junio 25 %, julio 50 %, agosto 75 %, sep-dic 100 % = 1,5 + 4 = 5,5 por persona.
  assert.equal(Math.round((r10.totales.entidades - r4.totales.entidades) * 10) / 10, 33);
  assert.equal(r10.meses[3].vendedores_activos, 10);
  assert.equal(r10.meses[2].vendedores_activos, 4);
  assert.ok(r10.totales.mrr_final > r4.totales.mrr_final);
});

prueba("retiro mensual descuenta del MRR inicial", () => {
  const r = proyectar({ anio: 2027, supuestos: { ...sup, mrr_inicial: 10_000_000, retiro_mensual: 10 }, vendedores: [] });
  assert.equal(Math.round(r.meses[0].mrr), 9_000_000);
  assert.equal(Math.round(r.meses[1].mrr), 8_100_000);
});

prueba("metas enteras: el redondeo acumulado cuadra con el total del año", () => {
  const plan: PlanVentas = { anio: 2027, supuestos: sup, vendedores: [vend("a", { entidades_mes: 1.5, perfil_id: "p1" })] };
  const r = proyectar(plan);
  const metas = metasDelPlan(plan, r, "2027-01-01");
  assert.equal(metas.length, 12);
  assert.equal(metas.reduce((a, m) => a + m.ganadas, 0), 18);
  assert.ok(metas.every((m) => m.valor_mensual === m.ganadas * 1_000_000));
});

prueba("metas: puestos por contratar no generan metas; meses pasados no se tocan", () => {
  const plan: PlanVentas = { anio: 2027, supuestos: sup, vendedores: [vend("a", { perfil_id: "p1" }), vend("b")] };
  const metas = metasDelPlan(plan, proyectar(plan), "2027-07-01");
  assert.equal(metas.length, 6);
  assert.ok(metas.every((m) => m.perfil_id === "p1" && m.mes >= "2027-07-01"));
});

prueba("vendedor que sale deja de vender y de costar", () => {
  const r = proyectar({ anio: 2027, supuestos: sup, vendedores: [vend("a", { hasta: "2027-06-01" })] });
  assert.equal(Math.round(r.totales.entidades), 6);
  assert.equal(r.totales.costo_equipo, 6 * 3_000_000);
});

prueba("histórico: conversión, ticket y ciclo de venta", () => {
  const h = medirHistorico(
    [
      { etapa: "ganada", valor_mensual: 1_000_000, valor_primer_anio: 15_000_000, responsable_id: "a", creado_en: "2026-06-01", etapa_desde: "2026-08-01" },
      { etapa: "ganada", valor_mensual: 2_000_000, valor_primer_anio: 27_000_000, responsable_id: "a", creado_en: "2026-07-01", etapa_desde: "2026-09-01" },
      { etapa: "perdida", valor_mensual: 1_000_000, responsable_id: "b", creado_en: "2026-07-01", etapa_desde: "2026-08-01" },
      { etapa: "perdida", valor_mensual: 1_000_000, responsable_id: "b", creado_en: "2026-07-01", etapa_desde: "2026-08-01" },
      { etapa: "perdida", valor_mensual: 1_000_000, responsable_id: "b", creado_en: "2026-07-01", etapa_desde: "2026-08-01" },
      { etapa: "ganada", valor_mensual: 9_000_000, responsable_id: "a", creado_en: "2026-01-01", etapa_desde: "2026-02-01", tipo: "renovacion" },
      { etapa: "prospecto", valor_mensual: 1_000_000, responsable_id: "a", creado_en: "2026-11-01", etapa_desde: "2026-11-01" },
    ],
    "2026-12-15",
  );
  assert.equal(h.ganadas, 2);
  assert.equal(h.perdidas, 3);
  assert.equal(h.conversion, 40);
  assert.equal(h.ticket_mensual, 1_500_000);
  assert.equal(h.ticket_implementacion, 3_000_000);
  assert.equal(Math.round(h.ciclo_meses! * 10) / 10, 2);
  assert.equal(h.mrr_actual, 12_000_000);
  assert.equal(Math.round(h.ganadas_mes_vendedor! * 1000) / 1000, Math.round((2 / 12) * 1000) / 1000);
});

prueba("histórico con menos de 5 cerradas no inventa conversión", () => {
  assert.equal(medirHistorico([], "2026-12-15").conversion, null);
});

console.log(`PLAN OK (${ok} pruebas)`);
