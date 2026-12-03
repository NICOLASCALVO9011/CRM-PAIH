/**
 * Lectura y validación de la plantilla «Importar clientes» (sin tocar la base de datos).
 * La página Importar usa el resultado para mostrar los errores y luego guardar las filas válidas.
 */
import { baseNit, dvNit } from "./nit";
import { buscarDepartamento, buscarMunicipio } from "./divipola";
import { CORREO, limpiar, telefonoNormalizado } from "./validar";
import type { Etapa } from "./types";

export type Celda = string | number | boolean | Date | null | undefined;
export interface Hoja {
  sheet: string;
  data: Celda[][];
}

export interface FilaCliente {
  fila: number; // número de fila en Excel
  nombre: string;
  nit: string; // 900123456-8 o ""
  tipo: "privada" | "ese";
  complejidad: "Baja" | "Mediana" | "Alta";
  ciudad: string;
  departamento: string;
  municipioCodigo: string | null; // DIVIPOLA
  sedes: number;
  camas: number | null;
  origen: string;
  responsableCorreo: string;
  responsableId: string | null;
  gerente: { nombre: string; cargo: string; correo: string; telefono: string } | null;
  etapa: Etapa;
  valorMensual: number;
  proximaVisita: string | null; // AAAA-MM-DD
  queHacer: string;
  notas: string;
  errores: string[];
  avisos: string[];
  existente: boolean; // ya está en el CRM: se omite
}

export interface FilaContacto {
  fila: number;
  entidad: string;
  nombre: string;
  cargo: string;
  correo: string;
  telefono: string;
  rol: "decisor" | "influenciador" | "tecnico" | "otro";
  errores: string[];
  avisos: string[];
}

export interface Lectura {
  clientes: FilaCliente[];
  contactos: FilaContacto[];
  erroresGenerales: string[];
}

export interface Contexto {
  perfiles: { id: string; correo: string }[];
  yo: string; // id de quien importa
  puedeAsignar?: boolean; // director o administrador: puede asignar otro responsable
  existentes: { nombre: string; nit: string }[];
}

const norm = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const texto = (v: Celda) => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
};

// Encabezados aceptados (normalizados) para cada campo.
const COLS_CLIENTES: Record<string, string[]> = {
  nombre: ["entidad", "nombre de la entidad", "nombre", "razon social", "cliente"],
  nit: ["nit (sin dv)", "nit"],
  tipo: ["tipo"],
  complejidad: ["complejidad", "nivel de complejidad"],
  ciudad: ["ciudad", "municipio", "ciudad / municipio", "municipio *"],
  departamento: ["departamento"],
  sedes: ["sedes"],
  camas: ["camas"],
  origen: ["origen"],
  responsable: ["responsable (correo)", "responsable", "correo del responsable"],
  gNombre: ["gerente - nombre", "gerente", "nombre del gerente"],
  gCargo: ["gerente - cargo", "cargo del gerente"],
  gCorreo: ["gerente - correo", "correo del gerente"],
  gTelefono: ["gerente - telefono", "telefono del gerente"],
  etapa: ["etapa inicial", "etapa"],
  valor: ["valor mensual estimado", "valor mensual"],
  visita: ["proxima visita", "fecha de visita"],
  queHacer: ["que hacer en la visita", "objetivo de la visita"],
  notas: ["notas", "observaciones"],
};
const COLS_CONTACTOS: Record<string, string[]> = {
  entidad: ["entidad", "nombre de la entidad"],
  nombre: ["nombre", "contacto"],
  cargo: ["cargo"],
  correo: ["correo", "email"],
  telefono: ["telefono", "celular"],
  rol: ["rol en la compra", "rol"],
};

function mapear(encabezado: Celda[], cols: Record<string, string[]>) {
  const h = encabezado.map(norm);
  const pos: Record<string, number> = {};
  for (const [campo, nombres] of Object.entries(cols)) {
    const i = h.findIndex((x) => nombres.includes(x));
    if (i >= 0) pos[campo] = i;
  }
  return pos;
}

const TIPOS: Record<string, "privada" | "ese"> = { privada: "privada", "clinica privada": "privada", ese: "ese", "ese publica": "ese", publica: "ese" };
const COMPLEJIDAD: Record<string, "Baja" | "Mediana" | "Alta"> = { baja: "Baja", mediana: "Mediana", media: "Mediana", alta: "Alta" };
const ORIGEN: Record<string, string> = { referido: "referido", evento: "evento", prospeccion: "prospeccion", aliado: "aliado", "pagina web": "web", web: "web", otro: "otro" };
const ETAPA: Record<string, Etapa> = {
  prospecto: "prospecto",
  "primer contacto": "contacto",
  contacto: "contacto",
  "demo del tablero": "demo",
  demo: "demo",
  "propuesta enviada": "propuesta",
  propuesta: "propuesta",
  negociacion: "negociacion",
  ganada: "ganada",
  cliente: "ganada",
  perdida: "perdida",
};
const ROLES: Record<string, FilaContacto["rol"]> = { decisor: "decisor", influenciador: "influenciador", "usuario tecnico": "tecnico", tecnico: "tecnico", otro: "otro" };


function fecha(v: Celda): string | null | "invalida" {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return "invalida";
    return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, "0")}-${String(v.getUTCDate()).padStart(2, "0")}`;
  }
  if (typeof v === "number") {
    // Número de serie de Excel (días desde 1899-12-30).
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return fecha(d);
  }
  const t = String(v).trim();
  let m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) {
    const [, d, mes, a] = m.map(Number);
    const f = new Date(Date.UTC(a, mes - 1, d));
    if (f.getUTCMonth() !== mes - 1 || f.getUTCDate() !== d) return "invalida";
    return fecha(f);
  }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return fecha(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
  return "invalida";
}

function numero(v: Celda): number | null | "invalido" {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return v;
  const t = String(v).replace(/[$\s]/g, "").replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  return isFinite(n) ? n : "invalido";
}

const vacia = (fila: Celda[]) => fila.every((c) => texto(c) === "");

export function leerPlantilla(hojas: Hoja[], ctx: Contexto): Lectura {
  const erroresGenerales: string[] = [];
  const porNombre = (n: string) => hojas.find((h) => norm(h.sheet) === n);
  const hCli = porNombre("clientes") ?? hojas.find((h) => !["instrucciones", "listas", "otros contactos"].includes(norm(h.sheet)));
  const hCon = porNombre("otros contactos");
  if (!hCli || hCli.data.length < 2) {
    return { clientes: [], contactos: [], erroresGenerales: ["No encontré filas en la hoja Clientes. Use la plantilla del CRM."] };
  }
  const pos = mapear(hCli.data[0], COLS_CLIENTES);
  if (pos.nombre === undefined) {
    return { clientes: [], contactos: [], erroresGenerales: ["La hoja Clientes no tiene la columna «Entidad». Use la plantilla del CRM sin cambiar los encabezados."] };
  }
  const val = (fila: Celda[], campo: string) => (pos[campo] === undefined ? undefined : fila[pos[campo]]);
  const txt = (fila: Celda[], campo: string) => texto(val(fila, campo));

  const correos = new Map(ctx.perfiles.map((p) => [p.correo.toLowerCase(), p.id]));
  const existNombre = new Set(ctx.existentes.map((e) => norm(e.nombre)));
  const existNit = new Set(ctx.existentes.map((e) => baseNit(e.nit)).filter(Boolean));
  const vistosNombre = new Map<string, number>();
  const vistosNit = new Map<string, number>();

  const clientes: FilaCliente[] = [];
  hCli.data.slice(1).forEach((fila, i) => {
    if (vacia(fila)) return;
    const n = i + 2;
    const errores: string[] = [];
    const avisos: string[] = [];
    const nombre = limpiar(txt(fila, "nombre"));
    if (!nombre) errores.push("Falta el nombre de la entidad.");

    // Departamento y municipio contra la lista DIVIPOLA del DANE
    const deptoTxt = txt(fila, "departamento");
    const ciudadTxt = txt(fila, "ciudad");
    const depto = deptoTxt ? buscarDepartamento(deptoTxt) : null;
    let muni: ReturnType<typeof buscarMunicipio>[number] | null = null;
    if (deptoTxt && !depto) errores.push(`El departamento «${deptoTxt}» no está en la lista del DANE.`);
    else if (!ciudadTxt) errores.push("Falta el municipio (elíjalo de la lista).");
    else {
      const encontrados = buscarMunicipio(ciudadTxt, depto?.codigo);
      if (encontrados.length === 1) muni = encontrados[0];
      else if (encontrados.length > 1)
        errores.push(`Hay varios municipios llamados «${ciudadTxt}» (${encontrados.map((m) => m.departamento).join(", ")}): indique el departamento.`);
      else if (depto) {
        const enOtro = buscarMunicipio(ciudadTxt);
        errores.push(
          enOtro.length
            ? `«${ciudadTxt}» no es un municipio de ${depto.nombre} (está en ${enOtro.map((m) => m.departamento).join(", ")}).`
            : `El municipio «${ciudadTxt}» no está en la lista del DANE para ${depto.nombre}.`,
        );
      } else errores.push(`El municipio «${ciudadTxt}» no está en la lista del DANE.`);
    }

    // NIT y dígito de verificación
    let nit = "";
    const nitTxt = txt(fila, "nit");
    if (nitTxt) {
      const b = baseNit(nitTxt);
      const dv = dvNit(b);
      if (dv === null) errores.push(`El NIT «${nitTxt}» debe tener solo números.`);
      else {
        nit = `${b}-${dv}`;
        const escrito = nitTxt.includes("-") ? nitTxt.slice(nitTxt.indexOf("-") + 1).trim() : "";
        if (escrito && escrito !== String(dv)) avisos.push(`El dígito de verificación escrito (${escrito}) no coincide; se guarda ${dv}.`);
      }
    }

    const tipoTxt = norm(txt(fila, "tipo"));
    const tipo = tipoTxt ? TIPOS[tipoTxt] : "privada";
    if (!tipo) errores.push(`Tipo «${txt(fila, "tipo")}» no válido: use Privada o ESE pública.`);
    const compTxt = norm(txt(fila, "complejidad"));
    const complejidad = compTxt ? COMPLEJIDAD[compTxt] : "Mediana";
    if (!complejidad) errores.push(`Complejidad «${txt(fila, "complejidad")}» no válida: use Baja, Mediana o Alta.`);
    const origTxt = norm(txt(fila, "origen"));
    const origen = origTxt ? ORIGEN[origTxt] : "";
    if (origen === undefined) errores.push(`Origen «${txt(fila, "origen")}» no válido.`);
    const etTxt = norm(txt(fila, "etapa"));
    const etapa = etTxt ? ETAPA[etTxt] : "prospecto";
    if (!etapa) errores.push(`Etapa «${txt(fila, "etapa")}» no válida.`);
    else if (etapa === "ganada" && !ctx.puedeAsignar)
      errores.push("Solo el director comercial puede cargar oportunidades ya ganadas; las demás se ganan con una propuesta aceptada.");

    const sedes = numero(val(fila, "sedes"));
    if (sedes === "invalido" || (typeof sedes === "number" && (sedes < 1 || !Number.isInteger(sedes)))) errores.push("Sedes debe ser un número entero de 1 en adelante.");
    const camas = numero(val(fila, "camas"));
    if (camas === "invalido" || (typeof camas === "number" && camas < 0)) errores.push("Camas debe ser un número.");
    const valor = numero(val(fila, "valor"));
    if (valor === "invalido" || (typeof valor === "number" && valor < 0)) errores.push("El valor mensual debe ser un número en pesos, sin signo.");
    const visita = fecha(val(fila, "visita"));
    if (visita === "invalida") errores.push(`La próxima visita «${txt(fila, "visita")}» no es una fecha válida (use DD/MM/AAAA).`);

    const respCorreo = txt(fila, "responsable").toLowerCase();
    let responsableId: string | null = ctx.yo;
    if (respCorreo && !ctx.puedeAsignar) {
      if (correos.get(respCorreo) !== ctx.yo) avisos.push("Solo el director asigna otro responsable; queda usted como responsable.");
    } else if (respCorreo) {
      responsableId = correos.get(respCorreo) ?? null;
      if (!responsableId) {
        avisos.push(`No hay un usuario del CRM con el correo ${respCorreo}; queda como responsable quien importa.`);
        responsableId = ctx.yo;
      }
    }

    const gNombre = limpiar(txt(fila, "gNombre"));
    const gCorreo = txt(fila, "gCorreo").toLowerCase();
    if (gCorreo && !CORREO.test(gCorreo)) avisos.push(`El correo del gerente «${gCorreo}» no parece válido; revíselo después en la ficha.`);
    const gTelTxt = txt(fila, "gTelefono");
    const gTel = telefonoNormalizado(gTelTxt);
    if (gTel === null) avisos.push(`El teléfono del gerente «${gTelTxt}» no tiene 10 dígitos; se guarda tal cual.`);
    if (!gNombre && (txt(fila, "gCargo") || gCorreo || txt(fila, "gTelefono"))) errores.push("Hay datos del gerente pero falta su nombre.");

    // Duplicados en el CRM (se omiten) y en el archivo
    const clave = norm(nombre);
    const b = baseNit(nit);
    const existente = !!clave && (existNombre.has(clave) || (!!b && existNit.has(b)));
    if (existente) avisos.push("Ya existe en el CRM (mismo nombre o NIT): se omite.");
    else {
      if (clave) {
        if (vistosNombre.has(clave)) errores.push(`La entidad está repetida en la fila ${vistosNombre.get(clave)}.`);
        else vistosNombre.set(clave, n);
      }
      if (b) {
        if (vistosNit.has(b)) errores.push(`El NIT está repetido en la fila ${vistosNit.get(b)}.`);
        else vistosNit.set(b, n);
      }
    }

    clientes.push({
      fila: n,
      nombre,
      nit,
      tipo: tipo ?? "privada",
      complejidad: complejidad ?? "Mediana",
      ciudad: muni?.nombre ?? ciudadTxt,
      departamento: muni?.departamento ?? depto?.nombre ?? deptoTxt,
      municipioCodigo: muni?.codigo ?? null,
      sedes: typeof sedes === "number" ? sedes : 1,
      camas: typeof camas === "number" ? Math.round(camas) : null,
      origen: origen ?? "",
      responsableCorreo: respCorreo,
      responsableId,
      gerente: gNombre ? { nombre: gNombre, cargo: txt(fila, "gCargo") || "Gerente general", correo: gCorreo, telefono: gTel ?? gTelTxt } : null,
      etapa: etapa ?? "prospecto",
      valorMensual: typeof valor === "number" ? Math.round(valor) : 0,
      proximaVisita: visita === "invalida" ? null : visita,
      queHacer: txt(fila, "queHacer"),
      notas: txt(fila, "notas"),
      errores,
      avisos,
      existente,
    });
  });

  const contactos: FilaContacto[] = [];
  if (hCon && hCon.data.length > 1) {
    const pc = mapear(hCon.data[0], COLS_CONTACTOS);
    const t = (fila: Celda[], campo: string) => (pc[campo] === undefined ? "" : texto(fila[pc[campo]]));
    const enArchivo = new Set(clientes.map((c) => norm(c.nombre)));
    hCon.data.slice(1).forEach((fila, i) => {
      if (vacia(fila)) return;
      const errores: string[] = [];
      const avisos: string[] = [];
      const entidad = t(fila, "entidad");
      const nombre = limpiar(t(fila, "nombre"));
      if (!entidad) errores.push("Falta la entidad.");
      else if (!enArchivo.has(norm(entidad)) && !existNombre.has(norm(entidad))) errores.push(`La entidad «${entidad}» no está en la hoja Clientes ni en el CRM.`);
      if (!nombre) errores.push("Falta el nombre del contacto.");
      const rolTxt = norm(t(fila, "rol"));
      const rol = rolTxt ? ROLES[rolTxt] : "otro";
      if (!rol) errores.push(`Rol «${t(fila, "rol")}» no válido.`);
      const correo = t(fila, "correo").toLowerCase();
      if (correo && !CORREO.test(correo)) avisos.push(`El correo «${correo}» no parece válido; revíselo después en la ficha.`);
      const telTxt = t(fila, "telefono");
      const tel = telefonoNormalizado(telTxt);
      if (tel === null) avisos.push(`El teléfono «${telTxt}» no tiene 10 dígitos; se guarda tal cual.`);
      contactos.push({ fila: i + 2, entidad, nombre, cargo: t(fila, "cargo"), correo, telefono: tel ?? telTxt, rol: rol ?? "otro", errores, avisos });
    });
  }

  if (!clientes.length) erroresGenerales.push("La hoja Clientes está vacía.");
  return { clientes, contactos, erroresGenerales };
}

export const normalizarNombre = norm;
