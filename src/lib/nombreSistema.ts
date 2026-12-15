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

/**
 * Nombre de la empresa: el nombre del sistema sin «CRM» o «Sistema» al inicio («CRM PAIH» → «PAIH»).
 * Es el que se usa donde se habla de quien vende: «un asesor de …», «Tableros …», propuesta, WhatsApp.
 * Misma regla que public.empresa_de() en la base (migración 20270405000000_nombre_en_todo.sql).
 */
export function nombreEmpresa(nombreSistema: string): string {
  const n = nombreSistema.trim();
  const sin = n.replace(/^\s*(crm|sistema)(\s+de)?\s+/i, "").replace(/\s+crm\s*$/i, "").trim();
  return sin || n;
}

export function useNombreEmpresa(consultar = false): string {
  return nombreEmpresa(useNombreSistema(consultar));
}

export interface IdentidadPublica {
  sistema: string;
  empresa: string;
  logo: string | null;
}

/**
 * Nombre y logo para las páginas sin sesión (formulario de contacto, propuesta en línea). Mientras llega la
 * respuesta usa el último nombre guardado en el equipo; sin la migración 20270405 se queda con ese.
 */
export function useIdentidadPublica(): IdentidadPublica {
  const [id, setId] = useState<IdentidadPublica>(() => {
    const s = nombreGuardado();
    return { sistema: s, empresa: nombreEmpresa(s), logo: null };
  });
  useEffect(() => {
    let vivo = true;
    supabase.rpc("identidad_publica").then(({ data, error }) => {
      if (!vivo || error || !data || typeof data !== "object") return;
      const d = data as Partial<IdentidadPublica>;
      const sistema = typeof d.sistema === "string" && d.sistema.trim() ? d.sistema.trim() : nombreGuardado();
      setId({
        sistema,
        empresa: typeof d.empresa === "string" && d.empresa.trim() ? d.empresa.trim() : nombreEmpresa(sistema),
        logo: typeof d.logo === "string" && d.logo ? d.logo : null,
      });
      document.title = sistema;
    });
    return () => {
      vivo = false;
    };
  }, []);
  return id;
}
