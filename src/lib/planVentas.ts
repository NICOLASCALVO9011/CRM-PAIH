/**
 * Plan estratégico de ventas: proyección del año mes a mes según el equipo comercial.
 *
 * Todo el cálculo vive aquí, en TypeScript puro, sin depender de la base de datos: la base solo guarda los
 * escenarios (supuestos y vendedores en JSON) y las metas que resultan. Así el mismo cálculo sirve en cualquier
 * ambiente (Supabase hoy, SQL Server u otro mañana). Pruebas: scripts/probar-plan.ts.
 *
 * Modelo PAIH: suscripción mensual que se cobra mes anticipado. Cada entidad nueva suma su valor mensual al valor
 * recurrente (MRR) desde el mes en que se gana. La implementación se cobra una vez.
 *
 * Clientes instalados (la cartera): cada cliente renueva una vez al año, en su mes de renovación. Ese mes se
 * gestiona su renovación: el porcentaje que no renueva es la baja. Además, cada mes se le vende a la cartera una
 * ampliación (módulos en «Opción de compra», venta cruzada), como porcentaje de su valor mensual. Cada vendedor
 * tiene su cartera y de ahí salen sus metas de renovación y ampliación.
 *
 * Cada vendedor tiene una cuota a plena capacidad (entidades nuevas al mes) y una curva de arranque: los primeros
 * meses no cierra nada (el ciclo de venta), luego sube en línea recta hasta su cuota.
 */

export interface SupuestosPlan {
  /** Valor mensual promedio de una entidad nueva. */
  ticket_mensual: number;
  /** Valor promedio de la implementación (se cobra una vez). */
  ticket_implementacion: number;
  /** Porcentaje de oportunidades cerradas que se ganan (0-100). */
  conversion: number;
  /** Meses que tarda en promedio una oportunidad desde que se abre hasta que se gana. */
  ciclo_meses: number;
  /** Valor mensual de los clientes instalados al empezar el año. */
  mrr_inicial: number;
  /** De cada 100 pesos que llegan a su renovación, cuántos renuevan (0-100). El resto es baja. */
  renovacion: number;
  /** Ampliaciones y venta cruzada: valor mensual nuevo que se le vende a la cartera cada mes, en % de su valor. */
  ampliacion_mensual: number;
  /** Comisión de la renovación sobre el valor del año renovado, en %. */
  comision_renovacion: number;
  /** Costo mensual de un vendedor (sueldo, prestaciones, viáticos). */
  costo_vendedor: number;
  /** Comisión sobre el valor del primer año (implementación + 12 meses), en %. */
  comision: number;
}

export interface VendedorPlan {
  /** Identificador dentro del escenario (no es el del usuario). */
  id: string;
  nombre: string;
  /** Usuario del CRM al que se le cargan las metas. Vacío = por contratar. */
  perfil_id: string | null;
  /** Mes en que empieza a vender (AAAA-MM-01). Uno anterior al año = ya está en el equipo. */
  desde: string;
  /** Último mes en el equipo (AAAA-MM-01), si se sabe que sale. */
  hasta: string | null;
  /** Entidades nuevas al mes cuando ya está a plena capacidad. */
  entidades_mes: number;
  /** Meses desde que entra sin cerrar ventas. */
  meses_sin_cierre: number;
  /** Meses que tarda en subir de cero a su cuota completa, después de los meses sin cierre. */
  meses_rampa: number;
  /** Valor mensual promedio propio, si vende distinto al promedio. */
  ticket_mensual?: number | null;
  /** Costo mensual propio, si es distinto al general. */
  costo?: number | null;
  /** Valor mensual de los clientes instalados que atiende (su cartera) al empezar el año. */
  cartera_mrr?: number | null;
}

export interface PlanVentas {
  anio: number;
  supuestos: SupuestosPlan;
  vendedores: VendedorPlan[];
  /**
   * Valor mensual de la cartera que llega a su renovación en cada mes del año (12 valores, enero primero), según
   * las fechas de renovación reales. Solo cuenta la proporción: se escala a mrr_inicial. Vacío = parejo, 1/12 al mes.
   */
  vencimientos?: number[] | null;
}

export const SUPUESTOS_BASE: SupuestosPlan = {
  ticket_mensual: 1_500_000,
  ticket_implementacion: 3_000_000,
  conversion: 25,
  ciclo_meses: 2,
  mrr_inicial: 0,
  renovacion: 90,
  ampliacion_mensual: 0.5,
  costo_vendedor: 4_000_000,
  comision: 5,
  comision_renovacion: 2.5,
};

/** Límites de cada supuesto: lo que esté fuera se ajusta al borde. */
export const LIMITES: Record<keyof SupuestosPlan, [number, number]> = {
  ticket_mensual: [0, 1_000_000_000],
  ticket_implementacion: [0, 10_000_000_000],
  conversion: [1, 100],
  ciclo_meses: [0, 24],
  mrr_inicial: [0, 100_000_000_000],
  renovacion: [0, 100],
  ampliacion_mensual: [0, 20],
  costo_vendedor: [0, 1_000_000_000],
  comision: [0, 100],
  comision_renovacion: [0, 100],
};

const num = (v: unknown, def: number) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || def);
const limitar = (n: number, [a, b]: [number, number]) => Math.min(b, Math.max(a, n));
const esMes = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-01$/.test(s);

/** Deja los supuestos dentro de los límites (los datos guardados pueden venir incompletos). */
export function limpiarSupuestos(s: Partial<SupuestosPlan> | null | undefined): SupuestosPlan {
  const r = { ...SUPUESTOS_BASE };
  (Object.keys(SUPUESTOS_BASE) as (keyof SupuestosPlan)[]).forEach((k) => {
    r[k] = limitar(num(s?.[k], SUPUESTOS_BASE[k]), LIMITES[k]);
  });
  return r;
}

export function limpiarVendedor(v: Partial<VendedorPlan>, anio: number, i = 0): VendedorPlan {
  return {
    id: typeof v.id === "string" && v.id ? v.id : `v${i + 1}`,
    nombre: String(v.nombre ?? "").trim().slice(0, 80) || `Vendedor ${i + 1}`,
    perfil_id: typeof v.perfil_id === "string" && v.perfil_id ? v.perfil_id : null,
    desde: esMes(v.desde) ? v.desde : `${anio}-01-01`,
    hasta: esMes(v.hasta) ? v.hasta : null,
    entidades_mes: limitar(num(v.entidades_mes, 1), [0, 100]),
    meses_sin_cierre: Math.round(limitar(num(v.meses_sin_cierre, 0), [0, 24])),
    meses_rampa: Math.round(limitar(num(v.meses_rampa, 0), [0, 24])),
    ticket_mensual: v.ticket_mensual == null || v.ticket_mensual === 0 ? null : limitar(num(v.ticket_mensual, 0), LIMITES.ticket_mensual),
    costo: v.costo == null ? null : limitar(num(v.costo, 0), LIMITES.costo_vendedor),
    cartera_mrr: limitar(num(v.cartera_mrr, 0), LIMITES.mrr_inicial),
  };
}

/** Vencimientos válidos: 12 números no negativos, o null (parejo). */
export function limpiarVencimientos(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length !== 12) return null;
  const xs = v.map((x) => Math.max(0, num(x, 0)));
  return xs.some((x) => x > 0) ? xs : null;
}

/** Mes AAAA-MM-01 desplazado n meses. */
export function sumarMeses(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number);
  const t = a * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}-01`;
}

/** Meses entre dos fechas AAAA-MM-01 (b - a). */
export function mesesEntre(a: string, b: string): number {
  const [ya, ma] = a.split("-").map(Number);
  const [yb, mb] = b.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

/**
 * Qué fracción de su cuota vende un vendedor en el mes k desde que entró (k = 0 es su primer mes).
 * Los primeros «sin cierre» meses: 0. Luego sube en línea recta durante la rampa: con rampa 3 vende
 * 25 %, 50 %, 75 % y desde ahí 100 %.
 */
export function factorArranque(k: number, mesesSinCierre: number, mesesRampa: number): number {
  if (k < mesesSinCierre) return 0;
  const j = k - mesesSinCierre + 1;
  return Math.min(1, j / (mesesRampa + 1));
}

/** Fracción de la cuota del vendedor en un mes dado (0 si aún no entra o ya salió). */
export function capacidad(v: VendedorPlan, mes: string): number {
  const k = mesesEntre(v.desde, mes);
  if (k < 0) return 0;
  if (v.hasta && mesesEntre(v.hasta, mes) > 0) return 0;
  return factorArranque(k, v.meses_sin_cierre, v.meses_rampa);
}

export interface MesVendedor {
  entidades: number;
  /** Meta entera de entidades (redondeo acumulado, para que el total del año cuadre). */
  meta_entidades: number;
  mrr_nuevo: number;
  implementacion: number;
  activo: boolean;
  capacidad: number;
  /** Valor mensual de su cartera que llega a renovación este mes (la meta de renovación). */
  por_renovar: number;
  /** Lo que se espera que renueve. */
  renovado: number;
  bajas: number;
  /** Valor mensual que se espera venderle a su cartera este mes (meta de ampliación). */
  ampliacion: number;
  /** Valor mensual de toda su cartera al cierre del mes. */
  mrr: number;
}

export interface MesPlan {
  mes: string;
  vendedores_activos: number;
  entidades: number;
  mrr_nuevo: number;
  /** Bajas: lo que llegó a renovación y no renovó. */
  mrr_perdido: number;
  por_renovar: number;
  renovado: number;
  ampliacion: number;
  /** Valor recurrente al cierre del mes. */
  mrr: number;
  implementacion: number;
  /** Lo que se factura en el mes: mensualidades (anticipadas) + implementaciones. */
  ingreso: number;
  costo_equipo: number;
  comisiones: number;
  /** Oportunidades nuevas que hay que abrir este mes para ganar lo del mes + ciclo. */
  oportunidades_abrir: number;
  por_vendedor: Record<string, MesVendedor>;
}

export interface ResumenVendedor {
  id: string;
  entidades: number;
  meta_entidades: number;
  mrr_nuevo: number;
  valor_primer_anio: number;
  costo: number;
  comisiones: number;
  cartera_inicial: number;
  por_renovar: number;
  renovado: number;
  bajas: number;
  ampliacion: number;
  /** Valor del primer año que trae por cada peso que cuesta (null si no cuesta). */
  retorno: number | null;
}

export interface ResultadoPlan {
  meses: MesPlan[];
  vendedores: ResumenVendedor[];
  totales: {
    entidades: number;
    mrr_nuevo: number;
    mrr_inicial: number;
    mrr_final: number;
    /** Valor recurrente anual al cierre (MRR de diciembre × 12). */
    arr_final: number;
    ingresos: number;
    implementacion: number;
    costo_equipo: number;
    comisiones: number;
    /** Valor del primer año de los clientes nuevos (implementación + 12 meses). */
    valor_contratado: number;
    oportunidades_abrir: number;
    vendedores_fin: number;
    por_renovar: number;
    renovado: number;
    bajas: number;
    ampliacion: number;
    /** Cartera que no tiene vendedor asignado en el plan (valor mensual al empezar el año). */
    cartera_sin_asignar: number;
  };
}

const ticketDe = (v: VendedorPlan, s: SupuestosPlan) => v.ticket_mensual ?? s.ticket_mensual;
const costoDe = (v: VendedorPlan, s: SupuestosPlan) => v.costo ?? s.costo_vendedor;

/** Entidades que gana el equipo en un mes (sirve para meses fuera del año, al calcular oportunidades por abrir). */
function entidadesMes(plan: PlanVentas, mes: string): number {
  return plan.vendedores.reduce((a, v) => a + v.entidades_mes * capacidad(v, mes), 0);
}

/** Llave del grupo de la cartera que no tiene vendedor en el plan. */
export const SIN_ASIGNAR = "_sin_asignar";

/** Calcula el año completo, mes a mes, por vendedor y para el equipo. */
export function proyectar(entrada: PlanVentas): ResultadoPlan {
  const s = limpiarSupuestos(entrada.supuestos);
  const plan: PlanVentas = {
    anio: entrada.anio,
    supuestos: s,
    vendedores: entrada.vendedores.map((v, i) => limpiarVendedor(v, entrada.anio, i)),
  };
  const enero = `${plan.anio}-01-01`;
  const renov = s.renovacion / 100;
  const amp = s.ampliacion_mensual / 100;
  const pctComision = s.comision / 100;
  const pctComisionRenov = s.comision_renovacion / 100;
  const venc = limpiarVencimientos(entrada.vencimientos);
  const totalVenc = venc ? venc.reduce((a, b) => a + b, 0) : 0;
  const parteVence = (i: number) => (venc ? venc[i] / totalVenc : 1 / 12);

  // Cartera de cada vendedor al empezar el año; lo que no está asignado queda en su propio grupo.
  const asignada = plan.vendedores.reduce((a, v) => a + (v.cartera_mrr ?? 0), 0);
  const escala = asignada > s.mrr_inicial && asignada > 0 ? s.mrr_inicial / asignada : 1;
  const carteraIni: Record<string, number> = {};
  plan.vendedores.forEach((v) => (carteraIni[v.id] = (v.cartera_mrr ?? 0) * escala));
  carteraIni[SIN_ASIGNAR] = Math.max(0, s.mrr_inicial - asignada * escala);
  const mrrDe: Record<string, number> = { ...carteraIni };

  const acumulado: Record<string, number> = {};
  const metaAcum: Record<string, number> = {};
  const meses: MesPlan[] = [];

  for (let i = 0; i < 12; i++) {
    const mes = sumarMeses(enero, i);
    const por: Record<string, MesVendedor> = {};
    const t = { entidades: 0, nuevo: 0, impl: 0, costo: 0, comisiones: 0, activos: 0, porRenovar: 0, renovado: 0, bajas: 0, amp: 0, mrr: 0 };
    const cartera = (id: string, nuevoMrr: number) => {
      const prev = mrrDe[id];
      const porRenovar = carteraIni[id] * parteVence(i);
      const ampliacion = prev * amp;
      const bajas = porRenovar * (1 - renov);
      mrrDe[id] = prev - bajas + ampliacion + nuevoMrr;
      return { por_renovar: porRenovar, renovado: porRenovar - bajas, bajas, ampliacion, mrr: mrrDe[id] };
    };
    for (const v of plan.vendedores) {
      const cap = capacidad(v, mes);
      const dentro = mesesEntre(v.desde, mes) >= 0 && !(v.hasta && mesesEntre(v.hasta, mes) > 0);
      const e = v.entidades_mes * cap;
      acumulado[v.id] = (acumulado[v.id] ?? 0) + e;
      const metaHasta = Math.round(acumulado[v.id] + 1e-9);
      const meta = metaHasta - (metaAcum[v.id] ?? 0);
      metaAcum[v.id] = metaHasta;
      const nuevo = e * ticketDe(v, s);
      const fila: MesVendedor = {
        entidades: e,
        meta_entidades: meta,
        mrr_nuevo: nuevo,
        implementacion: e * s.ticket_implementacion,
        activo: dentro,
        capacidad: cap,
        ...cartera(v.id, nuevo),
      };
      por[v.id] = fila;
      t.entidades += e;
      t.nuevo += nuevo;
      t.impl += fila.implementacion;
      if (dentro) {
        t.activos++;
        t.costo += costoDe(v, s);
      }
    }
    const sin = cartera(SIN_ASIGNAR, 0);
    por[SIN_ASIGNAR] = { entidades: 0, meta_entidades: 0, mrr_nuevo: 0, implementacion: 0, activo: false, capacidad: 0, ...sin };
    for (const f of Object.values(por)) {
      t.porRenovar += f.por_renovar;
      t.renovado += f.renovado;
      t.bajas += f.bajas;
      t.amp += f.ampliacion;
      t.mrr += f.mrr;
      t.comisiones += (f.implementacion + 12 * f.mrr_nuevo) * pctComision + 12 * f.renovado * pctComisionRenov + 12 * f.ampliacion * pctComision;
    }
    const objetivo = entidadesMes(plan, sumarMeses(mes, Math.round(s.ciclo_meses)));
    meses.push({
      mes,
      vendedores_activos: t.activos,
      entidades: t.entidades,
      mrr_nuevo: t.nuevo,
      mrr_perdido: t.bajas,
      por_renovar: t.porRenovar,
      renovado: t.renovado,
      ampliacion: t.amp,
      mrr: t.mrr,
      implementacion: t.impl,
      ingreso: t.mrr + t.impl,
      costo_equipo: t.costo,
      comisiones: t.comisiones,
      oportunidades_abrir: objetivo / (s.conversion / 100),
      por_vendedor: por,
    });
  }

  const vendedores: ResumenVendedor[] = plan.vendedores.map((v) => {
    const filas = meses.map((m) => m.por_vendedor[v.id]);
    const sum = (k: keyof MesVendedor) => filas.reduce((a, f) => a + (f[k] as number), 0);
    const nuevo = sum("mrr_nuevo");
    const valor = sum("implementacion") + 12 * nuevo;
    const renovado = sum("renovado");
    const ampliacion = sum("ampliacion");
    const comisiones = valor * pctComision + 12 * renovado * pctComisionRenov + 12 * ampliacion * pctComision;
    const costo = filas.filter((f) => f.activo).length * costoDe(v, s) + comisiones;
    const aporte = valor + 12 * (renovado + ampliacion);
    return {
      id: v.id,
      entidades: sum("entidades"),
      meta_entidades: sum("meta_entidades"),
      mrr_nuevo: nuevo,
      valor_primer_anio: valor,
      costo,
      comisiones,
      cartera_inicial: carteraIni[v.id],
      por_renovar: sum("por_renovar"),
      renovado,
      bajas: sum("bajas"),
      ampliacion,
      retorno: costo > 0 ? aporte / costo : null,
    };
  });

  const suma = (k: keyof MesPlan) => meses.reduce((a, m) => a + (m[k] as number), 0);
  const mrrNuevo = suma("mrr_nuevo");
  const implementacion = suma("implementacion");
  return {
    meses,
    vendedores,
    totales: {
      entidades: suma("entidades"),
      mrr_nuevo: mrrNuevo,
      mrr_inicial: s.mrr_inicial,
      mrr_final: meses[11].mrr,
      arr_final: meses[11].mrr * 12,
      ingresos: suma("ingreso"),
      implementacion,
      costo_equipo: suma("costo_equipo"),
      comisiones: suma("comisiones"),
      valor_contratado: implementacion + 12 * mrrNuevo,
      oportunidades_abrir: suma("oportunidades_abrir"),
      vendedores_fin: meses[11].vendedores_activos,
      por_renovar: suma("por_renovar"),
      renovado: suma("renovado"),
      bajas: suma("mrr_perdido"),
      ampliacion: suma("ampliacion"),
      cartera_sin_asignar: carteraIni[SIN_ASIGNAR],
    },
  };
}

export interface MetaMensual {
  perfil_id: string;
  mes: string;
  valor_mensual: number;
  ganadas: number;
  /** Valor mensual de su cartera que debe renovar este mes. */
  renovacion_valor: number;
  /** Valor mensual que debe venderle a su cartera este mes. */
  ampliacion_valor: number;
}

/**
 * Metas del pronóstico que salen del plan: una por vendedor vinculado a un usuario y por mes, desde el mes
 * indicado (los meses ya pasados no se tocan). Los puestos por contratar no generan metas hasta que se vinculen.
 * Si dos puestos apuntan al mismo usuario, sus metas se suman.
 */
export function metasDelPlan(plan: PlanVentas, r: ResultadoPlan, desdeMes: string): MetaMensual[] {
  const s = limpiarSupuestos(plan.supuestos);
  const porClave = new Map<string, MetaMensual>();
  for (const m of r.meses) {
    if (mesesEntre(desdeMes, m.mes) < 0) continue;
    plan.vendedores.forEach((v0, i) => {
      const v = limpiarVendedor(v0, plan.anio, i);
      if (!v.perfil_id) return;
      const f = m.por_vendedor[v.id];
      if (!f || (!f.activo && !f.mrr)) return;
      const clave = `${v.perfil_id}|${m.mes}`;
      const prev = porClave.get(clave) ?? { perfil_id: v.perfil_id, mes: m.mes, valor_mensual: 0, ganadas: 0, renovacion_valor: 0, ampliacion_valor: 0 };
      prev.valor_mensual += f.meta_entidades * ticketDe(v, s);
      prev.ganadas += f.meta_entidades;
      prev.renovacion_valor += f.por_renovar;
      prev.ampliacion_valor += f.ampliacion;
      porClave.set(clave, prev);
    });
  }
  return [...porClave.values()].map((x) => ({
    ...x,
    valor_mensual: Math.round(x.valor_mensual),
    renovacion_valor: Math.round(x.renovacion_valor),
    ampliacion_valor: Math.round(x.ampliacion_valor),
  }));
}

/** Datos mínimos de una oportunidad para medir el histórico, la cartera y los KPI. */
export interface OportunidadHistorica {
  etapa: string;
  valor_mensual: number;
  valor_primer_anio?: number | null;
  responsable_id: string | null;
  creado_en: string;
  etapa_desde: string;
  tipo?: string | null;
  entidad_id?: string | null;
  inicio_servicio?: string | null;
}

export interface Historico {
  ganadas: number;
  perdidas: number;
  /** % ganadas sobre cerradas, null si hay menos de 5 cerradas. */
  conversion: number | null;
  ticket_mensual: number | null;
  ticket_implementacion: number | null;
  /** Meses promedio desde que se abre hasta que se gana. */
  ciclo_meses: number | null;
  /** Valor mensual de los clientes instalados hoy. */
  mrr_actual: number;
  /** Entidades ganadas al mes por vendedor con ventas en el periodo. */
  ganadas_mes_vendedor: number | null;
  /** % del valor que renovó, de las renovaciones cerradas (null con menos de 3). */
  renovacion: number | null;
  /** Ampliaciones ganadas al mes, en % del valor de la cartera. */
  ampliacion_mensual: number | null;
  meses: number;
}

const prom = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const DIA = 86400000;

/**
 * Mide el embudo de los últimos «meses» meses (por defecto 12): conversión, valor promedio, ciclo de venta y
 * entidades ganadas por vendedor (solo oportunidades nuevas), renovación y ampliación de la cartera.
 */
export function medirHistorico(ops: OportunidadHistorica[], hoyIso: string, meses = 12): Historico {
  const corte = new Date(hoyIso);
  corte.setMonth(corte.getMonth() - meses);
  const reciente = (o: OportunidadHistorica) => new Date(o.etapa_desde) >= corte;
  const cerradas = ops.filter((o) => (!o.tipo || o.tipo === "nueva") && (o.etapa === "ganada" || o.etapa === "perdida") && reciente(o));
  const ganadas = cerradas.filter((o) => o.etapa === "ganada");
  const perdidas = cerradas.length - ganadas.length;
  const ticket = prom(ganadas.map((o) => Number(o.valor_mensual) || 0));
  const impl = prom(
    ganadas
      .filter((o) => o.valor_primer_anio != null)
      .map((o) => Math.max(0, Number(o.valor_primer_anio) - 12 * (Number(o.valor_mensual) || 0))),
  );
  const ciclo = prom(ganadas.map((o) => (new Date(o.etapa_desde).getTime() - new Date(o.creado_en).getTime()) / (DIA * 30.4)));
  const vendedores = new Set(ganadas.map((o) => o.responsable_id ?? "sin"));
  const renovs = ops.filter((o) => o.tipo === "renovacion" && (o.etapa === "ganada" || o.etapa === "perdida") && reciente(o));
  const valorRenov = renovs.reduce((a, o) => a + (Number(o.valor_mensual) || 0), 0);
  const renovadoValor = renovs.filter((o) => o.etapa === "ganada").reduce((a, o) => a + (Number(o.valor_mensual) || 0), 0);
  const cartera = medirCartera(ops, new Date(hoyIso).getFullYear() + 1);
  const ampliado = ops
    .filter((o) => o.tipo === "ampliacion" && o.etapa === "ganada" && reciente(o))
    .reduce((a, o) => a + (Number(o.valor_mensual) || 0), 0);
  return {
    ganadas: ganadas.length,
    perdidas,
    conversion: cerradas.length >= 5 ? (ganadas.length / cerradas.length) * 100 : null,
    ticket_mensual: ticket,
    ticket_implementacion: impl,
    ciclo_meses: ciclo === null ? null : Math.max(0, ciclo),
    mrr_actual: cartera.mrr,
    ganadas_mes_vendedor: ganadas.length && vendedores.size ? ganadas.length / vendedores.size / meses : null,
    renovacion: renovs.length >= 3 && valorRenov > 0 ? (renovadoValor / valorRenov) * 100 : null,
    ampliacion_mensual: cartera.mrr > 0 && ampliado > 0 ? (ampliado / cartera.mrr / meses) * 100 : null,
    meses,
  };
}

export interface Cartera {
  /** Valor mensual de los clientes instalados. */
  mrr: number;
  clientes: number;
  /** Valor mensual por responsable (id del usuario; «» = sin responsable). */
  por_responsable: Record<string, number>;
  /** Valor mensual que llega a renovación en cada mes del año pedido (12 valores). */
  vencimientos: number[];
}

/**
 * Clientes instalados a partir de las oportunidades ganadas: por cada entidad, su última venta o renovación ganada
 * más las ampliaciones ganadas después. Su renovación es un año después del inicio del servicio (o de ganarla).
 */
export function medirCartera(ops: OportunidadHistorica[], anio: number): Cartera {
  const base = new Map<string, OportunidadHistorica>();
  for (const o of ops) {
    if (o.etapa !== "ganada" || !o.entidad_id || o.tipo === "ampliacion") continue;
    const prev = base.get(o.entidad_id);
    if (!prev || o.etapa_desde > prev.etapa_desde) base.set(o.entidad_id, o);
  }
  const res: Cartera = { mrr: 0, clientes: 0, por_responsable: {}, vencimientos: Array(12).fill(0) };
  for (const [entidad, o] of base) {
    const amp = ops
      .filter((x) => x.tipo === "ampliacion" && x.etapa === "ganada" && x.entidad_id === entidad && x.etapa_desde >= o.etapa_desde)
      .reduce((a, x) => a + (Number(x.valor_mensual) || 0), 0);
    const valor = (Number(o.valor_mensual) || 0) + amp;
    if (valor <= 0) continue;
    res.mrr += valor;
    res.clientes++;
    const r = o.responsable_id ?? "";
    res.por_responsable[r] = (res.por_responsable[r] ?? 0) + valor;
    const inicio = (o.inicio_servicio || o.etapa_desde).slice(0, 10);
    const mes = Number(inicio.slice(5, 7)) - 1;
    if (Number(inicio.slice(0, 4)) < anio) res.vencimientos[mes] += valor; // ya instalado: renueva en su mes en el año
  }
  return res;
}

export interface RealMes {
  mes: string;
  /** Entidades nuevas ganadas en el mes. */
  entidades: number;
  mrr_nuevo: number;
  implementacion: number;
  /** Valor mensual de renovaciones ganadas y perdidas (bajas) cerradas en el mes. */
  renovado: number;
  bajas: number;
  ampliacion: number;
  /** Valor mensual de los clientes instalados al cierre del mes. */
  mrr: number;
  /** Oportunidades nuevas abiertas en el mes. */
  abiertas: number;
  /** % de nuevas ganadas sobre cerradas en el mes (null si no se cerró ninguna). */
  conversion: number | null;
  ticket: number | null;
  /** Meses promedio de las ganadas del mes, desde que se abrieron. */
  ciclo: number | null;
  por_responsable: Record<string, { entidades: number; mrr_nuevo: number; renovado: number; ampliacion: number }>;
}

/** Lo que pasó de verdad cada mes del año (hasta el mes indicado), medido en las oportunidades. */
export function medirReal(ops: OportunidadHistorica[], anio: number, hastaMes: string): RealMes[] {
  const res: RealMes[] = [];
  for (let i = 0; i < 12; i++) {
    const mes = sumarMeses(`${anio}-01-01`, i);
    if (mesesEntre(mes, hastaMes) < 0) break;
    const sig = sumarMeses(mes, 1);
    const enMes = (f: string) => f.slice(0, 10) >= mes && f.slice(0, 10) < sig;
    const cerradasMes = ops.filter((o) => (o.etapa === "ganada" || o.etapa === "perdida") && enMes(o.etapa_desde));
    const nuevas = cerradasMes.filter((o) => !o.tipo || o.tipo === "nueva");
    const ganadas = nuevas.filter((o) => o.etapa === "ganada");
    const v = (o: OportunidadHistorica) => Number(o.valor_mensual) || 0;
    const sum = (xs: OportunidadHistorica[]) => xs.reduce((a, o) => a + v(o), 0);
    const renov = cerradasMes.filter((o) => o.tipo === "renovacion");
    const amp = cerradasMes.filter((o) => o.tipo === "ampliacion" && o.etapa === "ganada");
    const por: RealMes["por_responsable"] = {};
    const de = (o: OportunidadHistorica) => (por[o.responsable_id ?? ""] ??= { entidades: 0, mrr_nuevo: 0, renovado: 0, ampliacion: 0 });
    ganadas.forEach((o) => { de(o).entidades++; de(o).mrr_nuevo += v(o); });
    renov.filter((o) => o.etapa === "ganada").forEach((o) => (de(o).renovado += v(o)));
    amp.forEach((o) => (de(o).ampliacion += v(o)));
    res.push({
      mes,
      entidades: ganadas.length,
      mrr_nuevo: sum(ganadas),
      implementacion: ganadas.reduce((a, o) => a + Math.max(0, (Number(o.valor_primer_anio) || 0) - 12 * v(o)), 0),
      renovado: sum(renov.filter((o) => o.etapa === "ganada")),
      bajas: sum(renov.filter((o) => o.etapa === "perdida")),
      ampliacion: sum(amp),
      mrr: medirCartera(ops.filter((o) => o.etapa_desde.slice(0, 10) < sig), anio + 1).mrr,
      abiertas: ops.filter((o) => (!o.tipo || o.tipo === "nueva") && enMes(o.creado_en)).length,
      conversion: nuevas.length ? (ganadas.length / nuevas.length) * 100 : null,
      ticket: prom(ganadas.map(v)),
      ciclo: prom(ganadas.map((o) => (new Date(o.etapa_desde).getTime() - new Date(o.creado_en).getTime()) / (DIA * 30.4))),
      por_responsable: por,
    });
  }
  return res;
}

export type Semaforo = "bien" | "cerca" | "bajo" | "sin_dato";

/** Cumplimiento: real ÷ plan. Al 100 % o más «bien», desde 80 % «cerca», menos «bajo». Si menos es mejor (bajas), al revés. */
export function cumplimiento(real: number | null, plan: number, menosEsMejor = false): { pct: number | null; estado: Semaforo } {
  if (real === null || !Number.isFinite(real)) return { pct: null, estado: "sin_dato" };
  if (plan <= 0) return { pct: null, estado: menosEsMejor ? (real > 0 ? "bajo" : "bien") : real > 0 ? "bien" : "sin_dato" };
  const pct = (real / plan) * 100;
  if (menosEsMejor) return { pct, estado: pct <= 100 ? "bien" : pct <= 120 ? "cerca" : "bajo" };
  return { pct, estado: pct >= 100 ? "bien" : pct >= 80 ? "cerca" : "bajo" };
}

/** Vendedor nuevo con valores por defecto, para el mes indicado. */
export function vendedorNuevo(n: number, desde: string, perfil_id: string | null = null, nombre = ""): VendedorPlan {
  return {
    id: `v${Date.now().toString(36)}${n}`,
    nombre: nombre || `Vendedor ${n} (por contratar)`,
    perfil_id,
    desde,
    hasta: null,
    entidades_mes: 2,
    meses_sin_cierre: perfil_id ? 0 : 2,
    meses_rampa: perfil_id ? 0 : 3,
    ticket_mensual: null,
    costo: null,
  };
}
