/**
 * Tesorería y cartera del ERP. Mismas reglas que 20270415000000_erp_tesoreria.sql (saldo_cuenta, cartera_facturas,
 * cerrar_conciliacion) para poder llevarlas a otro motor; el flujo de caja se calcula solo aquí. Ver docs/erp.md.
 */
export type TipoMovimiento = "ingreso" | "egreso";
export type TipoCuenta = "banco" | "billetera" | "caja";
export type Edad = "al_dia" | "1_30" | "31_60" | "61_90" | "mas_90" | "pagada";

export interface CuentaTesoreria {
  id: string;
  nombre: string;
  tipo: TipoCuenta;
  entidad_financiera: string;
  numero: string;
  cuenta_contable: string | null;
  saldo_inicial: number;
  fecha_saldo_inicial: string;
  activa: boolean;
  orden: number;
  notas: string;
  // De la vista tesoreria_saldos
  cuenta_contable_nombre?: string | null;
  saldo?: number;
  ingresos_mes?: number;
  egresos_mes?: number;
  sin_conciliar?: number;
  ultimo_mes_conciliado?: string | null;
}

export interface Movimiento {
  id: string;
  cuenta_id: string;
  fecha: string;
  tipo: TipoMovimiento;
  categoria: string;
  valor: number;
  tercero_id: string | null;
  factura_id: string | null;
  retencion: number;
  descripcion: string;
  referencia: string;
  traslado_id: string | null;
  conciliado: boolean;
  conciliado_en: string | null;
  // De la vista tesoreria_movimientos_lista
  cuenta?: string;
  tercero?: string | null;
  factura_numero?: string;
  creado_por_nombre?: string | null;
  cerrado?: boolean;
}

export interface FacturaCartera {
  id: string;
  tipo: "factura" | "cuenta_cobro";
  tercero_id: string;
  contrato_id: string | null;
  concepto: string;
  periodo: string | null;
  cuota: number;
  fecha_emision: string;
  fecha_vencimiento: string;
  total: number;
  numero_completo: string;
  cliente: string;
  correo_facturacion: string;
  entidad_id: string | null;
  pagado: number;
  retenido: number;
  saldo: number;
  ultimo_pago: string | null;
  dias_vencida: number;
  edad: Edad;
}

export interface Conciliacion {
  id: string;
  cuenta_id: string;
  periodo: string;
  saldo_extracto: number | null;
  saldo_libros: number | null;
  pendientes: number | null;
  cerrada: boolean;
  cerrada_en: string | null;
  notas: string;
}

export const TIPOS_CUENTA: Record<TipoCuenta, string> = { banco: "Banco", billetera: "Billetera digital", caja: "Caja (efectivo)" };

/** Igual que categorias_tesoreria() en la base. «recaudo» y «traslado» se registran desde su propia pantalla. */
export const CATEGORIAS: Record<TipoMovimiento, Record<string, string>> = {
  ingreso: {
    recaudo: "Pago de factura",
    aporte: "Aporte del dueño",
    prestamo: "Préstamo recibido",
    rendimientos: "Rendimientos e intereses",
    traslado: "Traslado entre cuentas",
    otro_ingreso: "Otro ingreso",
  },
  egreso: {
    proveedores: "Proveedores",
    licencias: "Licencias y nube (Power BI, etc.)",
    nomina: "Nómina y honorarios",
    impuestos: "Impuestos",
    gastos_bancarios: "Gastos bancarios y 4×1000",
    arriendo_servicios: "Arriendo y servicios",
    retiro: "Retiro del dueño",
    prestamo_pago: "Pago de préstamo",
    traslado: "Traslado entre cuentas",
    otro_egreso: "Otro egreso",
  },
};

export const nombreCategoria = (tipo: TipoMovimiento, c: string) => CATEGORIAS[tipo][c] ?? c;

export const EDADES: Record<Edad, { titulo: string; pill: string }> = {
  al_dia: { titulo: "Al día", pill: "enviada" },
  "1_30": { titulo: "1 a 30 días", pill: "pendiente" },
  "31_60": { titulo: "31 a 60 días", pill: "pendiente" },
  "61_90": { titulo: "61 a 90 días", pill: "rechazada" },
  mas_90: { titulo: "Más de 90 días", pill: "rechazada" },
  pagada: { titulo: "Pagada", pill: "aprobada" },
};

/** Edad de la cartera según días desde el vencimiento (igual que la vista cartera_facturas). */
export function edadCartera(saldo: number, vence: string, hoy = hoyISO()): Edad {
  if (saldo <= 0) return "pagada";
  const dias = diasEntre(vence, hoy);
  if (dias <= 0) return "al_dia";
  if (dias <= 30) return "1_30";
  if (dias <= 60) return "31_60";
  if (dias <= 90) return "61_90";
  return "mas_90";
}

/** Valor con signo: los egresos restan. */
export const conSigno = (m: Pick<Movimiento, "tipo" | "valor">) => (m.tipo === "ingreso" ? Number(m.valor) : -Number(m.valor));

/**
 * Conciliación de un mes: lo que el extracto debería decir = saldo en libros al cierre − movimientos que aún no
 * aparecen en el extracto. Diferencia 0 = cuadra (igual que cerrar_conciliacion en la base).
 */
export function cuadreConciliacion(saldoLibros: number, sinMarcar: Pick<Movimiento, "tipo" | "valor">[], saldoExtracto: number | null) {
  const pendientes = sinMarcar.reduce((s, m) => s + conSigno(m), 0);
  const esperado = saldoLibros - pendientes;
  return { pendientes, esperado, diferencia: saldoExtracto == null ? null : Math.round((saldoExtracto - esperado) * 100) / 100 };
}

export interface MesFlujo {
  mes: string; // YYYY-MM-01
  real: boolean;
  ingresos: number;
  egresos: number;
  neto: number;
  saldoFinal: number;
}

export interface ContratoFlujo {
  valor_mensual: number;
  iva_porcentaje: number;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  estado: string;
}

/**
 * Flujo de caja: meses pasados con lo real (sin traslados entre cuentas propias) y meses futuros estimados.
 * - Saldo: suma de los saldos de hoy de las cuentas activas; hacia atrás se resta lo que pasó cada mes.
 * - Ingresos esperados: este mes, el saldo de cartera; después, la mensualidad con IVA de los contratos activos vigentes.
 * - Egresos esperados: promedio de los últimos tres meses completos.
 */
export function flujoCaja(args: {
  movimientos: Pick<Movimiento, "fecha" | "tipo" | "valor" | "categoria">[];
  saldoHoy: number;
  carteraPendiente: number;
  contratos: ContratoFlujo[];
  mesesAtras?: number;
  mesesAdelante?: number;
  hoy?: string;
}): MesFlujo[] {
  const { movimientos, saldoHoy, carteraPendiente, contratos } = args;
  const atras = args.mesesAtras ?? 6;
  const adelante = args.mesesAdelante ?? 3;
  const actual = inicioMesDe(args.hoy ?? hoyISO());
  const reales = movimientos.filter((m) => m.categoria !== "traslado" && m.fecha <= (args.hoy ?? hoyISO()));
  const sumaMes = (mes: string, tipo: TipoMovimiento) =>
    reales.filter((m) => m.tipo === tipo && inicioMesDe(m.fecha) === mes).reduce((s, m) => s + Number(m.valor), 0);

  const pasados: MesFlujo[] = [];
  let saldo = saldoHoy;
  for (let i = 0; i <= atras; i++) {
    const mes = sumarMeses(actual, -i);
    const ingresos = sumaMes(mes, "ingreso");
    const egresos = sumaMes(mes, "egreso");
    pasados.unshift({ mes, real: true, ingresos, egresos, neto: ingresos - egresos, saldoFinal: saldo });
    saldo -= ingresos - egresos;
  }
  const completos = [1, 2, 3].map((i) => sumaMes(sumarMeses(actual, -i), "egreso"));
  const egresoPromedio = Math.round(completos.reduce((a, b) => a + b, 0) / completos.length);

  const futuros: MesFlujo[] = [];
  saldo = saldoHoy;
  for (let i = 0; i < adelante; i++) {
    const mes = sumarMeses(actual, i);
    // El mes en curso ya tiene ingresos y egresos reales: se proyecta lo que falta.
    const ingresos = i === 0 ? carteraPendiente : ingresoContratos(contratos, mes);
    const egresos = i === 0 ? Math.max(egresoPromedio - sumaMes(mes, "egreso"), 0) : egresoPromedio;
    saldo += ingresos - egresos;
    futuros.push({ mes, real: false, ingresos, egresos, neto: ingresos - egresos, saldoFinal: saldo });
  }
  return [...pasados, ...futuros];
}

function ingresoContratos(contratos: ContratoFlujo[], mes: string) {
  return contratos
    .filter((c) => c.estado === "activo" && c.fecha_inicio && inicioMesDe(c.fecha_inicio) <= mes && (!c.fecha_fin || c.fecha_fin >= mes))
    .reduce((s, c) => s + Math.round(Number(c.valor_mensual) * (1 + Number(c.iva_porcentaje) / 100)), 0);
}

export const hoyISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const inicioMesDe = (iso: string) => iso.slice(0, 7) + "-01";
export function sumarMeses(mes: string, n: number) {
  const [a, m] = mes.split("-").map(Number);
  const t = a * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}-01`;
}
export function finMes(mes: string) {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${mes.slice(0, 7)}-${String(d).padStart(2, "0")}`;
}
export function diasEntre(desde: string, hasta: string) {
  return Math.round((Date.parse(hasta + "T00:00:00Z") - Date.parse(desde + "T00:00:00Z")) / 86400000);
}
