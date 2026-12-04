/**
 * Detecta entidades que probablemente son la misma aunque estén escritas distinto:
 * «Clínica San José S.A.S.» y «CLINICA SAN JOSE», o «ESE Hospital Departamental» y «Hospital Departamental E.S.E.».
 */

// Palabras que no distinguen una entidad de otra.
const VACIAS = new Set([
  "clinica", "hospital", "ese", "e.s.e", "ips", "i.p.s", "sas", "s.a.s", "sa", "s.a", "ltda", "limitada", "de", "del", "la", "las", "el", "los",
  "y", "e", "nivel", "empresa", "social", "estado", "del estado", "centro", "medico", "medica", "salud", "institucion", "prestadora", "servicios",
  "fundacion", "corporacion", "unidad", "sede", "nit",
]);

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Palabras que identifican la entidad, sin tildes, mayúsculas, signos ni palabras genéricas. */
export function palabrasClave(nombre: string): string[] {
  const t = sinTildes(nombre.toLowerCase())
    .replace(/\b([a-z])\.(?=[a-z]\.)/g, "$1") // S.A.S. → sas
    .replace(/[^a-z0-9ñ ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const utiles = t.filter((p) => !VACIAS.has(p));
  return utiles.length ? utiles : t;
}

function distancia(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** Similitud de 0 a 1 entre dos nombres de entidad. */
export function similitud(a: string, b: string): number {
  const pa = palabrasClave(a);
  const pb = palabrasClave(b);
  if (!pa.length || !pb.length) return 0;
  const ja = pa.join(" ");
  const jb = pb.join(" ");
  if (ja === jb) return 1;
  const sa = new Set(pa);
  const sb = new Set(pb);
  const comunes = [...sa].filter((p) => sb.has(p)).length;
  const jaccard = comunes / new Set([...sa, ...sb]).size;
  // Una contenida en la otra («San Rafael» y «San Rafael de Pasto»).
  const contenida = comunes === Math.min(sa.size, sb.size) && comunes >= 2 ? 0.9 : 0;
  const lev = 1 - distancia(ja, jb) / Math.max(ja.length, jb.length);
  return Math.max(jaccard, contenida, lev);
}

export interface EntidadParecida {
  id: string;
  nombre: string;
  municipio_codigo?: string | null;
  ciudad?: string;
  nit?: string;
}

/** Si las dos tienen municipio (o ciudad escrita), deben coincidir. */
const mismoLugar = (a: EntidadParecida, b: EntidadParecida) => {
  if (a.municipio_codigo && b.municipio_codigo) return a.municipio_codigo === b.municipio_codigo;
  const ca = sinTildes((a.ciudad ?? "").toLowerCase()).trim();
  const cb = sinTildes((b.ciudad ?? "").toLowerCase()).trim();
  return !ca || !cb || ca === cb;
};

/** La entidad existente más parecida (umbral 0,85), si la hay. Si las dos tienen municipio, debe ser el mismo. */
export function masParecida<T extends EntidadParecida>(nombre: string, municipio: string | null | undefined, lista: T[], excluir?: string, ciudad?: string): T | null {
  let mejor: T | null = null;
  let puntaje = 0.85;
  for (const e of lista) {
    if (e.id === excluir) continue;
    if (!mismoLugar({ id: "", nombre, municipio_codigo: municipio, ciudad }, e)) continue;
    const s = similitud(nombre, e.nombre);
    if (s >= puntaje) {
      puntaje = s;
      mejor = e;
    }
  }
  return mejor;
}

/** Parejas de entidades del CRM que parecen la misma (mismo NIT, o nombre muy parecido en el mismo municipio). */
export function parejasDuplicadas<T extends EntidadParecida>(lista: T[]): { a: T; b: T; motivo: string }[] {
  const out: { a: T; b: T; motivo: string }[] = [];
  const porNit = new Map<string, T>();
  const vistas = new Set<string>();
  for (const e of lista) {
    const base = (e.nit ?? "").split("-")[0];
    if (base) {
      const otra = porNit.get(base);
      if (otra) {
        out.push({ a: otra, b: e, motivo: `Mismo NIT ${base}` });
        vistas.add(otra.id + e.id);
      } else porNit.set(base, e);
    }
  }
  for (let i = 0; i < lista.length; i++) {
    for (let j = i + 1; j < lista.length; j++) {
      const a = lista[i];
      const b = lista[j];
      if (vistas.has(a.id + b.id) || vistas.has(b.id + a.id)) continue;
      if (!mismoLugar(a, b)) continue;
      const na = (a.nit ?? "").split("-")[0];
      const nb = (b.nit ?? "").split("-")[0];
      if (na && nb && na !== nb) continue;
      const s = similitud(a.nombre, b.nombre);
      if (s >= 0.85) out.push({ a, b, motivo: s === 1 ? "Nombre casi igual" : `Nombre parecido (${Math.round(s * 100)} %)` });
    }
  }
  return out;
}
