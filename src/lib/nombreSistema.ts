import { useEffect, useState } from "react";
import { supabase } from "./supabase";

/** Nombre del sistema por defecto, si el administrador no lo ha cambiado (Configuración › Sistema). */
export const NOMBRE_POR_DEFECTO = "CRM PAIH";
const CLAVE = "nombre_sistema";
const EVENTO = "nombre-sistema";

/** Último nombre conocido en este equipo: la pantalla de ingreso lo muestra antes de tener sesión. */
export function nombreGuardado(): string {
  try {
    return localStorage.getItem(CLAVE) || NOMBRE_POR_DEFECTO;
  } catch {
    return NOMBRE_POR_DEFECTO;
  }
}

/** Guarda el nombre en el equipo, cambia el título de la pestaña y avisa a las pantallas abiertas. */
export function aplicarNombreSistema(nombre: string) {
  const n = nombre.trim() || NOMBRE_POR_DEFECTO;
  try {
    localStorage.setItem(CLAVE, n);
  } catch {
    /* modo privado: solo no se recuerda */
  }
  document.title = n;
  window.dispatchEvent(new CustomEvent(EVENTO, { detail: n }));
}

/**
 * Nombre del sistema para el menú y el título. Con `consultar`, lo trae de la base (requiere sesión);
 * sin la migración 20270225 en la base, se queda con el nombre por defecto.
 */
export function useNombreSistema(consultar = false): string {
  const [nombre, setNombre] = useState(nombreGuardado);
  useEffect(() => {
    document.title = nombre;
    const oir = (e: Event) => setNombre((e as CustomEvent<string>).detail);
    window.addEventListener(EVENTO, oir);
    return () => window.removeEventListener(EVENTO, oir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!consultar) return;
    let vivo = true;
    supabase.rpc("nombre_sistema").then(({ data, error }) => {
      if (vivo && !error && typeof data === "string" && data.trim()) aplicarNombreSistema(data);
    });
    return () => {
      vivo = false;
    };
  }, [consultar]);
  return nombre;
}
