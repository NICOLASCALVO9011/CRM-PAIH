import type { Etapa } from "./types";

export interface PlantillaCorreo {
  id: string;
  nombre: string;
  etapa: Etapa | null;
  asunto: string;
  cuerpo: string;
  activa: boolean;
  orden: number;
}

/** Variables que se pueden usar en una plantilla, con su explicación. */
export const VARIABLES: [string, string][] = [
  ["gerente", "Nombre del gerente (o del contacto elegido)"],
  ["gerente_cargo", "Cargo del contacto"],
  ["entidad", "Nombre de la entidad"],
  ["ciudad", "Municipio de la entidad"],
  ["comercial", "Su nombre"],
  ["comercial_cargo", "Su cargo"],
  ["propuesta", "Número de la última propuesta"],
  ["valor_mensual", "Valor mensual de la propuesta"],
  ["vigencia", "Fecha hasta la que está vigente"],
  ["enlace_propuesta", "Enlace para ver y aceptar la propuesta en línea (créelo en la propuesta)"],
];

/** Reemplaza {{variable}} por su valor; las que no tienen dato quedan como [variable] para completarlas a mano. */
export function llenar(texto: string, datos: Record<string, string>) {
  return texto.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => (datos[k]?.trim() ? datos[k].trim() : `[${k}]`));
}

/** Enlace mailto: con destinatario, asunto y cuerpo. */
export function enlaceCorreo(para: string, asunto: string, cuerpo: string) {
  return `mailto:${encodeURIComponent(para)}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
}
