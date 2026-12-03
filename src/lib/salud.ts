import { diasDesde, etapaFinal, hoy } from "./format";
import type { Etapa, Oportunidad } from "./types";

/** Días máximos recomendados en cada etapa abierta (Configuración › Reglas comerciales). */
export type LimitesEtapa = Partial<Record<Etapa, number>>;
export const LIMITES_POR_DEFECTO: LimitesEtapa = { prospecto: 20, contacto: 14, demo: 10, propuesta: 10, negociacion: 15 };

export interface ProximoPaso {
  titulo: string;
  vence: string;
}

export type Salud = "al_dia" | "enfriandose" | "fria" | "cerrada";

export const SALUD: Record<Salud, { nombre: string; color: string }> = {
  al_dia: { nombre: "Al día", color: "var(--m-rad)" },
  enfriandose: { nombre: "Enfriándose", color: "var(--warn)" },
  fria: { nombre: "Fría", color: "var(--bad)" },
  cerrada: { nombre: "Cerrada", color: "var(--muted)" },
};

/**
 * Qué tan caliente está una oportunidad:
 * fría si no tiene próximo paso o dobla los días de su etapa; enfriándose si los pasa o su próximo paso está vencido.
 */
export function saludDe(o: Pick<Oportunidad, "etapa" | "etapa_desde">, proximo: ProximoPaso | undefined, limites: LimitesEtapa) {
  const dias = diasDesde(o.etapa_desde);
  if (etapaFinal(o.etapa)) return { salud: "cerrada" as Salud, dias, limite: 0, motivo: "" };
  const limite = limites[o.etapa] ?? LIMITES_POR_DEFECTO[o.etapa] ?? 15;
  if (!proximo) return { salud: "fria" as Salud, dias, limite, motivo: "Sin próximo paso" };
  if (dias >= limite * 2) return { salud: "fria" as Salud, dias, limite, motivo: `${dias} días en la etapa (máximo ${limite})` };
  if (dias >= limite) return { salud: "enfriandose" as Salud, dias, limite, motivo: `${dias} días en la etapa (máximo ${limite})` };
  if (proximo.vence < hoy()) return { salud: "enfriandose" as Salud, dias, limite, motivo: "Próximo paso vencido" };
  return { salud: "al_dia" as Salud, dias, limite, motivo: "" };
}
