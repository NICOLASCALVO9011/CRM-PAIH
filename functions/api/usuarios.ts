// Gestión de usuarios desde el CRM (Seguridad › Usuarios, solo administrador). Corre en el servidor de Cloudflare.
//
// Cada acción tiene dos pasos:
//  1. La BASE decide si se puede, con la sesión de quien la pide (autorizar_gestion_usuario: solo administrador
//     activo, reglas de seguridad) y la deja en Seguridad › Bitácora.
//  2. La CAPA DE IDENTIDAD aplica el cambio en la cuenta (correo, contraseña, bloqueo, eliminación). Hoy es
//     Supabase Auth con la clave SUPABASE_SERVICE_ROLE_KEY, guardada como secreto en Cloudflare (nunca VITE_).
//     Para cambiar de proveedor, solo cambian las dos líneas marcadas con «PROVEEDOR». Ver docs/identidad.md.

import { ErrorIdentidad, type BaseCRM, type ProveedorIdentidad } from "../_identidad/tipos";
import { baseSupabase, proveedorSupabase, supabaseConfigurado, type EnvSupabase } from "../_identidad/supabase";

interface Contexto {
  request: Request;
  env: EnvSupabase;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLES = ["comercial", "director", "admin"];
const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : undefined);

function validarClave(clave: unknown): string {
  if (typeof clave !== "string" || clave.length < 8) throw new ErrorIdentidad(400, "La contraseña debe tener al menos 8 caracteres.");
  if (clave.length > 72) throw new ErrorIdentidad(400, "La contraseña es demasiado larga (máximo 72 caracteres).");
  if (!/[a-zA-Z]/.test(clave) || !/[0-9]/.test(clave)) throw new ErrorIdentidad(400, "La contraseña debe tener letras y números.");
  return clave;
}
function validarId(id: unknown): string {
  if (typeof id !== "string" || !UUID.test(id)) throw new ErrorIdentidad(400, "Usuario no válido.");
  return id;
}

/** GET: si el servidor tiene lo necesario para administrar cuentas (no muestra la clave). */
export async function onRequestGet({ env }: Contexto): Promise<Response> {
  return json(200, { configurado: supabaseConfigurado(env) });
}

export async function onRequestPost({ request, env }: Contexto): Promise<Response> {
  const origen = request.headers.get("Origin");
  const propio = new URL(request.url).origin;
  if (!origen || origen !== propio) return json(403, { error: "Origen no permitido." });
  if (!supabaseConfigurado(env)) {
    return json(503, { error: "Falta la clave SUPABASE_SERVICE_ROLE_KEY en Cloudflare. Vea el README › Gestión de usuarios." });
  }
  const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json(401, { error: "Inicie sesión de nuevo." });
  const cuerpo = await request.text();
  if (cuerpo.length > 2_000) return json(413, { error: "La solicitud es demasiado larga." });
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(cuerpo) as Record<string, unknown>;
  } catch {
    return json(400, { error: "Solicitud no válida." });
  }

  const identidad: ProveedorIdentidad = proveedorSupabase(env); // PROVEEDOR de cuentas
  const base: BaseCRM = baseSupabase(env); // PROVEEDOR de la base del CRM
  const autorizar = (accion: string, id: string | null, datos: Record<string, unknown>) =>
    base.rpc<Record<string, string>>("autorizar_gestion_usuario", { p_accion: accion, p_id: id, p_datos: datos }, token);

  try {
    switch (d.accion) {
      case "crear": {
        const modo = d.modo === "clave" ? "clave" : "invitacion";
        const rol = typeof d.rol === "string" && ROLES.includes(d.rol) ? d.rol : "comercial";
        const nombre = texto(d.nombre, 150) ?? "";
        const cargo = texto(d.cargo, 120) ?? "";
        const clave = modo === "clave" ? validarClave(d.clave) : "";
        const ok = await autorizar("crear", null, { correo: d.correo, nombre, rol, modo });
        const id = modo === "clave" ? await identidad.crearConClave(ok.correo, clave, ok.nombre) : await identidad.invitar(ok.correo, ok.nombre, propio);
        const datos: Record<string, unknown> = {};
        if (ok.nombre) datos.nombre = ok.nombre;
        if (cargo) datos.cargo = cargo;
        if (rol !== "comercial") datos.rol = rol;
        if (Object.keys(datos).length) {
          try {
            await base.actualizarPerfil(id, datos, token);
          } catch (e) {
            const m = e instanceof ErrorIdentidad ? e.message : "error";
            return json(200, { ok: true, id, correo: ok.correo, aviso: `La cuenta quedó creada, pero no pude guardar nombre, cargo o rol (${m}). Edítelos en la lista.` });
          }
        }
        return json(200, { ok: true, id, correo: ok.correo });
      }

      case "editar": {
        const id = validarId(d.id);
        const datos: Record<string, unknown> = {};
        const nombre = texto(d.nombre, 150);
        const cargo = texto(d.cargo, 120);
        if (nombre !== undefined) datos.nombre = nombre;
        if (cargo !== undefined) datos.cargo = cargo;
        if (typeof d.rol === "string") {
          if (!ROLES.includes(d.rol)) throw new ErrorIdentidad(400, "Rol no válido.");
          datos.rol = d.rol;
        }
        if (typeof d.activo === "boolean") datos.activo = d.activo;
        let correoNuevo: string | undefined;
        // El correo se valida primero, para no dejar el cambio a medias si está repetido.
        if (typeof d.correo === "string") correoNuevo = (await autorizar("correo", id, { correo: d.correo })).correo;
        if (Object.keys(datos).length) await base.actualizarPerfil(id, datos, token);
        const avisos: string[] = [];
        if (typeof d.activo === "boolean") {
          await autorizar("acceso", id, { activo: d.activo });
          try {
            await identidad.bloquear(id, !d.activo);
          } catch (e) {
            avisos.push(`El CRM ya ${d.activo ? "le permite" : "le impide"} entrar, pero el servicio de inicio de sesión respondió: ${e instanceof Error ? e.message : "error"}`);
          }
        }
        if (correoNuevo) await identidad.cambiarCorreo(id, correoNuevo);
        return json(200, { ok: true, aviso: avisos.join(" ") || undefined });
      }

      case "clave": {
        const id = validarId(d.id);
        const modo = d.modo === "temporal" ? "temporal" : "enlace";
        const clave = modo === "temporal" ? validarClave(d.clave) : "";
        const ok = await autorizar("clave", id, { modo });
        if (modo === "temporal") await identidad.cambiarClave(id, clave);
        else await identidad.enviarEnlaceClave(ok.correo, propio);
        return json(200, { ok: true, correo: ok.correo });
      }

      case "eliminar": {
        const id = validarId(d.id);
        const reasignar = d.reasignar_a ? validarId(d.reasignar_a) : null;
        const ok = await autorizar("eliminar", id, { reasignar_a: reasignar });
        try {
          await identidad.eliminar(id);
        } catch (e) {
          const m = e instanceof Error ? e.message : "error";
          return json(502, { error: `Quedó desactivado y sus datos ya pasaron a otra persona, pero no se pudo borrar la cuenta (${m}). Intente eliminar de nuevo.` });
        }
        return json(200, { ok: true, correo: ok.correo });
      }

      case "quitar_codigo": {
        // Perdió o cambió el celular: se borran sus códigos y, si su rol lo exige, activará uno nuevo al ingresar.
        const id = validarId(d.id);
        const ok = await base.rpc<Record<string, string>>("autorizar_quitar_codigo", { p_id: id }, token);
        await identidad.quitarCodigos(id);
        return json(200, { ok: true, correo: ok.correo });
      }

      default:
        return json(400, { error: "Acción no válida." });
    }
  } catch (e) {
    if (e instanceof ErrorIdentidad) return json(e.status, { error: e.message });
    console.error("usuarios", e);
    return json(500, { error: "Algo falló en el servidor. Intente de nuevo." });
  }
}
