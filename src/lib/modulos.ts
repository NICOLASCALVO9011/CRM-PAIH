import type { Permiso } from "./permisos";

/**
 * Módulos del sistema y el menú de cada uno.
 *
 * El sistema crece por módulos (CRM, ERP, Agente comercial y Administración). Cada módulo tiene su
 * propio menú de opciones; la barra superior muestra los módulos y la segunda barra, las opciones del módulo activo.
 *
 * Para agregar una opción o un módulo nuevo basta agregarlo aquí (y su ruta en App.tsx). Una opción se ve solo si el
 * rol tiene el permiso; un módulo se ve solo si tiene al menos una opción visible. Este archivo no depende de la base
 * de datos: es portable a cualquier ambiente.
 */

export type ModuloId = "crm" | "erp" | "agente" | "admin";

/** Lo que se necesita saber del usuario para decidir qué ve. */
export interface Acceso {
  puede: (p: Permiso) => boolean;
  esAdmin: boolean;
}

export interface Opcion {
  /** Ruta de la opción. */
  ruta: string;
  titulo: string;
  /** Quién la ve. Sin esto, la ve todo usuario activo. */
  visible?: (a: Acceso) => boolean;
  /** Otras rutas que pertenecen a esta opción (detalle de una oportunidad, importar, etc.). */
  incluye?: string[];
  /** Contador que se pinta junto al título. */
  aviso?: "propuestas" | "whatsapp";
}

export interface Modulo {
  id: ModuloId;
  titulo: string;
  /** Texto corto bajo el nombre del sistema cuando el módulo está activo. */
  descripcion: string;
  opciones: Opcion[];
}

const con = (p: Permiso) => (a: Acceso) => a.puede(p);
const algunoDe = (...ps: Permiso[]) => (a: Acceso) => ps.some((p) => a.puede(p));

export const MODULOS: Modulo[] = [
  {
    id: "crm",
    titulo: "CRM",
    descripcion: "Oportunidades y propuestas",
    opciones: [
      { ruta: "/", titulo: "Inicio" },
      { ruta: "/embudo", titulo: "Embudo", visible: con("embudo"), incluye: ["/oportunidades"] },
      { ruta: "/entidades", titulo: "Entidades", visible: con("entidades") },
      { ruta: "/visitas", titulo: "Visitas", visible: con("visitas") },
      { ruta: "/propuestas", titulo: "Propuestas", visible: con("propuestas"), aviso: "propuestas" },
      { ruta: "/tareas", titulo: "Tareas", visible: con("tareas") },
      { ruta: "/pronostico", titulo: "Pronóstico", visible: con("pronostico") },
      { ruta: "/plan", titulo: "Plan anual", visible: con("gerencia") },
      { ruta: "/informes", titulo: "Informes", visible: con("informes") },
      { ruta: "/calificacion", titulo: "Calificación", visible: con("gerencia") },
      { ruta: "/whatsapp", titulo: "WhatsApp", visible: con("whatsapp"), aviso: "whatsapp" },
      { ruta: "/comisiones", titulo: "Comisiones", visible: con("comisiones") },
    ],
  },
  {
    id: "erp",
    titulo: "ERP",
    descripcion: "Facturación, tesorería y contabilidad",
    opciones: [
      { ruta: "/erp/terceros", titulo: "Terceros", visible: algunoDe("terceros", "contabilidad") },
      { ruta: "/erp/contratos", titulo: "Contratos", visible: algunoDe("facturacion", "contabilidad") },
      { ruta: "/erp/facturas", titulo: "Facturas", visible: algunoDe("facturacion", "contabilidad") },
      { ruta: "/erp/cartera", titulo: "Cartera", visible: algunoDe("facturacion", "tesoreria", "contabilidad") },
      { ruta: "/erp/tesoreria", titulo: "Tesorería", visible: algunoDe("tesoreria", "contabilidad") },
      { ruta: "/erp/conciliacion", titulo: "Conciliación", visible: algunoDe("tesoreria", "contabilidad") },
      { ruta: "/erp/flujo", titulo: "Flujo de caja", visible: algunoDe("tesoreria", "contabilidad") },
      { ruta: "/erp/emisor", titulo: "Emisor", visible: algunoDe("facturacion", "contabilidad") },
      { ruta: "/erp/cuentas", titulo: "Plan de cuentas", visible: con("contabilidad") },
    ],
  },
  {
    id: "agente",
    titulo: "Agente",
    descripcion: "Agente comercial con IA",
    opciones: [
      { ruta: "/agente/prospectos", titulo: "Prospectos", visible: con("agente") },
      { ruta: "/agente/corridas", titulo: "Corridas", visible: con("agente") },
      { ruta: "/agente/configuracion", titulo: "Configuración del agente", visible: con("gerencia") },
    ],
  },
  {
    id: "admin",
    titulo: "Administración",
    descripcion: "Configuración y seguridad",
    opciones: [
      { ruta: "/configuracion", titulo: "Configuración", incluye: ["/tarifas"] },
      { ruta: "/seguridad", titulo: "Seguridad", visible: (a) => a.esAdmin },
    ],
  },
];

/** Opciones del módulo que este usuario puede ver. */
export function opcionesVisibles(m: Modulo, a: Acceso): Opcion[] {
  return m.opciones.filter((o) => !o.visible || o.visible(a));
}

/** Módulos con al menos una opción visible para este usuario. */
export function modulosVisibles(a: Acceso): Modulo[] {
  return MODULOS.filter((m) => opcionesVisibles(m, a).length > 0);
}

const bajo = (ruta: string, base: string) => (base === "/" ? ruta === "/" : ruta === base || ruta.startsWith(base + "/"));

/** ¿La ruta pertenece a esta opción? */
export function opcionActiva(o: Opcion, ruta: string): boolean {
  return bajo(ruta, o.ruta) || (o.incluye ?? []).some((b) => bajo(ruta, b));
}

/** Módulo al que pertenece la ruta (por defecto el CRM, que es el inicio). */
export function moduloDeRuta(ruta: string): Modulo {
  if (bajo(ruta, "/erp")) return MODULOS.find((m) => m.id === "erp")!;
  if (bajo(ruta, "/agente")) return MODULOS.find((m) => m.id === "agente")!;
  return MODULOS.find((m) => m.opciones.some((o) => opcionActiva(o, ruta))) ?? MODULOS[0];
}

/** Primera opción del módulo que el usuario puede abrir: a dónde lleva el botón del módulo. */
export function entradaModulo(m: Modulo, a: Acceso): string {
  return opcionesVisibles(m, a)[0]?.ruta ?? "/";
}
