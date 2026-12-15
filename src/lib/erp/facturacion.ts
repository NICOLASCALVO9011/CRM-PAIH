/**
 * Facturación del ERP. Mismos cálculos que 20270330000000_erp_facturacion.sql (factura_items, generar_facturas),
 * para poder llevarlos a otro motor. Ver docs/erp.md.
 */
export type ModoEmision = "dian_gratuita" | "cuenta_cobro" | "alegra";
export type EstadoContrato = "borrador" | "activo" | "suspendido" | "terminado";
export type EstadoFactura = "borrador" | "emitida" | "anulada";

export interface Emisor {
  tipo_persona: "natural" | "juridica";
  nombre: string;
  tipo_documento: "nit" | "cc" | "ce";
  numero_documento: string;
  dv: number | null;
  responsable_iva: boolean;
  responsabilidades: string[];
  direccion: string;
  municipio_codigo: string | null;
  correo: string;
  telefono: string;
  modo_emision: ModoEmision;
  prefijo: string;
  resolucion_numero: string;
  resolucion_fecha: string | null;
  rango_desde: number | null;
  rango_hasta: number | null;
  resolucion_vence: string | null;
  dia_facturacion: number;
  dias_vencimiento: number;
  iva_porcentaje: number;
  facturacion_automatica: boolean;
  nota_pie: string;
}

export interface Contrato {
  id: string;
  tercero_id: string;
  oportunidad_id: string | null;
  concepto: string;
  valor_mensual: number;
  valor_implementacion: number;
  cuotas_implementacion: number;
  iva_porcentaje: number;
  fecha_inicio: string | null;
  meses: number;
  estado: EstadoContrato;
  notas: string;
  cliente: string;
  numero_documento: string;
  dv: number | null;
  entidad_id: string | null;
  fecha_fin: string | null;
  facturas_emitidas: number;
}

export interface Factura {
  id: string;
  tipo: "factura" | "cuenta_cobro";
  tercero_id: string;
  contrato_id: string | null;
  concepto: "mensualidad" | "implementacion" | "otro";
  periodo: string | null;
  cuota: number;
  fecha_emision: string;
  fecha_vencimiento: string;
  subtotal: number;
  iva: number;
  total: number;
  estado: EstadoFactura;
  prefijo: string;
  numero: string;
  numero_completo: string;
  cufe: string;
  pdf_ruta: string;
  anulada_motivo: string;
  nota_credito: string;
  notas: string;
  cliente: string;
  tipo_documento: string;
  numero_documento: string;
  dv: number | null;
  correo_facturacion: string;
  direccion: string;
  ciudad: string;
  departamento: string;
  tipo_persona: string;
  responsable_iva: boolean;
}

export interface ItemFactura {
  id?: string;
  orden: number;
  descripcion: string;
  cantidad: number;
  valor_unitario: number;
  iva_porcentaje: number;
  subtotal?: number;
  iva?: number;
}

export const MODOS_EMISION: Record<ModoEmision, { titulo: string; ayuda: string }> = {
  dian_gratuita: {
    titulo: "Factura electrónica en el portal gratuito de la DIAN",
    ayuda: "El ERP prepara cada factura; usted la emite en el portal de la DIAN y registra aquí el número, el CUFE y el PDF.",
  },
  cuenta_cobro: {
    titulo: "Cuenta de cobro (no obligado a facturar)",
    ayuda: "El ERP numera la cuenta de cobro sola. Úsela solo si su contador confirmó que no está obligado a facturar electrónicamente.",
  },
  alegra: {
    titulo: "Alegra por API (más adelante)",
    ayuda: "Emisión automática. Se activa cuando tenga la cuenta de Alegra y su token; mientras tanto funciona como el portal de la DIAN.",
  },
};

export const ESTADOS_CONTRATO: Record<EstadoContrato, string> = {
  borrador: "Por revisar",
  activo: "Activo",
  suspendido: "Suspendido",
  terminado: "Terminado",
};

export const ESTADOS_FACTURA: Record<EstadoFactura, string> = { borrador: "Por emitir", emitida: "Emitida", anulada: "Anulada" };

/** Línea: subtotal = cantidad × valor redondeado al peso; IVA sobre el subtotal, redondeado al peso. */
export function totalesItem(it: Pick<ItemFactura, "cantidad" | "valor_unitario" | "iva_porcentaje">) {
  const subtotal = Math.round(it.cantidad * it.valor_unitario);
  const iva = Math.round((subtotal * it.iva_porcentaje) / 100);
  return { subtotal, iva };
}

export function totalesFactura(items: Pick<ItemFactura, "cantidad" | "valor_unitario" | "iva_porcentaje">[]) {
  return items.reduce(
    (t, it) => {
      const r = totalesItem(it);
      return { subtotal: t.subtotal + r.subtotal, iva: t.iva + r.iva, total: t.total + r.subtotal + r.iva };
    },
    { subtotal: 0, iva: 0, total: 0 },
  );
}

/** Cuotas de implementación: iguales, y la última absorbe el redondeo para sumar exacto. */
export function cuotasImplementacion(valor: number, cuotas: number): number[] {
  const base = Math.round(valor / cuotas);
  return Array.from({ length: cuotas }, (_, i) => (i < cuotas - 1 ? base : valor - base * (cuotas - 1)));
}

/** El CUFE de la DIAN son 96 caracteres hexadecimales (SHA-384). */
export const cufeValido = (c: string) => /^[0-9a-f]{96}$/.test(c.trim().toLowerCase());

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** «2027-03-01» → «marzo de 2027». */
export function nombreMes(iso: string | null | undefined): string {
  if (!iso) return "";
  const [a, m] = iso.split("-").map(Number);
  return `${MESES[m - 1]} de ${a}`;
}

/** Primer día del mes de una fecha ISO: «2027-03-15» → «2027-03-01». */
export const inicioMes = (iso: string) => iso.slice(0, 7) + "-01";

/** Mes actual en Bogotá como «2027-03-01». */
export function mesActual(): string {
  const f = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Bogota" }));
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}-01`;
}
