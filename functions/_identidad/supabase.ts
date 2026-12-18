// Implementación de la capa de identidad con Supabase (Auth para las cuentas y PostgREST para la base).
// Es el ÚNICO archivo del servidor que conoce las direcciones de administración de Supabase Auth.

import { ErrorIdentidad, type BaseCRM, type ProveedorIdentidad } from "./tipos";

export interface EnvSupabase {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export const supabaseConfigurado = (env: EnvSupabase) =>
  Boolean(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY);

const cabeceras = (clave: string, token?: string) => {
  const h: Record<string, string> = { "Content-Type": "application/json", apikey: clave };
  if (token) h.Authorization = `Bearer ${token}`;
  else if (clave.startsWith("eyJ")) h.Authorization = `Bearer ${clave}`; // clave antigua (JWT)
  return h;
};

type ErrorAuth = { msg?: string; message?: string; error_code?: string; code?: string | number };

/** Traduce las respuestas de error de Supabase Auth a mensajes en español. */
async function fallaAuth(r: Response, accion: string): Promise<never> {
  const err = (await r.json().catch(() => ({}))) as ErrorAuth;
  const msg = `${err.msg || err.message || ""} ${err.error_code || ""}`;
  console.error(accion, r.status, msg);
  if (r.status === 401 || r.status === 403) throw new ErrorIdentidad(502, "La clave SUPABASE_SERVICE_ROLE_KEY de Cloudflare no es válida.");
  if (/already|registered|exists|email_exists/i.test(msg)) throw new ErrorIdentidad(400, "Ese correo ya tiene una cuenta en el servicio de inicio de sesión.");
  if (/weak|password/i.test(msg)) throw new ErrorIdentidad(400, "La contraseña es muy débil: use al menos 8 caracteres con letras y números.");
  if (r.status === 429) throw new ErrorIdentidad(429, "Se enviaron muchos correos seguidos. Intente en unos minutos.");
  if (r.status === 404) throw new ErrorIdentidad(404, "La cuenta ya no existe en el servicio de inicio de sesión.");
  throw new ErrorIdentidad(502, `El servicio de inicio de sesión no pudo ${accion}. Intente de nuevo.`);
}

export function proveedorSupabase(env: EnvSupabase): ProveedorIdentidad {
  const base = (env.VITE_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const servicio = cabeceras(env.SUPABASE_SERVICE_ROLE_KEY ?? "");
  const admin = async (metodo: string, ruta: string, cuerpo: unknown, accion: string) => {
    const r = await fetch(`${base}/auth/v1${ruta}`, { method: metodo, headers: servicio, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
    if (!r.ok) await fallaAuth(r, accion);
    return (await r.json().catch(() => ({}))) as { id?: string };
  };
  return {
    async invitar(correo, nombre, volverA) {
      const u = await admin("POST", `/invite?redirect_to=${encodeURIComponent(volverA)}`, { email: correo, data: { nombre } }, "enviar la invitación");
      if (!u.id) throw new ErrorIdentidad(502, "El servicio de inicio de sesión no devolvió la cuenta.");
      return u.id;
    },
    async crearConClave(correo, clave, nombre) {
      const u = await admin(
        "POST",
        "/admin/users",
        { email: correo, password: clave, email_confirm: true, user_metadata: { nombre }, app_metadata: { creado_en_crm: true } },
        "crear la cuenta",
      );
      if (!u.id) throw new ErrorIdentidad(502, "El servicio de inicio de sesión no devolvió la cuenta.");
      return u.id;
    },
    async cambiarCorreo(id, correo) {
      await admin("PUT", `/admin/users/${encodeURIComponent(id)}`, { email: correo, email_confirm: true }, "cambiar el correo");
    },
    async cambiarClave(id, clave) {
      await admin("PUT", `/admin/users/${encodeURIComponent(id)}`, { password: clave }, "cambiar la contraseña");
    },
    async enviarEnlaceClave(correo, volverA) {
      const r = await fetch(`${base}/auth/v1/recover?redirect_to=${encodeURIComponent(volverA)}`, {
        method: "POST",
        headers: cabeceras(env.VITE_SUPABASE_ANON_KEY ?? ""),
        body: JSON.stringify({ email: correo }),
      });
      if (!r.ok) await fallaAuth(r, "enviar el enlace");
    },
    async bloquear(id, bloqueado) {
      // 100 años equivale a «hasta que se desbloquee».
      await admin("PUT", `/admin/users/${encodeURIComponent(id)}`, { ban_duration: bloqueado ? "876000h" : "none" }, "cambiar el acceso");
    },
    async eliminar(id) {
      await admin("DELETE", `/admin/users/${encodeURIComponent(id)}`, undefined, "eliminar la cuenta");
    },
    async quitarCodigos(id) {
      const r = await fetch(`${base}/auth/v1/admin/users/${encodeURIComponent(id)}/factors`, { headers: servicio });
      if (!r.ok) await fallaAuth(r, "leer los códigos del celular");
      const lista = (await r.json().catch(() => [])) as { id: string }[];
      for (const f of Array.isArray(lista) ? lista : []) {
        await admin("DELETE", `/admin/users/${encodeURIComponent(id)}/factors/${encodeURIComponent(f.id)}`, undefined, "quitar el código del celular");
      }
      return Array.isArray(lista) ? lista.length : 0;
    },
  };
}

type ErrorBase = { code?: string; message?: string };

/** Errores de la base: los de las reglas del CRM traen un mensaje en español listo para mostrar. */
async function fallaBase(r: Response, que: string): Promise<never> {
  const err = (await r.json().catch(() => ({}))) as ErrorBase;
  if (r.status === 401) throw new ErrorIdentidad(401, "Su sesión venció. Entre de nuevo.");
  if (err.code === "42501") throw new ErrorIdentidad(403, err.message || "Solo el administrador gestiona usuarios.");
  if (err.code === "22023" || err.code === "P0001" || err.code === "23514") throw new ErrorIdentidad(400, err.message || "Revise los datos.");
  console.error(que, r.status, err);
  throw new ErrorIdentidad(500, "No pude guardar el cambio en la base. Intente de nuevo.");
}

export function baseSupabase(env: EnvSupabase): BaseCRM {
  const base = (env.VITE_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const anon = env.VITE_SUPABASE_ANON_KEY ?? "";
  return {
    async rpc<T>(funcion: string, args: Record<string, unknown>, token: string) {
      const r = await fetch(`${base}/rest/v1/rpc/${funcion}`, { method: "POST", headers: cabeceras(anon, token), body: JSON.stringify(args) });
      if (!r.ok) await fallaBase(r, funcion);
      return (await r.json()) as T;
    },
    async actualizarPerfil(id, datos, token) {
      const r = await fetch(`${base}/rest/v1/perfiles?id=eq.${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { ...cabeceras(anon, token), Prefer: "return=representation" },
        body: JSON.stringify(datos),
      });
      if (!r.ok) await fallaBase(r, "perfiles");
      const filas = (await r.json().catch(() => [])) as unknown[];
      if (!filas.length) throw new ErrorIdentidad(403, "Solo el administrador cambia los datos de otros usuarios.");
    },
  };
}
