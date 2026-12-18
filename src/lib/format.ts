import type { Canal, CategoriaPronostico, Etapa, EstadoCliente, EstadoPropuesta, ResultadoActividad, Tarea, Entidad } from "./types";
import { registrarAcceso } from "./registro";

export const ETAPAS: { id: Etapa; nombre: string; prob: number; color: string }[] = [
  { id: "prospecto", nombre: "Prospecto", prob: 10, color: "var(--muted)" },
  { id: "contacto", nombre: "Primer contacto", prob: 20, color: "var(--m-inv)" },
  { id: "demo", nombre: "Demo del tablero", prob: 40, color: "var(--m-fact)" },
  { id: "propuesta", nombre: "Propuesta enviada", prob: 60, color: "var(--teal)" },
  { id: "negociacion", nombre: "Negociación", prob: 80, color: "var(--m-adm)" },
  { id: "ganada", nombre: "Ganada", prob: 100, color: "var(--m-rad)" },
  { id: "perdida", nombre: "Perdida", prob: 0, color: "var(--m-glo)" },
];
export const ETAPAS_ABIERTAS = ETAPAS.filter((e) => e.id !== "ganada" && e.id !== "perdida");
export const etapa = (id: string) => ETAPAS.find((e) => e.id === id) ?? ETAPAS[0];
export const etapaFinal = (id: string) => id === "ganada" || id === "perdida";
/**
 * Etapas a las que puede pasar una oportunidad: el embudo solo avanza, «Perdida» se puede
 * desde cualquier etapa abierta, y «Ganada» y «Perdida» son finales (la base de datos lo exige).
 */
export function etapasPermitidas(actual: Etapa): typeof ETAPAS {
  if (etapaFinal(actual)) return ETAPAS.filter((e) => e.id === actual);
  const i = ETAPAS.findIndex((e) => e.id === actual);
  return ETAPAS.filter((e, j) => j >= i || e.id === "perdida");
}
export const puedePasar = (de: Etapa, a: Etapa) => etapasPermitidas(de).some((e) => e.id === a);

/** Categorías del pronóstico, de la más segura a la menos. */
export const CATEGORIAS_PRONOSTICO: Record<CategoriaPronostico, { nombre: string; ayuda: string }> = {
  comprometido: { nombre: "Comprometido", ayuda: "Está seguro de cerrarla en el mes de su cierre estimado." },
  mejor_caso: { nombre: "Mejor caso", ayuda: "Puede cerrarse en ese mes si todo sale bien." },
  embudo: { nombre: "Embudo", ayuda: "Todavía no hay señales claras de cierre." },
  omitir: { nombre: "Fuera del pronóstico", ayuda: "No cuenta en el pronóstico (por ejemplo, está en pausa)." },
};

/** Categoría que aplica cuando el comercial no ha elegido (igual que categoria_efectiva en la base de datos). */
export const categoriaEfectiva = (et: Etapa, c: CategoriaPronostico | null | undefined): CategoriaPronostico | "ganada" | "perdida" =>
  et === "ganada" || et === "perdida" ? et : c ?? (et === "negociacion" ? "mejor_caso" : "embudo");

/** Primer día del mes (AAAA-MM-01) desplazado n meses. */
export const mesMas = (iso: string, n: number) => {
  const [a, m] = iso.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return d.toISOString().slice(0, 8) + "01";
};
export const nombreMes = (iso: string) =>
  new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString("es-CO", { month: "long", year: "numeric" });

export const MOTIVOS_PERDIDA: Record<string, string> = {
  precio: "Precio",
  otro_proveedor: "Eligió otro proveedor",
  presupuesto: "Sin presupuesto",
  sin_respuesta: "Sin respuesta",
  no_prioridad: "No es prioridad ahora",
  otro: "Otro",
};

/** Meses sugeridos para volver a intentar según el motivo de pérdida (null: no se sugiere). */
export const REACTIVAR_MESES: Record<string, number | null> = {
  presupuesto: 6,
  no_prioridad: 6,
  sin_respuesta: 3,
  otro_proveedor: 11,
  precio: 6,
  otro: null,
};
export function sugerirReactivacion(motivo: string): string {
  const m = REACTIVAR_MESES[motivo];
  if (!m) return "";
  const d = new Date(hoy() + "T12:00:00");
  d.setMonth(d.getMonth() + m);
  return d.toISOString().slice(0, 10);
}

export const ESTADO_PROPUESTA: Record<EstadoPropuesta | "reemplazada", string> = {
  pendiente: "Pendiente de aprobación",
  aprobada: "Aprobada",
  rechazada: "Rechazada",
  reemplazada: "Reemplazada",
};
export const ESTADO_CLIENTE: Record<EstadoCliente, string> = {
  sin_enviar: "Sin enviar",
  enviada: "Enviada al cliente",
  aceptada: "Aceptada",
  no_aceptada: "No aceptada",
};
export const ESTADO_ENTIDAD: Record<Entidad["estado"], string> = {
  prospecto: "Prospecto",
  negociacion: "En negociación",
  cliente: "Cliente activo",
  perdido: "Perdido",
};
export const ORIGENES: Record<string, string> = {
  "": "Sin definir",
  referido: "Referido",
  evento: "Evento",
  prospeccion: "Prospección",
  aliado: "Aliado",
  web: "Página web",
  otro: "Otro",
};
export const INFORMES_ACTUALES: Record<string, string> = {
  "": "Sin dato",
  excel: "Excel o informes manuales",
  power_bi_propio: "Power BI hecho por ellos",
  otro_proveedor: "Otro proveedor de tableros",
  modulo_erp: "Informes del propio sistema",
  ninguno: "No tienen informes",
};

export const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Primer día del próximo mes de presupuesto (este año si no ha pasado, si no el siguiente). */
export function proximoPresupuesto(mes: number | null | undefined): string | null {
  if (!mes) return null;
  const h = hoy();
  const anio = Number(h.slice(0, 4));
  const actual = Number(h.slice(5, 7));
  const a = mes >= actual ? anio : anio + 1;
  return `${a}-${String(mes).padStart(2, "0")}-01`;
}

export const ROLES_COMPRA: Record<string, string> = {
  gerente: "Gerente (firma)",
  decisor: "Decisor",
  influenciador: "Influenciador",
  tecnico: "Usuario técnico",
  otro: "Otro",
};
export const TIPOS_TAREA: Record<Tarea["tipo"], string> = {
  llamada: "Llamada",
  visita: "Visita",
  correo: "Correo",
  whatsapp: "WhatsApp",
  reunion: "Reunión",
  demo: "Demo",
  propuesta: "Propuesta",
  otro: "Otro",
};

/** Cómo fue el contacto en una actividad. */
export const CANALES: Record<Canal, string> = {
  llamada: "Llamada",
  visita: "Visita presencial",
  reunion: "Reunión virtual",
  correo: "Correo",
  whatsapp: "WhatsApp",
  demo: "Demo del tablero",
  otro: "Otro",
};

/** Resultado de una actividad, del mejor al peor. */
export const RESULTADOS: Record<ResultadoActividad, { nombre: string; color: string }> = {
  avanza: { nombre: "Avanzó: hay un acuerdo", color: "var(--m-rad)" },
  interesado: { nombre: "Interesado, sin compromiso", color: "var(--teal)" },
  objecion: { nombre: "Puso una objeción", color: "var(--warn)" },
  sin_respuesta: { nombre: "No se logró contactar", color: "var(--muted)" },
  no_interesado: { nombre: "No está interesado", color: "var(--bad)" },
};

/** Canal sugerido para la actividad que cumple una tarea de cierto tipo. */
export const canalDeTarea = (tipo: Tarea["tipo"]): Canal =>
  tipo === "propuesta" ? "correo" : tipo === "otro" ? "llamada" : tipo;

export const cop = (n: number | null | undefined) => "$ " + Math.round(Number(n) || 0).toLocaleString("es-CO");
export const copCorto = (n: number) => {
  const v = Number(n) || 0;
  if (v >= 1e9) return "$ " + (v / 1e9).toLocaleString("es-CO", { maximumFractionDigits: 1 }) + " mil M";
  if (v >= 1e6) return "$ " + (v / 1e6).toLocaleString("es-CO", { maximumFractionDigits: 1 }) + " M";
  return cop(v);
};

/** Fecha local de Colombia en formato AAAA-MM-DD. */
export const hoy = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
export const sumarDias = (iso: string, d: number) => {
  const f = new Date(iso + "T12:00:00");
  f.setDate(f.getDate() + d);
  return f.toISOString().slice(0, 10);
};
export const fecha = (iso: string | null | undefined) =>
  iso ? new Date(iso.length === 10 ? iso + "T12:00:00" : iso).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" }) : "—";
export const fechaHora = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("es-CO", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
export const diasDesde = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));

export function vencimiento(t: Pick<Tarea, "vence" | "hecha">) {
  if (t.hecha) return { txt: "Hecha", cls: "ok" };
  const h = hoy();
  if (t.vence < h) return { txt: "Vencida · " + fecha(t.vence), cls: "bad" };
  if (t.vence === h) return { txt: "Hoy", cls: "warn" };
  return { txt: fecha(t.vence), cls: "" };
}

/**
 * Descarga filas como CSV con separador ; (Excel en español). Toda descarga pasa por aquí y queda en
 * Seguridad › Auditoría › Descargas y consultas (quién, qué archivo y cuántas filas; la primera fila son los títulos).
 */
export function descargarCSV(nombre: string, filas: (string | number | boolean | null | undefined)[][]) {
  registrarAcceso("exportar", nombre.split(/[-_.]/)[0] || nombre, "", nombre, Math.max(0, filas.length - 1));
  const csv = "﻿" + filas.map((f) => f.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}
