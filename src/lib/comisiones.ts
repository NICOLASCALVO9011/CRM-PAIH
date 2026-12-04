/** Comisiones de los comerciales: configuración y filas de la liquidación (ver 20270101000000_comisiones.sql). */
import { useSession } from "./session";

/**
 * Quién ve y maneja las comisiones: hoy el director comercial y el administrador (los comerciales no).
 * Es el único punto a cambiar cuando haya permisos por rol (en la base: puede_ver_comisiones()).
 */
export function usePuedeVerComisiones() {
  return useSession().puede("comisiones");
}
export type TipoVenta = "nueva" | "ampliacion" | "renovacion";

export interface ConfigComisiones {
  pct_implementacion: number;
  pct_anio_nueva: number;
  mensualidades_nueva: number;
  pct_anio_ampliacion: number;
  mensualidades_ampliacion: number;
  pct_anio_renovacion: number;
  mensualidades_renovacion: number;
  bono_meta_pct: number;
  exigir_pago: boolean;
  /** AAAA-MM-DD: lo ganado antes no genera comisión. */
  desde: string;
}

export const TIPOS_VENTA: Record<TipoVenta, string> = {
  nueva: "Venta nueva",
  ampliacion: "Ampliación (módulos)",
  renovacion: "Renovación anual",
};

export type EstadoComision = "pagada" | "a_pagar" | "falta_pago";

export const ESTADO_COMISION: Record<EstadoComision, string> = {
  pagada: "Liquidada",
  a_pagar: "A pagar",
  falta_pago: "Falta el pago del cliente",
};

export interface FilaComision {
  estado: EstadoComision;
  oportunidad_id: string | null;
  perfil_id: string | null;
  entidad: string;
  titulo: string;
  tipo: TipoVenta;
  ganada_en: string;
  pago_recibido: string | null;
  valor_mensual: number;
  valor_implementacion: number;
  comision_implementacion: number;
  comision_suscripcion: number;
  bono: number;
  total: number;
  detalle: string;
}

export interface Liquidacion {
  mes: string;
  configuracion: ConfigComisiones;
  cerrada_por: string | null;
  cerrada_en: string;
}
