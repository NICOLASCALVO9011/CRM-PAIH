/**
 * Lectura y validación de la plantilla «Importar clientes» (sin tocar la base de datos).
 * La página Importar usa el resultado para mostrar los errores y luego guardar las filas válidas.
 */
import { baseNit, dvNit } from "./nit";
import { buscarDepartamento, buscarMunicipio } from "./divipola";
import { CORREO, limpiar, telefonoNormalizado } from "./validar";
import type { Etapa, InformesActuales } from "./types";
import { masParecida } from "./similares";
import { TRATAMIENTOS_BASE, reconocerTratamiento, type Tratamiento } from "./tratamientos";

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
  gerente: { nombre: string; tratamiento: string; cargo: string; correo: string; telefono: string } | null;
  etapa: Etapa;
  valorMensual: number;
  proximaVisita: string | null; // AAAA-MM-DD
  queHacer: string;
  notas: string;
  sistemaInformacion: string;
  sistemaVersion: string;
  informesActuales: InformesActuales;
  informesVencen: string | null;
  mesPresupuesto: number | null;
  errores: string[];
  avisos: string[];
  existente: boolean; // ya está en el CRM: no se crea; se pueden completar sus datos vacíos
  existenteId: string | null;
  parecida: { id: string; nombre: string } | null; // nombre muy parecido a una del CRM: posible duplicado
}

export interface FilaContacto {
  fila: number;
  entidad: string;
  nombre: string;
  tratamiento: string;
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
  existentes: { id: string; nombre: string; nit: string; municipio_codigo?: string | null; ciudad?: string }[];
  /** Lista de Configuración › Reglas › Tratamientos (sin ella, la lista inicial). */
  tratamientos?: Tratamiento[];
}

/**
 * Tratamiento de la columna «Tratamiento» o, si viene vacía, el que la persona escribió delante del nombre
 * («Dra. Ana Pérez»): en ese caso se quita del nombre para que la propuesta no diga «Dra. Dra. Ana Pérez».
 * No se adivina nada: si no está en la lista (o la abreviatura sirve para dos, como «Ing.»), queda vacío con un aviso.
 */
export function separarTratamiento(celda: string, nombre: string, lista: Tratamiento[], avisos: string[], quien: string) {
  let tratamiento = "";
  const m = nombre.match(/^(\S+)\s+(.+)$/);
  const delNombre = m && /\.$|^(doctor|doctora|señor|señora|senor|senora)$/i.test(m[1]) ? reconocerTratamiento(m[1], lista) : null;
  if (delNombre) nombre = m![2].trim();
  else if (m && !celda.trim() && lista.some((x) => x.abrev.toLowerCase() === m[1].toLowerCase()))
    avisos.push(`El nombre de ${quien} empieza con «${m[1]}», que sirve para hombre y mujer: quítelo del nombre y elija el tratamiento en la ficha (por ejemplo «Ingeniera»).`);
  if (celda.trim()) {
    const r = reconocerTratamiento(celda, lista);
    if (r) tratamiento = r;
    else avisos.push(`El tratamiento «${celda.trim()}» de ${quien} no está en la lista de Configuración (o sirve para hombre y mujer); quedó sin tratamiento. Escriba el título completo, por ejemplo «Ingeniera».`);
  } else if (delNombre) tratamiento = delNombre;
  return { nombre, tratamiento };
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
  gTratamiento: ["gerente - tratamiento", "tratamiento del gerente"],
  gNombre: ["gerente - nombre", "gerente", "nombre del gerente"],
  gCargo: ["gerente - cargo", "cargo del gerente"],
  gCorreo: ["gerente - correo", "correo del gerente"],
  gTelefono: ["gerente - telefono", "telefono del gerente"],
  etapa: ["etapa inicial", "etapa"],
  valor: ["valor mensual estimado", "valor mensual"],
  visita: ["proxima visita", "fecha de visita"],
  queHacer: ["que hacer en la visita", "objetivo de la visita"],
  notas: ["notas", "observaciones"],
  sistema: ["sistema de informacion", "erp", "sistema", "his"],
  version: ["version", "version del sistema"],
  informes: ["informes actuales", "con que hacen los informes", "informes hoy"],
  vence: ["contrato vence", "vence contrato de informes", "vencimiento del contrato"],
  presupuesto: ["mes de presupuesto", "aprueban presupuesto", "presupuesto"],
};
const COLS_CONTACTOS: Record<string, string[]> = {
  entidad: ["entidad", "nombre de la entidad"],
  nombre: ["nombre", "contacto"],
  tratamiento: ["tratamiento"],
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
const INFORMES: Record<string, InformesActuales> = {
  excel: "excel", "excel o informes manuales": "excel", manual: "excel",
  "power bi propio": "power_bi_propio", "power bi hecho por ellos": "power_bi_propio", "power bi": "power_bi_propio",
  "otro proveedor": "otro_proveedor", "otro proveedor de tableros": "otro_proveedor",
  "modulo del erp": "modulo_erp", "informes del propio sistema": "modulo_erp", erp: "modulo_erp",
  ninguno: "ninguno", "no tienen informes": "ninguno",
};
const MESES_TXT = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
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
  const tratamientos = ctx.tratamientos?.length ? ctx.tratamientos : TRATAMIENTOS_BASE;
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
  const existNombre = new Map(ctx.existentes.map((e) => [norm(e.nombre), e.id]));
  const existNit = new Map(ctx.existentes.filter((e) => baseNit(e.nit)).map((e) => [baseNit(e.nit), e.id]));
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
      errores.push("Solo el gerente comercial puede cargar oportunidades ya ganadas; las demás se ganan con una propuesta aceptada.");

    const sedes = numero(val(fila, "sedes"));
    if (sedes === "invalido" || (typeof sedes === "number" && (sedes < 1 || !Number.isInteger(sedes)))) errores.push("Sedes debe ser un número entero de 1 en adelante.");
    const camas = numero(val(fila, "camas"));
    if (camas === "invalido" || (typeof camas === "number" && camas < 0)) errores.push("Camas debe ser un número.");
    const valor = numero(val(fila, "valor"));
    if (valor === "invalido" || (typeof valor === "number" && valor < 0)) errores.push("El valor mensual debe ser un número en pesos, sin signo.");
    const infTxt = norm(txt(fila, "informes"));
    const informesActuales = infTxt ? INFORMES[infTxt] : "";
    if (informesActuales === undefined) errores.push(`«${txt(fila, "informes")}» no es una opción de Informes actuales.`);
    const vence = fecha(val(fila, "vence"));
    if (vence === "invalida") errores.push(`La fecha de vencimiento del contrato «${txt(fila, "vence")}» no es válida (use DD/MM/AAAA).`);
    const presTxt = norm(txt(fila, "presupuesto"));
    let mesPresupuesto: number | null = null;
    if (presTxt) {
      const nMes = Number(presTxt);
      mesPresupuesto = Number.isInteger(nMes) && nMes >= 1 && nMes <= 12 ? nMes : MESES_TXT.indexOf(presTxt) + 1 || null;
      if (!mesPresupuesto) errores.push(`El mes de presupuesto «${txt(fila, "presupuesto")}» no es válido (escriba el mes, por ejemplo «octubre»).`);
    }
    const visita = fecha(val(fila, "visita"));
    if (visita === "invalida") errores.push(`La próxima visita «${txt(fila, "visita")}» no es una fecha válida (use DD/MM/AAAA).`);

    const respCorreo = txt(fila, "responsable").toLowerCase();
    let responsableId: string | null = ctx.yo;
    if (respCorreo && !ctx.puedeAsignar) {
      if (correos.get(respCorreo) !== ctx.yo) avisos.push("Solo el gerente comercial asigna otro responsable; queda usted como responsable.");
    } else if (respCorreo) {
      responsableId = correos.get(respCorreo) ?? null;
      if (!responsableId) {
        avisos.push(`No hay un usuario del CRM con el correo ${respCorreo}; queda como responsable quien importa.`);
        responsableId = ctx.yo;
      }
    }

    const gSep = separarTratamiento(txt(fila, "gTratamiento"), limpiar(txt(fila, "gNombre")), tratamientos, avisos, "el gerente");
    const gNombre = gSep.nombre;
    const gCorreo = txt(fila, "gCorreo").toLowerCase();
    if (gCorreo && !CORREO.test(gCorreo)) avisos.push(`El correo del gerente «${gCorreo}» no parece válido; revíselo después en la ficha.`);
    const gTelTxt = txt(fila, "gTelefono");
    const gTel = telefonoNormalizado(gTelTxt);
    if (gTel === null) avisos.push(`El teléfono del gerente «${gTelTxt}» no tiene 10 dígitos; se guarda tal cual.`);
    if (!gNombre && (txt(fila, "gCargo") || gCorreo || txt(fila, "gTelefono"))) errores.push("Hay datos del gerente pero falta su nombre.");

    // Duplicados en el CRM (se omiten) y en el archivo
    const clave = norm(nombre);
    const b = baseNit(nit);
    const existenteId = (b ? existNit.get(b) : undefined) ?? (clave ? existNombre.get(clave) : undefined) ?? null;
    const existente = !!existenteId;
    let parecida: FilaCliente["parecida"] = null;
    if (existente) avisos.push("Ya existe en el CRM (mismo nombre o NIT): no se crea de nuevo.");
    else {
      if (nombre) {
        const p = masParecida(nombre, muni?.codigo, ctx.existentes, undefined, muni?.nombre ?? ciudadTxt);
        if (p) {
          parecida = { id: p.id, nombre: p.nombre };
          avisos.push(`Se parece a «${p.nombre}», que ya está en el CRM.`);
        }
      }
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
      gerente: gNombre ? { nombre: gNombre, tratamiento: gSep.tratamiento, cargo: txt(fila, "gCargo") || "Gerente general", correo: gCorreo, telefono: gTel ?? gTelTxt } : null,
      etapa: etapa ?? "prospecto",
      valorMensual: typeof valor === "number" ? Math.round(valor) : 0,
      proximaVisita: visita === "invalida" ? null : visita,
      queHacer: txt(fila, "queHacer"),
      notas: txt(fila, "notas"),
      sistemaInformacion: txt(fila, "sistema").slice(0, 80),
      sistemaVersion: txt(fila, "version").slice(0, 40),
      informesActuales: informesActuales ?? "",
      informesVencen: vence === "invalida" ? null : vence,
      mesPresupuesto,
      errores,
      avisos,
      existente,
      existenteId,
      parecida,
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
      const sep = separarTratamiento(t(fila, "tratamiento"), limpiar(t(fila, "nombre")), tratamientos, avisos, "este contacto");
      const nombre = sep.nombre;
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
      contactos.push({ fila: i + 2, entidad, nombre, tratamiento: sep.tratamiento, cargo: t(fila, "cargo"), correo, telefono: tel ?? telTxt, rol: rol ?? "otro", errores, avisos });
    });
  }

  if (!clientes.length) erroresGenerales.push("La hoja Clientes está vacía.");
  return { clientes, contactos, erroresGenerales };
}

export const normalizarNombre = norm;
