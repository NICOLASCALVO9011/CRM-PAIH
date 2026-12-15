/**
 * Plan estratégico de ventas: proyección del año mes a mes según el equipo comercial.
 *
 * Todo el cálculo vive aquí, en TypeScript puro, sin depender de la base de datos: la base solo guarda los
 * escenarios (supuestos y vendedores en JSON) y las metas que resultan. Así el mismo cálculo sirve en cualquier
 * ambiente (Supabase hoy, SQL Server u otro mañana). Pruebas: scripts/probar-plan.ts.
 *
 * Modelo PAIH: suscripción mensual que se cobra mes anticipado. Cada entidad nueva suma su valor mensual al valor
 * recurrente (MRR) desde el mes en que se gana; cada mes se pierde un porcentaje de ese valor por clientes que se
 * retiran. La implementación se cobra una vez.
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
  /** Porcentaje del valor recurrente que se pierde cada mes por retiros (0-100). */
  retiro_mensual: number;
  /** Valor mensual de los clientes activos al empezar el año. */
  mrr_inicial: number;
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
}

export interface PlanVentas {
  anio: number;
  supuestos: SupuestosPlan;
  vendedores: VendedorPlan[];
}

export const SUPUESTOS_BASE: SupuestosPlan = {
  ticket_mensual: 1_500_000,
  ticket_implementacion: 3_000_000,
  conversion: 25,
  ciclo_meses: 2,
  retiro_mensual: 1,
  mrr_inicial: 0,
  costo_vendedor: 4_000_000,
  comision: 5,
};

/** Límites de cada supuesto: lo que esté fuera se ajusta al borde. */
export const LIMITES: Record<keyof SupuestosPlan, [number, number]> = {
  ticket_mensual: [0, 1_000_000_000],
  ticket_implementacion: [0, 10_000_000_000],
  conversion: [1, 100],
  ciclo_meses: [0, 24],
  retiro_mensual: [0, 100],
  mrr_inicial: [0, 100_000_000_000],
  costo_vendedor: [0, 1_000_000_000],
  comision: [0, 100],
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
  };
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
}

export interface MesPlan {
  mes: string;
  vendedores_activos: number;
  entidades: number;
  mrr_nuevo: number;
  mrr_perdido: number;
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
  };
}

const ticketDe = (v: VendedorPlan, s: SupuestosPlan) => v.ticket_mensual ?? s.ticket_mensual;
const costoDe = (v: VendedorPlan, s: SupuestosPlan) => v.costo ?? s.costo_vendedor;

/** Entidades que gana el equipo en un mes (sirve para meses fuera del año, al calcular oportunidades por abrir). */
function entidadesMes(plan: PlanVentas, mes: string): number {
  return plan.vendedores.reduce((a, v) => a + v.entidades_mes * capacidad(v, mes), 0);
}

/** Calcula el año completo, mes a mes, por vendedor y para el equipo. */
export function proyectar(entrada: PlanVentas): ResultadoPlan {
  const s = limpiarSupuestos(entrada.supuestos);
  const plan: PlanVentas = {
    anio: entrada.anio,
    supuestos: s,
    vendedores: entrada.vendedores.map((v, i) => limpiarVendedor(v, entrada.anio, i)),
  };
  const enero = `${plan.anio}-01-01`;
  const retiro = s.retiro_mensual / 100;
  const pctComision = s.comision / 100;
  const acumulado: Record<string, number> = {};
  const metaAcum: Record<string, number> = {};
  let mrr = s.mrr_inicial;
  const meses: MesPlan[] = [];

  for (let i = 0; i < 12; i++) {
    const mes = sumarMeses(enero, i);
    const por: Record<string, MesVendedor> = {};
    let entidades = 0;
    let mrrNuevo = 0;
    let impl = 0;
    let costo = 0;
    let comisiones = 0;
    let activos = 0;
    for (const v of plan.vendedores) {
      const cap = capacidad(v, mes);
      const dentro = mesesEntre(v.desde, mes) >= 0 && !(v.hasta && mesesEntre(v.hasta, mes) > 0);
      const e = v.entidades_mes * cap;
      acumulado[v.id] = (acumulado[v.id] ?? 0) + e;
      const metaHasta = Math.round(acumulado[v.id] + 1e-9);
      const meta = metaHasta - (metaAcum[v.id] ?? 0);
      metaAcum[v.id] = metaHasta;
      const t = ticketDe(v, s);
      const fila: MesVendedor = {
        entidades: e,
        meta_entidades: meta,
        mrr_nuevo: e * t,
        implementacion: e * s.ticket_implementacion,
        activo: dentro,
        capacidad: cap,
      };
      por[v.id] = fila;
      entidades += e;
      mrrNuevo += fila.mrr_nuevo;
      impl += fila.implementacion;
      if (dentro) {
        activos++;
        costo += costoDe(v, s);
      }
      comisiones += (fila.implementacion + 12 * fila.mrr_nuevo) * pctComision;
    }
    const perdido = mrr * retiro;
    mrr = mrr - perdido + mrrNuevo;
    const objetivo = entidadesMes(plan, sumarMeses(mes, Math.round(s.ciclo_meses)));
    meses.push({
      mes,
      vendedores_activos: activos,
      entidades,
      mrr_nuevo: mrrNuevo,
      mrr_perdido: perdido,
      mrr,
      implementacion: impl,
      ingreso: mrr + impl,
      costo_equipo: costo,
      comisiones,
      oportunidades_abrir: objetivo / (s.conversion / 100),
      por_vendedor: por,
    });
  }

  const vendedores: ResumenVendedor[] = plan.vendedores.map((v) => {
    const filas = meses.map((m) => m.por_vendedor[v.id]);
    const ent = filas.reduce((a, f) => a + f.entidades, 0);
    const nuevo = filas.reduce((a, f) => a + f.mrr_nuevo, 0);
    const impl = filas.reduce((a, f) => a + f.implementacion, 0);
    const valor = impl + 12 * nuevo;
    const comisiones = valor * pctComision;
    const costo = filas.filter((f) => f.activo).length * costoDe(v, s) + comisiones;
    return {
      id: v.id,
      entidades: ent,
      meta_entidades: filas.reduce((a, f) => a + f.meta_entidades, 0),
      mrr_nuevo: nuevo,
      valor_primer_anio: valor,
      costo,
      comisiones,
      retorno: costo > 0 ? valor / costo : null,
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
    },
  };
}

export interface MetaMensual {
  perfil_id: string;
  mes: string;
  valor_mensual: number;
  ganadas: number;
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
      if (!f || !f.activo) return;
      const clave = `${v.perfil_id}|${m.mes}`;
      const prev = porClave.get(clave) ?? { perfil_id: v.perfil_id, mes: m.mes, valor_mensual: 0, ganadas: 0 };
      prev.valor_mensual += f.meta_entidades * ticketDe(v, s);
      prev.ganadas += f.meta_entidades;
      porClave.set(clave, prev);
    });
  }
  return [...porClave.values()].map((x) => ({ ...x, valor_mensual: Math.round(x.valor_mensual) }));
}

/** Datos mínimos de una oportunidad para medir el histórico. */
export interface OportunidadHistorica {
  etapa: string;
  valor_mensual: number;
  valor_primer_anio?: number | null;
  responsable_id: string | null;
  creado_en: string;
  etapa_desde: string;
  tipo?: string | null;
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
  /** Valor mensual de todas las ganadas (clientes activos, aproximado). */
  mrr_actual: number;
  /** Entidades ganadas al mes por vendedor con ventas en el periodo. */
  ganadas_mes_vendedor: number | null;
  meses: number;
}

/**
 * Mide el embudo de los últimos «meses» meses (por defecto 12): conversión, valor promedio, ciclo de venta y
 * entidades ganadas por vendedor. Solo cuenta oportunidades nuevas (no renovaciones ni ampliaciones).
 */
export function medirHistorico(ops: OportunidadHistorica[], hoyIso: string, meses = 12): Historico {
  const corte = new Date(hoyIso);
  corte.setMonth(corte.getMonth() - meses);
  const nuevas = ops.filter((o) => !o.tipo || o.tipo === "nueva");
  const cerradas = nuevas.filter((o) => (o.etapa === "ganada" || o.etapa === "perdida") && new Date(o.etapa_desde) >= corte);
  const ganadas = cerradas.filter((o) => o.etapa === "ganada");
  const perdidas = cerradas.length - ganadas.length;
  const prom = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const ticket = prom(ganadas.map((o) => Number(o.valor_mensual) || 0));
  const impl = prom(
    ganadas
      .filter((o) => o.valor_primer_anio != null)
      .map((o) => Math.max(0, Number(o.valor_primer_anio) - 12 * (Number(o.valor_mensual) || 0))),
  );
  const ciclo = prom(ganadas.map((o) => (new Date(o.etapa_desde).getTime() - new Date(o.creado_en).getTime()) / (86400000 * 30.4)));
  const vendedores = new Set(ganadas.map((o) => o.responsable_id ?? "sin"));
  return {
    ganadas: ganadas.length,
    perdidas,
    conversion: cerradas.length >= 5 ? (ganadas.length / cerradas.length) * 100 : null,
    ticket_mensual: ticket,
    ticket_implementacion: impl,
    ciclo_meses: ciclo === null ? null : Math.max(0, ciclo),
    mrr_actual: ops.filter((o) => o.etapa === "ganada").reduce((a, o) => a + (Number(o.valor_mensual) || 0), 0),
    ganadas_mes_vendedor: ganadas.length && vendedores.size ? ganadas.length / vendedores.size / meses : null,
    meses,
  };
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
