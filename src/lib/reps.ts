/**
 * Lectura de los archivos que se descargan del REPS (Registro Especial de Prestadores de Servicios de Salud)
 * y su resumen por prestador. No toca la base de datos: la página REPS guarda el resultado.
 *
 * Acepta los tres archivos del portal (prestadores, capacidad instalada y servicios) en .xlsx, .csv o el
 * «.xls» que entrega el portal (que por dentro es una tabla HTML). Los encabezados se reconocen aunque
 * cambien de nombre entre versiones (por ejemplo «nits_nit», «NIT» o «Número de identificación»).
 */
import { buscarDepartamento, buscarMunicipio, municipioPorCodigo, normalizar } from "./divipola";
import { baseNit, dvNit } from "./nit";
import { CORREO, limpiar } from "./validar";

export type Celda = string | number | boolean | Date | null | undefined;
export type Tabla = Celda[][];

export type Naturaleza = "" | "publica" | "privada" | "mixta";
export type Complejidad = "" | "Baja" | "Mediana" | "Alta";

/** Un prestador del REPS tal como se guarda en la tabla reps_prestadores. */
export interface Prestador {
  codigo_habilitacion: string;
  nit_base: string;
  nombre: string;
  razon_social: string;
  clase: string;
  naturaleza: Naturaleza;
  es_ese: boolean;
  municipio_codigo: string | null;
  departamento: string;
  municipio: string;
  direccion: string;
  telefono: string;
  correo: string;
  gerente: string;
  nivel: string;
  sedes: number | null;
  camas: number | null;
  camas_uci: number | null;
  servicios: number | null;
  complejidad: Complejidad;
  servicios_clave: string[];
  corte: string | null;
}

export type TipoArchivo = "prestadores" | "capacidad" | "servicios";

export interface ArchivoLeido {
  nombre: string;
  tipo: TipoArchivo | null;
  filas: number;
  error?: string;
}

/** «Código Habilitación» → «codigo_habilitacion». */
const clave = (s: Celda) => normalizar(String(s ?? "")).replace(/ /g, "_");

const texto = (v: Celda) => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return limpiar(String(v));
};

const numero = (v: Celda): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = texto(v).replace(/\./g, "").replace(",", ".");
  if (!t || !/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
};

const si = (v: Celda) => ["si", "s", "x", "1", "true", "verdadero"].includes(normalizar(texto(v)));

// Encabezados aceptados para cada dato (ya normalizados con «clave»).
const COLS = {
  codigo: ["codigo_habilitacion", "codigo_de_habilitacion", "cod_habilitacion", "codigohabilitacion", "codigo_prestador", "codigo_habilitacion_prestador", "habilitacion_codigo"],
  sede: ["numero_sede", "sede_numero", "numero_de_sede", "codigo_sede", "sede", "nume_sede"],
  nit: ["nits_nit", "nit", "nit_prestador", "numero_identificacion", "numero_de_identificacion", "identificacion", "nit_ips"],
  nombre: ["nombre_prestador", "nombre_del_prestador", "prestador", "nombre_ips", "nombre"],
  razon: ["razon_social", "razon_social_prestador"],
  clase: ["clpr_nombre", "clase_prestador", "clase_de_prestador", "clase_persona_prestador", "clase"],
  naturaleza: ["naju_nombre", "naturaleza_juridica", "naturaleza", "naturaleza_juridica_prestador"],
  ese: ["ese", "es_ese", "empresa_social_del_estado"],
  departamento: ["depa_nombre", "departamento", "departamento_prestador", "nombre_departamento", "depto"],
  municipio: ["muni_nombre", "municipio", "municipio_prestador", "nombre_municipio", "ciudad"],
  municipioCodigo: ["muni_codigo", "codigo_municipio", "municipio_codigo", "cod_municipio", "codigo_dane_municipio"],
  direccion: ["direccion", "direccion_prestador"],
  telefono: ["telefono", "telefono_prestador", "telefono_adicional"],
  correo: ["email", "correo", "correo_electronico", "email_prestador", "e_mail"],
  gerente: ["gerente", "nombre_gerente"],
  // El portal trae «gerente» casi siempre vacío; el representante legal sí viene y se usa en su lugar.
  repLegal: ["rep_legal", "representante_legal", "nombre_representante_legal"],
  nivel: ["nivel", "nivel_atencion", "nivel_de_atencion"],
  habilitado: ["habilitado", "estado", "estado_prestador"],
  corte: ["fecha_corte_reps", "fecha_corte", "fecha_de_corte"],
  sedes: ["numero_sedes", "sedes", "cantidad_sedes"],
  // Capacidad instalada
  grupo: ["grup_nombre", "grupo_capacidad", "grupo", "nombre_grupo", "grupo_capacidad_instalada"],
  concepto: ["coca_nombre", "concepto", "concepto_capacidad", "nombre_concepto", "descripcion"],
  cantidad: ["cantidad", "num_cantidad_capacidad_instalada", "cantidad_capacidad_instalada", "numero"],
  // Servicios
  servicio: ["serv_nombre", "nombre_servicio", "servicio", "serv_nombre_servicio"],
  alta: ["complejidad_alta", "alta"],
  media: ["complejidad_media", "media", "complejidad_mediana"],
  baja: ["complejidad_baja", "baja"],
  complejidades: ["complejidades", "complejidad"],
} as const;
type Col = keyof typeof COLS;

/** Busca la fila de encabezados (puede haber títulos arriba) y la posición de cada columna. */
function encabezados(t: Tabla): { fila: number; pos: Partial<Record<Col, number>> } | null {
  for (let i = 0; i < Math.min(t.length, 20); i++) {
    const h = t[i].map(clave);
    const pos: Partial<Record<Col, number>> = {};
    for (const [campo, nombres] of Object.entries(COLS) as [Col, readonly string[]][]) {
      // Primero el nombre exacto; los nombres genéricos («nombre», «sede») solo si no hay uno más específico.
      for (const n of nombres) {
        const j = h.indexOf(n);
        if (j >= 0) { pos[campo] = j; break; }
      }
    }
    if (pos.codigo !== undefined) return { fila: i, pos };
  }
  return null;
}

export function tipoDeTabla(t: Tabla): TipoArchivo | null {
  const e = encabezados(t);
  if (!e) return null;
  const p = e.pos;
  if (p.grupo !== undefined && p.cantidad !== undefined) return "capacidad";
  if (p.servicio !== undefined) return "servicios";
  if (p.nombre !== undefined || p.razon !== undefined) return "prestadores";
  return null;
}

// ---------------------------------------------------------------------------
// Lectura de archivos
// ---------------------------------------------------------------------------

/** CSV con «;» o «,», comillas dobles y saltos de línea dentro de comillas. */
export function leerCSV(s: string): Tabla {
  const primera = s.slice(0, s.indexOf("\n") > 0 ? s.indexOf("\n") : s.length);
  const sep = (primera.match(/;/g)?.length ?? 0) > (primera.match(/,/g)?.length ?? 0) ? ";" : (primera.includes("\t") && !primera.includes(",") ? "\t" : ",");
  const filas: Tabla = [];
  let fila: string[] = [];
  let campo = "";
  let comillas = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (comillas) {
      if (c === '"') {
        if (s[i + 1] === '"') { campo += '"'; i++; } else comillas = false;
      } else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === sep) { fila.push(campo); campo = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      fila.push(campo); campo = "";
      if (fila.some((x) => x !== "")) filas.push(fila);
      fila = [];
    } else campo += c;
  }
  fila.push(campo);
  if (fila.some((x) => x !== "")) filas.push(fila);
  return filas;
}

/** El «.xls» del portal del REPS es una tabla HTML: se lee con el navegador. */
export function leerHTML(s: string): Tabla {
  const doc = new DOMParser().parseFromString(s, "text/html");
  const tablas = [...doc.querySelectorAll("table")];
  const t = tablas.sort((a, b) => b.rows.length - a.rows.length)[0];
  if (!t) return [];
  return [...t.rows].map((r) => [...r.cells].map((c) => c.textContent ?? ""));
}

/** Texto del archivo en UTF-8 o, si trae caracteres inválidos, en Windows-1252 (Excel en español). */
async function textoArchivo(f: File): Promise<string> {
  const buf = await f.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("windows-1252").decode(buf);
  }
}

export async function leerArchivo(f: File): Promise<Tabla> {
  const cabeza = new Uint8Array(await f.slice(0, 8).arrayBuffer());
  const esZip = cabeza[0] === 0x50 && cabeza[1] === 0x4b; // .xlsx
  const esXlsViejo = cabeza[0] === 0xd0 && cabeza[1] === 0xcf; // .xls binario de Excel 97-2003
  if (esZip) {
    const { default: readXlsxFile } = await import("read-excel-file/browser");
    const hojas = (await readXlsxFile(f)) as unknown as { sheet: string; data: Tabla }[];
    // La hoja con más filas que tenga código de habilitación.
    const utiles = hojas.filter((h) => tipoDeTabla(h.data));
    return (utiles.length ? utiles : hojas).sort((a, b) => b.data.length - a.data.length)[0]?.data ?? [];
  }
  if (esXlsViejo) throw new Error("está en formato Excel 97-2003 (.xls). Ábralo en Excel y guárdelo como .xlsx o .csv.");
  const s = await textoArchivo(f);
  return /^\s*</.test(s) ? leerHTML(s) : leerCSV(s);
}

// ---------------------------------------------------------------------------
// Resumen por prestador
// ---------------------------------------------------------------------------

const SERVICIOS_CLAVE: [RegExp, string][] = [
  [/urgencia/, "Urgencias"],
  [/cuidado intensivo|uci\b/, "Cuidado intensivo"],
  [/cuidado intermedio/, "Cuidado intermedio"],
  [/hospitalizacion|internacion/, "Hospitalización"],
  [/cirugia/, "Cirugía"],
  [/obstetric|parto/, "Obstetricia"],
  [/imagen|radiolog|tomograf|resonancia/, "Imágenes diagnósticas"],
  [/laboratorio clinico/, "Laboratorio clínico"],
  [/oncolog|quimioterap|radioterap/, "Oncología"],
  [/dialisis|nefrolog/, "Diálisis"],
];

const NATURALEZA = (s: string): Naturaleza => {
  const n = normalizar(s);
  if (n.startsWith("public") || n.startsWith("oficial")) return "publica";
  if (n.startsWith("privad")) return "privada";
  if (n.startsWith("mixt")) return "mixta";
  return "";
};

const COMPLEJIDAD_NIVEL: Record<string, Complejidad> = { "1": "Baja", "2": "Mediana", "3": "Alta", "4": "Alta", i: "Baja", ii: "Mediana", iii: "Alta", iv: "Alta" };

/** Fecha «2026-11-30», «30/11/2026» o fecha de Excel → AAAA-MM-DD. */
function fechaISO(v: Celda): string | null {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const t = texto(v);
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = t.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  // «Fecha corte REPS: Dec 15 2026 7:01PM», como lo entrega el portal.
  m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|ene|abr|ago|dic)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/i);
  if (m) {
    const mes = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(
      ({ ene: "jan", abr: "apr", ago: "aug", dic: "dec" } as Record<string, string>)[m[1].toLowerCase()] ?? m[1].toLowerCase());
    if (mes >= 0) return `${m[3]}-${String(mes + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  return null;
}

const RANGO: Record<Complejidad, number> = { "": 0, Baja: 1, Mediana: 2, Alta: 3 };

const codigoValido = (c: string) => /^\d{10,12}$/.test(c);

/** El código de habilitación a veces llega como número y pierde el cero inicial (0500100001 → 500100001). */
function codigo(v: Celda): string {
  let c = texto(v).replace(/\D/g, "");
  if (c.length === 9 || c.length === 11) c = "0" + c;
  return c;
}

/** Municipio DANE: el código de habilitación empieza por él; si no cuadra, se busca por nombre. */
function municipio(cod: string, nombreMuni: string, nombreDepto: string, codigoMuni: string) {
  const directo = municipioPorCodigo(codigoMuni.replace(/\D/g, "").padStart(5, "0"));
  if (directo) return directo;
  const depto = buscarDepartamento(nombreDepto);
  const porCodigo = municipioPorCodigo(cod.slice(0, 5));
  if (porCodigo && (!depto || porCodigo.codigoDepartamento === depto.codigo)) return porCodigo;
  const lista = buscarMunicipio(nombreMuni, depto?.codigo);
  return lista.length === 1 ? lista[0] : null;
}

export interface Opciones {
  soloIPS: boolean; // deja fuera profesionales independientes, transporte especial y objeto social diferente
}

export interface Resultado {
  prestadores: Prestador[];
  omitidos: number; // filas que no son IPS o vienen inactivas
  sinCodigo: number;
  conCamas: number;
  informe: InformeCalidad;
}

/** Conteos de la carga para revisar su calidad antes de guardar (se guarda en reps_cargas: solo números). */
export interface InformeCalidad {
  filas: number; // filas leídas del archivo de prestadores
  prestadores: number; // quedan para guardar
  no_ips: number; // profesionales independientes, transporte, objeto social diferente
  inactivos: number; // cerrados, inactivos o no habilitados
  sin_codigo: number; // sin código de habilitación válido o sin nombre
  repetidos: number; // el mismo código en varias filas (se queda una)
  sin_nit: number;
  nit_varios_codigos: number; // NIT con más de un código (en el CRM queda uno)
  sin_municipio: number; // municipio que no se pudo reconocer
  correos_descartados: number; // correos mal escritos que no se guardan
  sin_camas: number;
  sin_complejidad: number;
  sin_gerente: number;
}

/** Une los archivos leídos en un prestador por código de habilitación. */
export function resumir(tablas: { tipo: TipoArchivo; datos: Tabla }[], op: Opciones): Resultado {
  const porCodigo = new Map<string, Prestador>();
  let omitidos = 0;
  let sinCodigo = 0;
  let filas = 0;
  let noIPS = 0;
  let inactivos = 0;
  let repetidos = 0;
  let correosMalos = 0;

  // 1. Prestadores
  for (const { datos } of tablas.filter((t) => t.tipo === "prestadores")) {
    const e = encabezados(datos)!;
    const p = e.pos;
    const v = (fila: Celda[], c: Col) => (p[c] === undefined ? "" : texto(fila[p[c]!]));
    for (const fila of datos.slice(e.fila + 1)) {
      if (fila.some((x) => texto(x))) filas++;
      const cod = codigo(fila[p.codigo!]);
      if (!codigoValido(cod)) { if (fila.some((x) => texto(x))) sinCodigo++; continue; }
      const clase = v(fila, "clase");
      const habil = normalizar(v(fila, "habilitado"));
      const esIPS = !clase || /institucion|ips|e s e|empresa social/.test(normalizar(clase));
      if (op.soloIPS && !esIPS) { omitidos++; noIPS++; continue; }
      if (habil === "no" || habil.startsWith("inactiv") || habil.startsWith("cerrad")) { omitidos++; inactivos++; continue; }
      const nombre = v(fila, "nombre") || v(fila, "razon");
      if (!nombre) { sinCodigo++; continue; }
      const nit = baseNit(v(fila, "nit"));
      const m = municipio(cod, v(fila, "municipio"), v(fila, "departamento"), v(fila, "municipioCodigo"));
      const correo = v(fila, "correo").toLowerCase();
      if (correo && !CORREO.test(correo)) correosMalos++;
      if (porCodigo.has(cod)) repetidos++;
      const nivel = v(fila, "nivel");
      const naturaleza = NATURALEZA(v(fila, "naturaleza"));
      const eseTexto = v(fila, "ese");
      porCodigo.set(cod, {
        codigo_habilitacion: cod,
        nit_base: /^\d{5,15}$/.test(nit) ? nit : "",
        nombre: nombre.slice(0, 300),
        razon_social: v(fila, "razon").slice(0, 300),
        clase: clase.slice(0, 100),
        naturaleza,
        es_ese: eseTexto ? si(eseTexto) : /\be ?s ?e\b|empresa social del estado/.test(normalizar(nombre + " " + v(fila, "razon"))),
        municipio_codigo: m?.codigo ?? null,
        departamento: (m?.departamento ?? v(fila, "departamento")).slice(0, 100),
        municipio: (m?.nombre ?? v(fila, "municipio")).slice(0, 100),
        direccion: v(fila, "direccion").slice(0, 300),
        telefono: v(fila, "telefono").slice(0, 60),
        correo: CORREO.test(correo) ? correo.slice(0, 254) : "",
        gerente: (v(fila, "gerente") || v(fila, "repLegal")).slice(0, 200),
        nivel: nivel.slice(0, 20),
        sedes: (() => { const n = numero(p.sedes === undefined ? null : fila[p.sedes]); return n && n >= 1 ? Math.min(500, Math.round(n)) : null; })(),
        camas: null,
        camas_uci: null,
        servicios: null,
        complejidad: COMPLEJIDAD_NIVEL[normalizar(nivel)] ?? "",
        servicios_clave: [],
        corte: p.corte === undefined ? null : fechaISO(fila[p.corte]),
      });
    }
  }

  const sedesDe = new Map<string, Set<string>>();
  const anotarSede = (cod: string, sede: string) => {
    if (!sede) return;
    if (!sedesDe.has(cod)) sedesDe.set(cod, new Set());
    sedesDe.get(cod)!.add(sede);
  };

  // 2. Capacidad instalada: camas (sin camillas ni cunas de observación) y camas de cuidado intensivo.
  for (const { datos } of tablas.filter((t) => t.tipo === "capacidad")) {
    const e = encabezados(datos)!;
    const p = e.pos;
    const camas = new Map<string, number>();
    const uci = new Map<string, number>();
    for (const fila of datos.slice(e.fila + 1)) {
      const cod = codigo(fila[p.codigo!]);
      if (!porCodigo.has(cod)) continue;
      anotarSede(cod, p.sede === undefined ? "" : texto(fila[p.sede]));
      const grupo = normalizar(texto(fila[p.grupo!]));
      if (!/^camas?\b/.test(grupo)) continue;
      const n = numero(fila[p.cantidad!]) ?? 0;
      camas.set(cod, (camas.get(cod) ?? 0) + n);
      const concepto = normalizar(p.concepto === undefined ? "" : texto(fila[p.concepto]));
      if (/intensiv/.test(concepto)) uci.set(cod, (uci.get(cod) ?? 0) + n);
    }
    for (const [cod, n] of camas) {
      const pr = porCodigo.get(cod)!;
      pr.camas = Math.min(100000, Math.round(n));
      pr.camas_uci = Math.min(100000, Math.round(uci.get(cod) ?? 0));
    }
  }

  // 3. Servicios: cuántos, cuáles importan para vender y la complejidad más alta habilitada.
  for (const { datos } of tablas.filter((t) => t.tipo === "servicios")) {
    const e = encabezados(datos)!;
    const p = e.pos;
    const cuenta = new Map<string, Set<string>>();
    const destacados = new Map<string, Set<string>>();
    const nivel = new Map<string, number>();
    for (const fila of datos.slice(e.fila + 1)) {
      const cod = codigo(fila[p.codigo!]);
      if (!porCodigo.has(cod)) continue;
      anotarSede(cod, p.sede === undefined ? "" : texto(fila[p.sede]));
      const serv = normalizar(texto(fila[p.servicio!]));
      if (!serv) continue;
      if (!cuenta.has(cod)) cuenta.set(cod, new Set());
      cuenta.get(cod)!.add(serv);
      for (const [re, nombre] of SERVICIOS_CLAVE) {
        if (re.test(serv)) {
          if (!destacados.has(cod)) destacados.set(cod, new Set());
          destacados.get(cod)!.add(nombre);
        }
      }
      let n = 0;
      if (p.alta !== undefined && si(fila[p.alta])) n = 3;
      else if (p.media !== undefined && si(fila[p.media])) n = 2;
      else if (p.baja !== undefined && si(fila[p.baja])) n = 1;
      else if (p.complejidades !== undefined) {
        const c = normalizar(texto(fila[p.complejidades]));
        n = /alta/.test(c) ? 3 : /media/.test(c) ? 2 : /baja/.test(c) ? 1 : 0;
      }
      if (/cuidado intensivo/.test(serv)) n = Math.max(n, 3);
      nivel.set(cod, Math.max(nivel.get(cod) ?? 0, n));
    }
    for (const [cod, s] of cuenta) {
      const pr = porCodigo.get(cod)!;
      pr.servicios = Math.min(100000, s.size);
      pr.servicios_clave = SERVICIOS_CLAVE.map(([, n]) => n).filter((n) => destacados.get(cod)?.has(n));
      // La más alta entre el nivel declarado y los servicios habilitados.
      const n = Math.max(nivel.get(cod) ?? 0, RANGO[pr.complejidad]);
      if (n) pr.complejidad = n === 3 ? "Alta" : n === 2 ? "Mediana" : "Baja";
    }
  }

  for (const [cod, s] of sedesDe) {
    const pr = porCodigo.get(cod)!;
    if (!pr.sedes) pr.sedes = Math.min(500, Math.max(1, s.size));
  }

  const prestadores = [...porCodigo.values()];
  const conCamas = prestadores.filter((x) => (x.camas ?? 0) > 0).length;
  const porNit = new Map<string, number>();
  for (const x of prestadores) if (x.nit_base) porNit.set(x.nit_base, (porNit.get(x.nit_base) ?? 0) + 1);
  const informe: InformeCalidad = {
    filas,
    prestadores: prestadores.length,
    no_ips: noIPS,
    inactivos,
    sin_codigo: sinCodigo,
    repetidos,
    sin_nit: prestadores.filter((x) => !x.nit_base).length,
    nit_varios_codigos: [...porNit.values()].filter((n) => n > 1).length,
    sin_municipio: prestadores.filter((x) => !x.municipio_codigo).length,
    correos_descartados: correosMalos,
    sin_camas: prestadores.length - conCamas,
    sin_complejidad: prestadores.filter((x) => !x.complejidad).length,
    sin_gerente: prestadores.filter((x) => !x.gerente).length,
  };
  return { prestadores, omitidos, sinCodigo, conCamas, informe };
}

// ---------------------------------------------------------------------------
// Para el CRM
// ---------------------------------------------------------------------------

/** NIT con DV como lo guarda el CRM, o "" si el REPS no trae NIT. */
export const nitDe = (p: Pick<Prestador, "nit_base">) => {
  if (!p.nit_base) return "";
  const dv = dvNit(p.nit_base);
  return dv === null ? "" : `${p.nit_base}-${dv}`;
};

/** Complejidad para una entidad nueva: la del REPS o, si no la trae, una estimación por camas. */
export const complejidadPara = (p: Pick<Prestador, "complejidad" | "camas">): "Baja" | "Mediana" | "Alta" =>
  p.complejidad || ((p.camas ?? 0) >= 150 ? "Alta" : (p.camas ?? 0) >= 30 ? "Mediana" : "Baja");

/** Nombre más presentable: «CLINICA SAN JOSE S.A.S.» → «Clínica San Jose S.A.S.». */
export function nombrePresentable(s: string): string {
  if (s !== s.toUpperCase()) return s;
  const menores = new Set(["de", "del", "la", "las", "el", "los", "y", "e", "en"]);
  const tildes: Record<string, string> = { clinica: "Clínica", unica: "Única", medico: "Médico", medica: "Médica", oftalmologica: "Oftalmológica", odontologica: "Odontológica", pediatrica: "Pediátrica", cardiologica: "Cardiológica", oncologica: "Oncológica", psiquiatrica: "Psiquiátrica", maria: "María", jose: "José", jesus: "Jesús", bogota: "Bogotá", medellin: "Medellín", cucuta: "Cúcuta", ibague: "Ibagué", popayan: "Popayán", monteria: "Montería", quibdo: "Quibdó" };
  return s
    .toLowerCase()
    .split(/(\s+)/)
    .map((w, i) => {
      if (/^\s+$/.test(w)) return w;
      if (/^(e\.?s\.?e\.?|i\.?p\.?s\.?|s\.?a\.?s?\.?|ltda\.?|nit)$/.test(w)) return w.toUpperCase();
      if (i > 0 && menores.has(w)) return w;
      const t = tildes[w.replace(/[^a-zñ]/g, "")];
      if (t) return w.replace(/[a-zñ]+/, t);
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join("");
}

export const NATURALEZAS: Record<Exclude<Naturaleza, "">, string> = { publica: "Pública", privada: "Privada", mixta: "Mixta" };
