import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";

/**
 * Opciones de acceso (Seguridad › Acceso). Solo el administrador las cambia; la base lo exige con el
 * guardián proteger_acceso() y cada cambio queda en Seguridad › Auditoría.
 *
 * Portabilidad: las opciones son columnas de la tabla «configuracion» (fila 1). En otro ambiente basta con
 * que `cargarAcceso` y `guardarAcceso` lean y escriban esas columnas.
 */
export interface ConfigAcceso {
  /** Cerrar la sesión sola tras un tiempo sin uso. */
  inactividad_activa: boolean;
  /** Minutos sin uso antes de cerrar la sesión (5 a 480). */
  inactividad_minutos: number;
  /** Minutos de aviso previo con cuenta regresiva (1 a 10, menor que el tiempo). */
  inactividad_aviso: number;
  /** Roles que ingresan con el código del celular (admin, director, comercial). */
  codigo_roles: string[];
  /** Registrar descargas de archivos y fichas abiertas. */
  registro_accesos_activo: boolean;
  /** Filas descargadas por una persona en la ventana que disparan la alerta. */
  alerta_filas: number;
  /** Fichas abiertas por una persona en la ventana que disparan la alerta. */
  alerta_consultas: number;
  /** Ventana de tiempo de la alerta, en minutos. */
  alerta_minutos: number;
  /** Avisar por correo a los administradores. */
  alerta_correo: boolean;
  /** Sesiones abiertas a la vez por persona (0 = sin límite). */
  sesiones_max: number;
}

export const ACCESO_POR_DEFECTO: ConfigAcceso = {
  inactividad_activa: true,
  inactividad_minutos: 30,
  inactividad_aviso: 2,
  codigo_roles: ["admin", "director"],
  registro_accesos_activo: true,
  alerta_filas: 500,
  alerta_consultas: 100,
  alerta_minutos: 60,
  alerta_correo: true,
  sesiones_max: 0,
};

const COLUMNAS = Object.keys(ACCESO_POR_DEFECTO).join(", ");

/**
 * Lee las opciones. `faltan` lista las opciones cuya actualización de la base aún no está aplicada
 * (se usan sus valores por defecto mientras tanto).
 */
export async function cargarAcceso(): Promise<{ config: ConfigAcceso; faltan: (keyof ConfigAcceso)[]; error: string }> {
  const r = await supabase.from("configuracion").select(COLUMNAS).eq("id", 1).maybeSingle();
  if (!r.error) return { config: { ...ACCESO_POR_DEFECTO, ...((r.data as Partial<ConfigAcceso> | null) ?? {}) }, faltan: [], error: "" };
  if (!/column|does not exist|schema cache/i.test(r.error.message)) return { config: ACCESO_POR_DEFECTO, faltan: [], error: r.error.message };
  // Base con solo algunas partes aplicadas: se lee la fila completa y se completan las opciones que falten.
  const t = await supabase.from("configuracion").select("*").eq("id", 1).maybeSingle();
  if (t.error) return { config: ACCESO_POR_DEFECTO, faltan: [], error: t.error.message };
  const fila = (t.data ?? {}) as Record<string, unknown>;
  const config = { ...ACCESO_POR_DEFECTO } as Record<string, unknown>;
  const faltan: (keyof ConfigAcceso)[] = [];
  for (const k of Object.keys(ACCESO_POR_DEFECTO) as (keyof ConfigAcceso)[]) {
    if (k in fila) config[k] = fila[k];
    else faltan.push(k);
  }
  return { config: config as unknown as ConfigAcceso, faltan, error: "" };
}

export async function guardarAcceso(cambios: Partial<ConfigAcceso>) {
  return supabase.from("configuracion").update({ ...cambios, actualizado_en: new Date().toISOString() }).eq("id", 1);
}

/** Opciones de acceso para la sesión abierta. Se vuelven a leer cada 10 minutos y al volver a la pestaña. */
export function useConfigAcceso(activo = true) {
  const [config, setConfig] = useState<ConfigAcceso>(ACCESO_POR_DEFECTO);
  const recargar = useCallback(async () => {
    const r = await cargarAcceso();
    if (!r.error) setConfig(r.config);
  }, []);
  useEffect(() => {
    if (!activo) return;
    recargar();
    const t = setInterval(recargar, 10 * 60000);
    const vis = () => document.visibilityState === "visible" && recargar();
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("acceso-cambiado", recargar);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("acceso-cambiado", recargar);
    };
  }, [activo, recargar]);
  return config;
}

/** Avisa a la sesión abierta que las opciones cambiaron (después de guardar en Seguridad › Acceso). */
export function avisarCambioAcceso() {
  window.dispatchEvent(new Event("acceso-cambiado"));
}

/* ------------------------------------------------- Inactividad (en el navegador) */
const CLAVE_ACTIVIDAD = "crm_ultima_actividad";
const CLAVE_MOTIVO = "crm_motivo_salida";

/** Última vez que la persona usó el sistema, compartida entre pestañas del mismo navegador. */
export function ultimaActividad(): number {
  const v = Number(localStorage.getItem(CLAVE_ACTIVIDAD));
  return Number.isFinite(v) ? v : 0;
}
export function marcarActividad(t = Date.now()) {
  localStorage.setItem(CLAVE_ACTIVIDAD, String(t));
}
export const CLAVE_ACTIVIDAD_STORAGE = CLAVE_ACTIVIDAD;

/** Motivo del último cierre automático, para explicarlo en la pantalla de ingreso (se lee una sola vez). */
export function guardarMotivoSalida(motivo: string) {
  sessionStorage.setItem(CLAVE_MOTIVO, motivo);
}
export function leerMotivoSalida() {
  const m = sessionStorage.getItem(CLAVE_MOTIVO) ?? "";
  sessionStorage.removeItem(CLAVE_MOTIVO);
  return m;
}

/** «Chrome en Windows», «Safari en iPhone»… a partir del navegador que reporta la sesión. */
export function describirNavegador(ua: string): string {
  if (!ua) return "Navegador desconocido";
  const nav = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Navegador";
  const so = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  return so ? `${nav} en ${so}` : nav;
}
