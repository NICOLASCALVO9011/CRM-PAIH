import { supabase } from "./supabase";
import type { Tarea } from "./types";

/** Borrador de correo que devuelve el asistente. */
export interface CorreoIA {
  destinatario: string;
  asunto: string;
  cuerpo: string;
}

/** Siguiente paso sugerido, listo para convertirse en tarea. */
export interface PasoIA {
  titulo: string;
  tipo: Tarea["tipo"];
  en_dias: number;
  por_que: string;
}

export interface AnalisisIA {
  resumen: string;
  senales_a_favor: string[];
  riesgos: string[];
  siguiente_paso: PasoIA;
  correo: CorreoIA;
}

export type ResultadoIA = { tipo: "analisis"; resultado: AnalisisIA } | { tipo: "correo"; resultado: CorreoIA };

/** Consulta guardada (tabla asistente_uso). */
export interface UsoIA {
  id: string;
  creado_en: string;
  perfil_id: string | null;
  oportunidad_id: string;
  tipo: "analisis" | "correo";
  indicacion: string;
  estado: "pendiente" | "listo" | "error";
  modelo: string;
  resultado: AnalisisIA | CorreoIA | null;
}

export interface EstadoIA {
  activo: boolean;
  permiso: boolean;
  modelo: string;
  tope_mes: number;
  tope_dia: number;
  usadas_mes: number;
  usadas_hoy: number;
}

export const MODELOS_IA: Record<string, { nombre: string; ayuda: string }> = {
  "claude-opus-5-5": { nombre: "Claude Opus 5.5 (más preciso)", ayuda: "Análisis más fino. Cerca de US$0,05 por consulta." },
  "claude-sonnet-5-5": { nombre: "Claude Sonnet 5.5 (más económico)", ayuda: "Más rápido y cerca de la mitad del costo." },
};

/** Pide al servidor (Cloudflare) un análisis o un correo. La clave de la IA nunca pasa por el navegador. */
export async function pedirAsistente(oportunidadId: string, tipo: "analisis" | "correo", indicacion = ""): Promise<ResultadoIA> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Su sesión venció. Entre de nuevo.");
  let r: Response;
  try {
    r = await fetch("/api/asistente", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ oportunidad_id: oportunidadId, tipo, indicacion }),
    });
  } catch {
    throw new Error("No hay conexión con el servidor. Revise internet e intente de nuevo.");
  }
  const body = (await r.json().catch(() => null)) as ({ error?: string } & Partial<ResultadoIA>) | null;
  if (r.status === 404 || (!body && !r.ok)) {
    throw new Error("El asistente solo funciona en el sitio publicado en Cloudflare (no con «npm run dev»).");
  }
  if (!r.ok || !body?.resultado) throw new Error(body?.error || "No pude hablar con la IA. Intente de nuevo.");
  return body as ResultadoIA;
}

/** Fecha (AAAA-MM-DD, hora de Colombia) dentro de n días. */
export function enDias(n: number): string {
  const d = new Date(Date.now() + Math.max(0, Math.min(60, Math.round(n || 0))) * 86400000);
  return d.toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
}
