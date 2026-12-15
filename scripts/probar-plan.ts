// Pruebas del cálculo del plan estratégico de ventas (src/lib/planVentas.ts), sin base de datos.
// Uso: npm run probar:plan   (Node 22: node --experimental-strip-types scripts/probar-plan.ts)
import assert from "node:assert/strict";
import {
  cumplimiento,
  factorArranque,
  medirCartera,
  medirReal,
  SIN_ASIGNAR,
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
const sup = { ...SUPUESTOS_BASE, ticket_mensual: 1_000_000, ticket_implementacion: 2_000_000, renovacion: 100, ampliacion_mensual: 0, comision_renovacion: 2.5, mrr_inicial: 0, costo_vendedor: 3_000_000, comision: 5, conversion: 25, ciclo_meses: 2 };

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

prueba("cartera: renovación en su mes, bajas y ampliación", () => {
  const venc = [0, 0, 6_000_000, 0, 0, 0, 0, 0, 0, 4_000_000, 0, 0];
  const r = proyectar({
    anio: 2027,
    supuestos: { ...sup, mrr_inicial: 10_000_000, renovacion: 80, ampliacion_mensual: 0 },
    vendedores: [vend("a", { entidades_mes: 0, cartera_mrr: 6_000_000, perfil_id: "p1" })],
    vencimientos: venc,
  });
  // Marzo vence el 60 % de la cartera: 6 M por renovar, 20 % se va = 1,2 M de bajas.
  assert.equal(Math.round(r.meses[2].por_renovar), 6_000_000);
  assert.equal(Math.round(r.meses[2].mrr_perdido), 1_200_000);
  assert.equal(Math.round(r.meses[1].mrr_perdido), 0);
  assert.equal(Math.round(r.totales.bajas), 2_000_000);
  assert.equal(Math.round(r.totales.mrr_final), 8_000_000);
  // La cartera se reparte: «a» tiene 6 M, sin asignar 4 M; a «a» le toca 60 % de lo que vence.
  assert.equal(Math.round(r.meses[2].por_vendedor.a.por_renovar), 3_600_000);
  assert.equal(Math.round(r.totales.cartera_sin_asignar), 4_000_000);
  assert.ok(r.meses[2].por_vendedor[SIN_ASIGNAR].por_renovar > 0);
  const metas = metasDelPlan({ anio: 2027, supuestos: { ...sup, mrr_inicial: 10_000_000, renovacion: 80 }, vendedores: [vend("a", { entidades_mes: 0, cartera_mrr: 6_000_000, perfil_id: "p1" })], vencimientos: venc }, r, "2027-01-01");
  assert.equal(metas.find((m) => m.mes === "2027-03-01")!.renovacion_valor, 3_600_000);
  // Ampliación del 1 % al mes sobre la cartera.
  const r2 = proyectar({ anio: 2027, supuestos: { ...sup, mrr_inicial: 10_000_000, renovacion: 100, ampliacion_mensual: 1 }, vendedores: [] });
  assert.equal(Math.round(r2.meses[0].ampliacion), 100_000);
  assert.equal(Math.round(r2.meses[0].mrr), 10_100_000);
});

prueba("medir cartera: última venta o renovación más ampliaciones, sin duplicar", () => {
  const c = medirCartera(
    [
      { entidad_id: "e1", etapa: "ganada", tipo: "nueva", valor_mensual: 1_000_000, responsable_id: "a", creado_en: "2025-01-01", etapa_desde: "2025-03-01", inicio_servicio: "2025-04-01" },
      { entidad_id: "e1", etapa: "ganada", tipo: "renovacion", valor_mensual: 1_100_000, responsable_id: "a", creado_en: "2026-02-01", etapa_desde: "2026-03-20", inicio_servicio: "2026-04-01" },
      { entidad_id: "e1", etapa: "ganada", tipo: "ampliacion", valor_mensual: 300_000, responsable_id: "a", creado_en: "2026-05-01", etapa_desde: "2026-06-01" },
      { entidad_id: "e2", etapa: "ganada", tipo: "nueva", valor_mensual: 2_000_000, responsable_id: "b", creado_en: "2026-08-01", etapa_desde: "2026-09-10", inicio_servicio: null },
      { entidad_id: "e3", etapa: "perdida", tipo: "nueva", valor_mensual: 9_000_000, responsable_id: "b", creado_en: "2026-08-01", etapa_desde: "2026-09-10" },
    ],
    2027,
  );
  assert.equal(c.clientes, 2);
  assert.equal(c.mrr, 3_400_000);
  assert.equal(c.por_responsable.a, 1_400_000);
  assert.equal(c.vencimientos[3], 1_400_000);
  assert.equal(c.vencimientos[8], 2_000_000);
});

prueba("real del mes y cumplimiento", () => {
  const ops = [
    { entidad_id: "e1", etapa: "ganada", tipo: "nueva", valor_mensual: 1_000_000, valor_primer_anio: 15_000_000, responsable_id: "a", creado_en: "2027-01-05", etapa_desde: "2027-02-10" },
    { entidad_id: "e2", etapa: "perdida", tipo: "nueva", valor_mensual: 1_000_000, responsable_id: "a", creado_en: "2027-02-01", etapa_desde: "2027-02-15" },
    { entidad_id: "e3", etapa: "perdida", tipo: "renovacion", valor_mensual: 500_000, responsable_id: "b", creado_en: "2027-01-01", etapa_desde: "2027-02-20" },
  ];
  const real = medirReal(ops, 2027, "2027-02-01");
  assert.equal(real.length, 2);
  assert.equal(real[1].entidades, 1);
  assert.equal(real[1].conversion, 50);
  assert.equal(real[1].implementacion, 3_000_000);
  assert.equal(real[1].bajas, 500_000);
  assert.equal(real[1].abiertas, 1);
  assert.equal(real[1].por_responsable.a.entidades, 1);
  assert.equal(cumplimiento(90, 100).estado, "cerca");
  assert.equal(cumplimiento(50, 100).estado, "bajo");
  assert.equal(cumplimiento(130, 100, true).estado, "bajo");
  assert.equal(cumplimiento(null, 100).estado, "sin_dato");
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
      { entidad_id: "e1", etapa: "ganada", valor_mensual: 1_000_000, valor_primer_anio: 15_000_000, responsable_id: "a", creado_en: "2026-06-01", etapa_desde: "2026-08-01" },
      { entidad_id: "e2", etapa: "ganada", valor_mensual: 2_000_000, valor_primer_anio: 27_000_000, responsable_id: "a", creado_en: "2026-07-01", etapa_desde: "2026-09-01" },
      { etapa: "perdida", valor_mensual: 1_000_000, responsable_id: "b", creado_en: "2026-07-01", etapa_desde: "2026-08-01" },
      { etapa: "perdida", valor_mensual: 1_000_000, responsable_id: "b", creado_en: "2026-07-01", etapa_desde: "2026-08-01" },
      { etapa: "perdida", valor_mensual: 1_000_000, responsable_id: "b", creado_en: "2026-07-01", etapa_desde: "2026-08-01" },
      { entidad_id: "e3", etapa: "ganada", valor_mensual: 9_000_000, responsable_id: "a", creado_en: "2026-01-01", etapa_desde: "2026-02-01", tipo: "renovacion" },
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
