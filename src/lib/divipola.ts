// Departamentos y municipios de Colombia con los códigos DIVIPOLA del DANE
// (1.122 municipios, incluidas las áreas no municipalizadas). Los datos están en
// src/data/divipola.json como pares [código, nombre]; fuente y licencia en src/data/LEEME.md.
import datos from "../data/divipola.json";

export type Departamento = { codigo: string; nombre: string };
export type Municipio = { codigo: string; nombre: string; departamento: string; codigoDepartamento: string };

export const DEPARTAMENTOS: Departamento[] = (datos.d as [string, string][])
  .map(([codigo, nombre]) => ({ codigo, nombre }))
  .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

const nombreDepto = new Map(DEPARTAMENTOS.map((d) => [d.codigo, d.nombre]));

export const MUNICIPIOS: Municipio[] = (datos.m as [string, string][]).map(([codigo, nombre]) => ({
  codigo,
  nombre,
  codigoDepartamento: codigo.slice(0, 2),
  departamento: nombreDepto.get(codigo.slice(0, 2)) ?? "",
}));

const porCodigoMap = new Map(MUNICIPIOS.map((m) => [m.codigo, m]));

/** Texto sin tildes, mayúsculas, puntuación ni espacios repetidos, para comparar nombres. */
export const normalizar = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Municipios de un departamento, en orden alfabético. */
export function municipiosDe(codigoDepartamento: string): Municipio[] {
  return MUNICIPIOS.filter((m) => m.codigoDepartamento === codigoDepartamento).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

export const municipioPorCodigo = (codigo: string | null | undefined) => (codigo ? porCodigoMap.get(codigo) ?? null : null);

// Nombres de uso común que difieren del nombre oficial.
const ALIAS_DEPTO: Record<string, string> = {
  bogota: "11",
  "bogota d c": "11",
  "bogota dc": "11",
  "distrito capital": "11",
  "san andres": "88",
  "san andres y providencia": "88",
  "san andres providencia y santa catalina": "88",
  "archipielago de san andres": "88",
  "valle": "76",
  "norte santander": "54",
  guajira: "44",
};
const ALIAS_MUNI: Record<string, string> = {
  bogota: "11001",
  "bogota d c": "11001",
  "bogota dc": "11001",
  cali: "76001",
  cucuta: "54001",
  cartagena: "13001",
  tumaco: "52835",
  "santa fe de antioquia": "05042",
  mompox: "13468",
  mompos: "13468",
  "el carmen de bolivar": "13244",
};

const deptoPorNombre = new Map(DEPARTAMENTOS.map((d) => [normalizar(d.nombre), d.codigo]));

/** Código del departamento a partir de su nombre (acepta variantes como «Bogotá D.C.» o «Valle»). */
export function buscarDepartamento(nombre: string): Departamento | null {
  const n = normalizar(nombre);
  if (!n) return null;
  const codigo = deptoPorNombre.get(n) ?? ALIAS_DEPTO[n] ?? (/^\d{1,2}$/.test(n) ? n.padStart(2, "0") : undefined);
  return codigo && nombreDepto.has(codigo) ? { codigo, nombre: nombreDepto.get(codigo)! } : null;
}

/**
 * Municipios que coinciden con un nombre. Si se da el departamento, busca solo en él.
 * Devuelve varios cuando el nombre se repite (por ejemplo «San Andrés» o «Nariño»).
 */
export function buscarMunicipio(nombre: string, codigoDepartamento?: string): Municipio[] {
  const n = normalizar(nombre);
  if (!n) return [];
  if (/^\d{5}$/.test(n)) {
    const m = porCodigoMap.get(n);
    return m && (!codigoDepartamento || m.codigoDepartamento === codigoDepartamento) ? [m] : [];
  }
  const lista = codigoDepartamento ? MUNICIPIOS.filter((m) => m.codigoDepartamento === codigoDepartamento) : MUNICIPIOS;
  const exactos = lista.filter((m) => normalizar(m.nombre) === n);
  if (exactos.length) return exactos;
  const alias = ALIAS_MUNI[n] ? porCodigoMap.get(ALIAS_MUNI[n]) : undefined;
  if (alias && (!codigoDepartamento || alias.codigoDepartamento === codigoDepartamento)) return [alias];
  return [];
}

/** «Pereira, Risaralda»; para Bogotá, que es municipio y departamento, solo «Bogotá, D.C.». */
export const ubicacion = (ciudad: string, departamento: string) =>
  (ciudad && departamento && normalizar(ciudad) === normalizar(departamento) ? [ciudad] : [ciudad, departamento]).filter(Boolean).join(", ");
