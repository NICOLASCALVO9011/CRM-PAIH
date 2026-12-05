import { VARIABLES } from "./plantillas";

export interface PlantillaWhatsApp {
  id: string;
  nombre: string;
  titulo: string;
  idioma: string;
  categoria: "utility" | "marketing";
  uso: "clientes" | "avisos";
  cuerpo: string;
  variables: string[];
  activa: boolean;
}

export type EstadoMensaje = "pendiente" | "enviando" | "enviado" | "entregado" | "leido" | "error" | "recibido";

export interface MensajeWhatsApp {
  id: string;
  direccion: "saliente" | "entrante";
  tipo: "plantilla" | "texto" | "aviso" | "entrante";
  telefono: string;
  nombre_remitente: string;
  contacto_id: string | null;
  entidad_id: string | null;
  oportunidad_id: string | null;
  responsable_id: string | null;
  autor_id: string | null;
  plantilla: string;
  texto: string;
  estado: EstadoMensaje;
  error: string;
  leido_en: string | null;
  creado_en: string;
}

export interface Conversacion {
  telefono: string;
  contacto_id: string | null;
  contacto: string | null;
  entidad_id: string | null;
  entidad: string | null;
  oportunidad_id: string | null;
  responsable_id: string | null;
  nombre_remitente: string | null;
  ultimo_texto: string;
  ultima_direccion: "saliente" | "entrante";
  ultimo_estado: EstadoMensaje;
  ultimo_en: string;
  ultima_entrante: string | null;
  ventana_abierta: boolean;
  sin_leer: number;
  mensajes: number;
}

export interface EstadoWhatsApp {
  activo: boolean;
  proveedor?: "meta" | "zernio";
  zernio_cuenta?: boolean;
  zernio_api_key?: boolean;
  zernio_secreto?: boolean;
  numero_id: boolean;
  token: boolean;
  app_secret: boolean;
  verify_token: boolean;
  pg_net: boolean;
  tarea_programada: boolean;
  plantilla_avisos: boolean;
  plantillas_clientes: number;
  ultimo_webhook: string | null;
  webhooks_rechazados: number;
  ultimo_rechazo: string | null;
  pendientes: number;
  errores_7d: number;
  ultimo_error: { en: string; error: string } | null;
  equipo_con_avisos: number;
}

/** Qué dato del CRM puede ir en cada {{n}} de una plantilla. */
export const VARIABLES_WHATSAPP: [string, string][] = [
  ...VARIABLES,
  ["destinatario", "Nombre de quien recibe el aviso (solo avisos al equipo)"],
  ["aviso", "Texto del aviso (solo avisos al equipo)"],
  ["libre", "Lo escribe el comercial al enviar"],
];
export const nombreVariable = (v: string) => VARIABLES_WHATSAPP.find(([k]) => k === v)?.[1] ?? v;

export const ESTADOS_MENSAJE: Record<EstadoMensaje, { texto: string; clase: string }> = {
  pendiente: { texto: "En cola", clase: "pendiente" },
  enviando: { texto: "Enviando", clase: "pendiente" },
  enviado: { texto: "Enviado ✓", clase: "enviada" },
  entregado: { texto: "Entregado ✓✓", clase: "enviada" },
  leido: { texto: "Leído ✓✓", clase: "ok" },
  error: { texto: "No enviado", clase: "bad" },
  recibido: { texto: "Recibido", clase: "ok" },
};

export const CATEGORIAS: Record<PlantillaWhatsApp["categoria"], string> = {
  utility: "Utilidad (seguimiento, confirmaciones)",
  marketing: "Marketing (presentación, ofertas)",
};

/** 573001234567 → +57 300 123 4567 */
export function formatoNumero(n: string) {
  const m = /^57(3\d{2})(\d{3})(\d{4})$/.exec(n);
  return m ? `+57 ${m[1]} ${m[2]} ${m[3]}` : "+" + n;
}

/** Mismo criterio que la base (numero_whatsapp): celular de Colombia, o de otro país escrito con +. */
export function numeroWhatsApp(t: string | null | undefined): string | null {
  if (!t) return null;
  for (const parte of t.split(/[/,;|]|\sy\s|\so\s/)) {
    let d = parte.replace(/\D/g, "");
    if (d.startsWith("00")) d = d.slice(2);
    if (/^3\d{9}$/.test(d)) return "57" + d;
    if (/^573\d{9}$/.test(d)) return d;
    if (parte.trim().startsWith("+") && !d.startsWith("57") && /^[1-9]\d{7,14}$/.test(d)) return d;
  }
  return null;
}

/** Variables {{1}}, {{2}}… llenas con los valores, para la vista previa. */
export function vistaPrevia(cuerpo: string, valores: string[]) {
  return cuerpo.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n: string) => valores[Number(n) - 1]?.trim() || `{{${n}}}`);
}

/** Cuenta las variables {{n}} de un texto. */
export const cuentaVariables = (cuerpo: string) => Math.max(0, ...[...cuerpo.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])));

/** Horas que quedan para responder con texto libre (ventana de 24 horas desde el último mensaje del cliente). */
export function horasVentana(ultimaEntrante: string | null) {
  if (!ultimaEntrante) return 0;
  return Math.max(0, 24 - (Date.now() - new Date(ultimaEntrante).getTime()) / 3600000);
}
