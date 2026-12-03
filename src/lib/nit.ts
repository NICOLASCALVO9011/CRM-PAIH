/**
 * Dígito de verificación del NIT según la DIAN.
 * Pesos 3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71 aplicados de derecha a izquierda;
 * r = suma mod 11; DV = 11 - r si r > 1, si no r.
 */
const PESOS = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];

/** Deja solo los dígitos del NIT, sin el dígito de verificación (lo que va después del guion). */
export function baseNit(nit: string | number | null | undefined): string {
  const t = String(nit ?? "").trim();
  if (!t) return "";
  const sinDv = t.includes("-") ? t.slice(0, t.indexOf("-")) : t;
  return sinDv.replace(/[.\s,]/g, "");
}

/** Dígito de verificación, o null si el NIT no es válido (vacío, con letras o de más de 15 dígitos). */
export function dvNit(base: string): number | null {
  if (!/^\d{1,15}$/.test(base)) return null;
  const digitos = base.split("").reverse();
  const suma = digitos.reduce((s, d, i) => s + Number(d) * PESOS[i], 0);
  const r = suma % 11;
  return r > 1 ? 11 - r : r;
}

/** NIT completo como se guarda en el CRM: 900123456-8. Devuelve "" si está vacío y null si no es válido. */
export function nitCompleto(nit: string | number | null | undefined): string | null {
  const b = baseNit(nit);
  if (!b) return "";
  const dv = dvNit(b);
  return dv === null ? null : `${b}-${dv}`;
}

/** Muestra el NIT con puntos de miles: 900.123.456-8. */
export function nitLegible(nit: string | null | undefined): string {
  const b = baseNit(nit);
  if (!b) return "";
  const dv = dvNit(b);
  const conPuntos = /^\d+$/.test(b) ? b.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : b;
  return dv === null ? String(nit) : `${conPuntos}-${dv}`;
}
