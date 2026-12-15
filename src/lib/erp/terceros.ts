/** Terceros del ERP. Los clientes del CRM se leen de su entidad (sin copiar datos); ver docs/erp.md. */
export type TipoDocumento = "nit" | "cc" | "ce" | "pasaporte" | "nit_extranjero";
export type TipoPersona = "juridica" | "natural";

export interface Tercero {
  id: string;
  entidad_id: string | null;
  origen: "crm" | "propio";
  nombre: string;
  tipo_documento: TipoDocumento;
  numero_documento: string;
  dv: number | null;
  municipio_codigo: string | null;
  ciudad: string;
  departamento: string;
  tipo_persona: TipoPersona;
  es_cliente: boolean;
  es_proveedor: boolean;
  es_empleado: boolean;
  responsable_iva: boolean;
  responsabilidades: string[];
  correo_facturacion: string;
  telefono: string;
  direccion: string;
  activo: boolean;
  notas: string;
}

export const TIPOS_DOCUMENTO: Record<TipoDocumento, string> = {
  nit: "NIT",
  cc: "Cédula de ciudadanía",
  ce: "Cédula de extranjería",
  pasaporte: "Pasaporte",
  nit_extranjero: "NIT de otro país",
};

export const TIPOS_PERSONA: Record<TipoPersona, string> = { juridica: "Persona jurídica", natural: "Persona natural" };

/** Responsabilidades del RUT (casilla 53) que pide la factura electrónica. Igual a responsabilidades_rut_validas(). */
export const RESPONSABILIDADES: { codigo: string; nombre: string }[] = [
  { codigo: "O-13", nombre: "Gran contribuyente" },
  { codigo: "O-15", nombre: "Autorretenedor" },
  { codigo: "O-23", nombre: "Agente de retención IVA" },
  { codigo: "O-47", nombre: "Régimen simple de tributación" },
  { codigo: "R-99-PN", nombre: "No aplica / otros" },
];

/** Roles del tercero en texto corto: «Cliente · Proveedor». */
export function rolesTercero(t: Pick<Tercero, "es_cliente" | "es_proveedor" | "es_empleado">): string {
  return [t.es_cliente && "Cliente", t.es_proveedor && "Proveedor", t.es_empleado && "Empleado"].filter(Boolean).join(" · ");
}

/** Documento para mostrar: 900.123.456-8 o CC 1.234.567. */
export function documentoLegible(t: Pick<Tercero, "tipo_documento" | "numero_documento" | "dv">): string {
  const n = t.numero_documento;
  if (!n) return "";
  const puntos = /^\d+$/.test(n) ? n.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : n;
  if (t.tipo_documento === "nit") return t.dv === null || t.dv === undefined ? puntos : `${puntos}-${t.dv}`;
  return `${t.tipo_documento.toUpperCase().replace("_", " ")} ${puntos}`;
}
