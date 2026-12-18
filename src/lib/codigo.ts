// Código del celular (segundo paso al ingresar, con una app autenticadora). Lo de la propia persona pasa por aquí.
// Hoy usa la verificación en dos pasos (MFA TOTP) de Supabase Auth. Para cambiar de proveedor se cambia este archivo,
// nivel_sesion() y codigos_activos() en la base (migración 20270510000000_codigo_celular.sql). Ver docs/identidad.md.
import { supabase, errorText } from "./supabase";

export interface EstadoCodigo {
  /** Su rol debe ingresar con el código (Seguridad › Acceso › Código del celular). */
  exigido: boolean;
  /** Ya tiene un código activo. */
  activo: boolean;
}

/** null = no hay que pedir nada (o la actualización de la base aún no está aplicada). */
export type Pedir = "verificar" | "activar" | null;

/** ¿Qué hay que pedirle a esta sesión antes de dejarla entrar? */
export async function quePedir(): Promise<Pedir> {
  const { data: estado, error } = await supabase.rpc("estado_codigo");
  if (error || !estado) return null;
  // La base dice el nivel de la sesión tal como ella lo ve (es quien aplica la regla).
  const e = estado as EstadoCodigo & { nivel?: string };
  if (e.nivel === "aal2") return null;
  // Con un código activo se pide siempre (aunque su rol no lo exija): así lo eligió la persona.
  if (e.activo) return "verificar";
  return e.exigido ? "activar" : null;
}

const limpiarCodigo = (c: string) => c.replace(/\D/g, "").slice(0, 6);

function mensaje(e: unknown): string {
  const t = errorText(e);
  if (/invalid|expired|incorrect/i.test(t)) return "El código no es correcto o ya cambió. Escriba el que muestra la app en este momento.";
  if (/rate|too many/i.test(t)) return "Demasiados intentos seguidos. Espere un minuto e intente de nuevo.";
  return t;
}

/** Verifica el código de la app con el código ya activo. Devuelve el error o "". */
export async function verificarCodigo(codigo: string): Promise<string> {
  const code = limpiarCodigo(codigo);
  if (code.length !== 6) return "Escriba los 6 números que muestra la app.";
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return mensaje(error);
  const factor = data.totp[0];
  if (!factor) return "Su cuenta no tiene un código activo. Pida al administrador que revise Seguridad › Acceso.";
  const r = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  return r.error ? mensaje(r.error) : "";
}

export interface Inscripcion {
  id: string;
  /** Imagen del código QR para escanear con la app. */
  qr: string;
  /** La misma clave en letras, por si no se puede escanear. */
  secreto: string;
}

/** Empieza a activar un código nuevo: devuelve el QR. Borra intentos anteriores que quedaron a medias. */
export async function empezarActivacion(nombre: string): Promise<{ inscripcion?: Inscripcion; error?: string }> {
  const lista = await supabase.auth.mfa.listFactors();
  for (const f of lista.data?.all ?? []) {
    if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `${nombre} ${new Date().toISOString().slice(0, 16)}`, issuer: nombre });
  if (error || !data) return { error: mensaje(error) };
  return { inscripcion: { id: data.id, qr: data.totp.qr_code, secreto: data.totp.secret } };
}

/** Termina de activar el código con el primer número que muestra la app. */
export async function terminarActivacion(id: string, codigo: string): Promise<string> {
  const code = limpiarCodigo(codigo);
  if (code.length !== 6) return "Escriba los 6 números que muestra la app.";
  const r = await supabase.auth.mfa.challengeAndVerify({ factorId: id, code });
  if (r.error) return mensaje(r.error);
  await supabase.rpc("registrar_codigo_activado");
  return "";
}
