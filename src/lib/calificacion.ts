import type { Etapa } from "./types";

/** Un criterio de la calificación (tabla calificacion_criterios). */
export interface CriterioCalificacion {
  id: string;
  nombre: string;
  pregunta: string;
  guia: string;
  ejemplo: string;
  peso: number;
  orden: number;
  activo: boolean;
}

export type EstadoCriterio = "si" | "parcial" | "no";

/** Lo que el vendedor marcó en un criterio de una oportunidad (tabla oportunidad_calificacion). */
export interface RespuestaCalificacion {
  oportunidad_id: string;
  criterio_id: string;
  estado: EstadoCriterio;
  evidencia: string;
  actualizado_por: string | null;
  actualizado_en: string;
}

export type NivelCierre = "cerca" | "duda" | "lejos";
export type Lectura = "optimista" | "coherente" | "conservador";

/** Una fila de la vista calificacion_oportunidades. */
export interface FilaCalificacion {
  oportunidad_id: string;
  entidad_id: string;
  titulo: string;
  etapa: Etapa;
  valor_mensual: number;
  probabilidad: number;
  responsable_id: string | null;
  cierre_estimado: string | null;
  puntaje_criterios: number;
  senales: number;
  salud: number;
  razones_salud: string[];
  propuesta_vista: boolean;
  puntaje: number;
  nivel: NivelCierre;
  brecha: number;
  lectura: Lectura;
  probabilidad_etapa: number;
  faltan: string[];
  respondidos: number;
  calificada_en: string | null;
}

/** configuracion.calificacion */
export interface ConfigCalificacion {
  exigir: boolean;
  minimos: Partial<Record<Etapa, number>>;
  cerca: number;
  duda: number;
  peso_senales: number;
  brecha_optimismo: number;
}

export const CONFIG_CALIFICACION_POR_DEFECTO: ConfigCalificacion = {
  exigir: false,
  minimos: { demo: 20, propuesta: 40, negociacion: 60 },
  cerca: 70,
  duda: 40,
  peso_senales: 25,
  brecha_optimismo: 25,
};

/** Etapas a las que se les puede exigir un puntaje mínimo para entrar. */
export const ETAPAS_CON_MINIMO: Etapa[] = ["contacto", "demo", "propuesta", "negociacion", "ganada"];

export const NIVEL_CIERRE: Record<NivelCierre, { nombre: string; color: string; emoji: string }> = {
  cerca: { nombre: "Cerca", color: "var(--m-rad)", emoji: "🟢" },
  duda: { nombre: "En duda", color: "var(--warn)", emoji: "🟡" },
  lejos: { nombre: "Lejos", color: "var(--bad)", emoji: "🔴" },
};

export const LECTURA: Record<Lectura, { nombre: string; ayuda: string; color: string }> = {
  optimista: { nombre: "Optimista", ayuda: "El vendedor declara más probabilidad de la que muestra la calificación.", color: "var(--bad)" },
  coherente: { nombre: "Coherente", ayuda: "La probabilidad declarada y la calificación dicen lo mismo.", color: "var(--m-rad)" },
  conservador: { nombre: "Conservador", ayuda: "La calificación es mejor que la probabilidad declarada.", color: "var(--m-inv)" },
};

export const ESTADOS: { id: EstadoCriterio; nombre: string }[] = [
  { id: "si", nombre: "Sí" },
  { id: "parcial", nombre: "A medias" },
  { id: "no", nombre: "No" },
];

/** Puntaje de los criterios (0 a 100): Sí = peso completo, A medias = la mitad. Igual que puntaje_criterios() en la base. */
export function puntajeCriterios(criterios: CriterioCalificacion[], respuestas: RespuestaCalificacion[]) {
  const activos = criterios.filter((c) => c.activo);
  const total = activos.reduce((s, c) => s + c.peso, 0);
  if (!total) return 0;
  const logrado = activos.reduce((s, c) => {
    const r = respuestas.find((x) => x.criterio_id === c.id);
    return s + (r?.estado === "si" ? c.peso : r?.estado === "parcial" ? c.peso / 2 : 0);
  }, 0);
  return Math.round((100 * logrado) / total);
}

export function nivelDe(puntaje: number, cfg: ConfigCalificacion): NivelCierre {
  return puntaje >= cfg.cerca ? "cerca" : puntaje >= cfg.duda ? "duda" : "lejos";
}

/** Une la configuración guardada con los valores por defecto (por si falta alguna llave). */
export function configCalificacion(v: unknown): ConfigCalificacion {
  const c = (v && typeof v === "object" ? v : {}) as Partial<ConfigCalificacion>;
  return { ...CONFIG_CALIFICACION_POR_DEFECTO, ...c, minimos: { ...(c.minimos ?? CONFIG_CALIFICACION_POR_DEFECTO.minimos) } };
}
