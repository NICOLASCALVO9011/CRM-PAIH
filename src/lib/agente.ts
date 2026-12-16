import { supabase } from "./supabase";

/**
 * Agente comercial con IA (tramo 1: prospectar). Tipos, etiquetas y la llamada al servidor.
 * La lógica de la investigación vive en functions/_agente/investigar.ts y la de la base de datos en
 * supabase/migrations/20270420000000_agente_comercial.sql. Ver docs/agente.md.
 */

export type EstadoProspecto = "en_cola" | "investigado" | "aprobado" | "descartado" | "error" | "reintentar";
export type Clase = "A" | "B" | "C";

export interface ConfigAgente {
  activo: boolean;
  modelo: string;
  dias: number[];
  hora: number;
  por_corrida: number;
  tope_mes: number;
  busquedas: number;
  departamentos: string[];
  min_camas: number;
  naturalezas: string[];
  complejidades: string[];
  perfil_ideal: string;
  sistema_objetivo: string;
  responsable_id: string | null;
}

export interface Investigacion {
  encaje: number;
  resumen: string;
  necesidades: string[];
  senales_a_favor: string[];
  senales_en_contra: string[];
  sistema_actual: string;
  usa_sistema_objetivo: "si" | "probable" | "no" | "desconocido";
  sitio_web: string;
  contacto: { tratamiento?: string; nombre: string; cargo: string; correo: string };
  fuentes: { titulo: string; url: string }[];
  siguiente_paso: string;
}

export interface CorreoAgente {
  asunto: string;
  cuerpo: string;
  destinatario?: string;
  tratamiento?: string;
  cargo?: string;
  correo?: string;
}

export interface Prospecto {
  id: string;
  codigo_habilitacion: string;
  nombre: string;
  nit_base: string;
  departamento: string;
  municipio: string;
  camas: number | null;
  complejidad: string;
  naturaleza: string;
  datos_reps: Record<string, unknown>;
  puntaje_reglas: number;
  razones_reglas: string[];
  estado: EstadoProspecto;
  puntaje_ia: number | null;
  puntaje: number | null;
  clasificacion: Clase | null;
  investigacion: Investigacion | null;
  correo: CorreoAgente | null;
  alerta: string;
  costo_usd: number;
  busquedas: number;
  error: string;
  investigado_en: string | null;
  entidad_id: string | null;
  oportunidad_id: string | null;
  revisado_en: string | null;
  motivo_descarte: string;
  correo_enviado_en: string | null;
  creado_en: string;
}

export interface Corrida {
  id: string;
  origen: "programada" | "manual";
  estado: "preparando" | "en_proceso" | "terminada" | "error";
  modelo: string;
  candidatos: number;
  investigados: number;
  errores: number;
  costo_usd: number;
  error: string;
  creado_en: string;
  enviada_en: string | null;
  terminada_en: string | null;
}

export interface EstadoAgente {
  usados_mes: number;
  costo_mes: number;
  por_revisar: number;
  en_curso: Corrida | null;
  ultima: Corrida | null;
  clave: boolean;
  url_crm: boolean;
  reps: number;
  proxima: string | null;
}

export const CLASES: Record<Clase, { nombre: string; ayuda: string; pill: string }> = {
  A: { nombre: "A · prioridad", ayuda: "70 puntos o más: buen tamaño y señales claras. Contactar esta semana.", pill: "ok" },
  B: { nombre: "B · posible", ayuda: "De 45 a 69 puntos: vale la pena, sin afán.", pill: "pendiente" },
  C: { nombre: "C · baja", ayuda: "Menos de 45 puntos: poco encaje o poca información.", pill: "borrador" },
};

export const ESTADOS: Record<EstadoProspecto, string> = {
  en_cola: "Investigando",
  investigado: "Por revisar",
  aprobado: "Aprobado",
  descartado: "Descartado",
  error: "Con error",
  reintentar: "Para reintentar",
};

export const ESTADO_CORRIDA: Record<Corrida["estado"], { nombre: string; pill: string }> = {
  preparando: { nombre: "Preparando", pill: "pendiente" },
  en_proceso: { nombre: "Investigando", pill: "enviada" },
  terminada: { nombre: "Terminada", pill: "ok" },
  error: { nombre: "Con error", pill: "bad" },
};

export const USA_SISTEMA: Record<Investigacion["usa_sistema_objetivo"], string> = {
  si: "Sí lo usa",
  probable: "Probablemente",
  no: "No lo usa",
  desconocido: "No se sabe",
};

export const DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

export const MODELOS_AGENTE: Record<string, { nombre: string; porProspecto: number }> = {
  "claude-opus-5-5": { nombre: "Claude Opus 5.5 (más preciso)", porProspecto: 0.11 },
  "claude-sonnet-5-5": { nombre: "Claude Sonnet 5.5 (más económico)", porProspecto: 0.07 },
};

export const NATURALEZAS_AGENTE: Record<string, string> = { publica: "Pública", privada: "Privada", mixta: "Mixta" };

export const usd = (n: number) => "US$ " + (Number(n) || 0).toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const horaTexto = (h: number) => {
  const am = h < 12;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:00 ${am ? "a. m." : "p. m."}`;
};

/** ¿El texto nombra el software de la entidad? (la base de datos tampoco deja aprobarlo). */
export function nombraSistema(texto: string, sistema: string | null | undefined): boolean {
  const s = (sistema ?? "").trim().toLowerCase();
  return s.length > 0 && texto.toLowerCase().includes(s);
}

/** Enlace para abrir el correo aprobado en el programa de correo de la persona. */
export function enlaceCorreo(c: CorreoAgente): string {
  const para = c.correo ? encodeURIComponent(c.correo) : "";
  return `mailto:${para}?subject=${encodeURIComponent(c.asunto)}&body=${encodeURIComponent(c.cuerpo)}`;
}

/** Pide al servidor (Cloudflare) iniciar una corrida o recoger resultados. La clave de la IA nunca pasa por el navegador. */
export async function pedirAgente(accion: "iniciar" | "revisar"): Promise<{ recogidos?: number; en_proceso?: number; enviados?: number; mensaje?: string }> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Su sesión venció. Entre de nuevo.");
  let r: Response;
  try {
    r = await fetch("/api/agente", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ accion }),
    });
  } catch {
    throw new Error("No hay conexión con el servidor. Revise internet e intente de nuevo.");
  }
  const body = (await r.json().catch(() => null)) as ({ error?: string } & Record<string, unknown>) | null;
  if (r.status === 404 || (!body && !r.ok)) throw new Error("El agente solo funciona en el sitio publicado en Cloudflare (no con «npm run dev»).");
  if (!r.ok) throw new Error(body?.error || "No pude hablar con el servidor. Intente de nuevo.");
  return (body ?? {}) as { recogidos?: number; en_proceso?: number; enviados?: number; mensaje?: string };
}
