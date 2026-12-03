// Validaciones de calidad de datos que comparten los formularios y el importador.

export const CORREO = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

export const correoValido = (c: string) => !c.trim() || CORREO.test(c.trim());

/**
 * Teléfono colombiano: desde 2021 todos tienen 10 dígitos (celulares 3xx y fijos 60x).
 * Acepta +57, espacios, guiones y paréntesis. Devuelve el número con formato
 * «300 123 4567», "" si está vacío, o null si no es válido.
 */
export function telefonoNormalizado(t: string): string | null {
  const s = t.trim();
  if (!s) return "";
  let d = s.replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("57")) d = d.slice(2);
  if (d.length !== 10 || !/^(3|60)/.test(d)) return null;
  return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
}

/** Nombre propio con espacios limpios: «  clínica  los andes » → «clínica los andes». */
export const limpiar = (s: string) => s.replace(/\s+/g, " ").trim();
