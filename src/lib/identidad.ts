// Capa de identidad del lado de la página: todo lo de cuentas pasa por aquí.
// - Lo de la propia persona (cambiar su contraseña) usa el cliente del servicio de inicio de sesión (hoy Supabase).
// - La administración de usuarios va al servidor (/api/usuarios), que es quien tiene la clave de administración.
// Para cambiar de proveedor de inicio de sesión se cambia este archivo y functions/_identidad. Ver docs/identidad.md.
import { supabase, errorText } from "./supabase";
import type { Rol } from "./types";

export type AccionUsuario =
  | { accion: "crear"; correo: string; nombre: string; cargo: string; rol: Rol; modo: "invitacion" | "clave"; clave?: string }
  | { accion: "editar"; id: string; nombre?: string; cargo?: string; rol?: Rol; activo?: boolean; correo?: string }
  | { accion: "clave"; id: string; modo: "enlace" | "temporal"; clave?: string }
  | { accion: "eliminar"; id: string; reasignar_a?: string | null }
  | { accion: "quitar_codigo"; id: string };

export type Respuesta = { ok?: boolean; error?: string; aviso?: string; correo?: string; id?: string };

/** Envía una acción de administración de usuarios al servidor. Nunca lanza: devuelve { error } si falla. */
export async function gestionarUsuario(datos: AccionUsuario): Promise<Respuesta> {
  try {
    const { data } = await supabase.auth.getSession();
    const r = await fetch("/api/usuarios", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
      body: JSON.stringify(datos),
    });
    const res = (await r.json().catch(() => ({}))) as Respuesta;
    if (!r.ok || !res.ok) {
      if (r.status === 404) return { error: "El servidor aún no tiene la gestión de usuarios. Vuelva a publicar el CRM en Cloudflare." };
      return { error: res.error || "No se pudo hacer el cambio." };
    }
    return res;
  } catch {
    return { error: "No hay conexión con el servidor. Intente de nuevo." };
  }
}

/** ¿El servidor tiene la clave para administrar cuentas? null = no se pudo saber (p. ej. con npm run dev). */
export async function servidorConfigurado(): Promise<boolean | null> {
  try {
    const r = await fetch("/api/usuarios");
    if (!r.ok) return null;
    return Boolean(((await r.json()) as { configurado?: boolean }).configurado);
  } catch {
    return null;
  }
}

/** Reglas de contraseña (las mismas del servidor). Devuelve el problema o "" si está bien. */
export function problemaClave(clave: string): string {
  if (clave.length < 8) return "La contraseña debe tener al menos 8 caracteres.";
  if (clave.length > 72) return "La contraseña es demasiado larga (máximo 72 caracteres).";
  if (!/[a-zA-Z]/.test(clave) || !/[0-9]/.test(clave)) return "La contraseña debe tener letras y números.";
  return "";
}

/** Contraseña temporal aleatoria, fácil de dictar (sin letras que se confunden). */
export function generarClaveTemporal(): string {
  const letras = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
  const numeros = "23456789";
  const n = new Uint32Array(12);
  crypto.getRandomValues(n);
  const parte = (desde: number, hasta: number, abc: string) => Array.from(n.slice(desde, hasta), (x) => abc[x % abc.length]).join("");
  return `${parte(0, 4, letras)}-${parte(4, 8, letras)}-${parte(8, 12, numeros)}`;
}

/** La persona crea su propia contraseña (al entrar con una temporal, una invitación o un enlace de recuperación). */
export async function cambiarMiClave(clave: string): Promise<string> {
  const p = problemaClave(clave);
  if (p) return p;
  const { error } = await supabase.auth.updateUser({ password: clave });
  if (error) {
    if (/same|different/i.test(error.message)) return "Use una contraseña distinta a la anterior.";
    return errorText(error);
  }
  await supabase.rpc("clave_cambiada");
  return "";
}
