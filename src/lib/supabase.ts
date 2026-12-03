import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const configured = Boolean(url && key);

export const supabase = createClient(url || "http://localhost", key || "sin-configurar", {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

/** Convierte un error de Supabase/Postgres en un mensaje legible. */
export function errorText(e: unknown): string {
  if (!e) return "";
  const m = typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
  if (/row-level security|permission denied|42501/i.test(m)) return "No tiene permiso para esta acción.";
  if (/duplicate key.*contactos_un_gerente/i.test(m)) return "Esta entidad ya tiene un gerente marcado.";
  if (/Failed to fetch|NetworkError/i.test(m)) return "No hay conexión con el servidor. Revise internet e intente de nuevo.";
  if (/Invalid login credentials/i.test(m)) return "Correo o contraseña incorrectos.";
  if (/rate limit|too many requests|429/i.test(m)) return "Demasiados intentos seguidos. Espere unos minutos e intente de nuevo.";
  return m;
}
