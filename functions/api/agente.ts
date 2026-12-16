// Agente comercial con IA (tramo 1: prospectar). Corre en el servidor de Cloudflare Pages.
//
// Dos formas de llamarlo:
//   * Programado: la base de datos (procesar_agente, cada 15 minutos) hace POST con la cabecera X-Agente-Clave.
//     Esa clave vive en el Vault de Supabase y en Cloudflare como secreto AGENTE_CLAVE.
//   * Desde la pantalla: una persona con el permiso «agente» pulsa «Ejecutar ahora» o «Revisar resultados»
//     (con su sesión; aplican sus permisos).
//
// Acciones: «iniciar» escoge los prospectos (agente_iniciar_corrida) y le manda a la IA un lote con una
// investigación por prospecto (Message Batches: la mitad del precio, resultados en minutos u horas);
// «revisar» recoge los lotes terminados y guarda cada resultado (agente_guardar). Si el correo nombra el software
// de la entidad, la base de datos lo marca con una alerta y no deja aprobarlo sin corregirlo.
// La clave de la IA (ANTHROPIC_API_KEY) nunca sale de aquí.

import Anthropic from "@anthropic-ai/sdk";
import { leer, parametros, type Corrida } from "../_agente/investigar";

interface Env {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  AGENTE_CLAVE?: string;
  /** Solo para pruebas locales; en producción no se define. */
  ANTHROPIC_BASE_URL?: string;
}

interface Contexto {
  request: Request;
  env: Env;
}

type Accion = "iniciar" | "pendientes" | "lote_enviado" | "guardar" | "cerrar";
type Db = (accion: Accion, datos?: Record<string, unknown>) => Promise<unknown>;

class ErrorDb extends Error {
  constructor(public estado: number, mensaje: string) {
    super(mensaje);
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

/** Compara sin filtrar el tiempo (la clave del servidor). */
function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Acceso a la base de datos: con la clave (programado) por agente_servidor, o con la sesión de la persona. */
function baseDeDatos(env: Env, modo: { clave: string } | { token: string }): Db {
  const base = env.VITE_SUPABASE_URL!.replace(/\/+$/, "");
  const rpc = async (fn: string, args: unknown) => {
    const r = await fetch(`${base}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: env.VITE_SUPABASE_ANON_KEY!,
        Authorization: `Bearer ${"token" in modo ? modo.token : env.VITE_SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify(args),
    });
    const cuerpo = (await r.json().catch(() => null)) as { code?: string; message?: string } | null;
    if (!r.ok) {
      const c = cuerpo?.code;
      const estado = c === "42501" ? 403 : c === "54000" ? 429 : c === "55000" ? 409 : c === "22023" ? 400 : r.status === 401 ? 401 : 500;
      if (estado === 500) console.error(fn, r.status, cuerpo);
      throw new ErrorDb(estado, estado === 401 ? "Su sesión venció. Entre de nuevo." : estado === 500 ? "La base de datos no respondió. Intente de nuevo." : cuerpo?.message || "Error");
    }
    return cuerpo;
  };
  if ("clave" in modo) return (accion, datos = {}) => rpc("agente_servidor", { p_clave: modo.clave, p_accion: accion, p_datos: datos });
  return (accion, d = {}) => {
    switch (accion) {
      case "iniciar":
        return rpc("agente_iniciar_corrida", { p_origen: "manual" });
      case "pendientes":
        return rpc("agente_lotes_pendientes", {});
      case "lote_enviado":
        return rpc("agente_lote_enviado", { p_corrida: d.corrida_id, p_lote: d.lote_id });
      case "guardar":
        return rpc("agente_guardar", {
          p_prospecto: d.prospecto_id, p_ok: d.ok, p_resultado: d.resultado ?? null, p_error: d.error ?? "", p_modelo: d.modelo ?? "",
          p_tokens_entrada: d.tokens_entrada ?? 0, p_tokens_salida: d.tokens_salida ?? 0, p_busquedas: d.busquedas ?? 0, p_costo_usd: d.costo_usd ?? 0,
        });
      case "cerrar":
        return rpc("agente_cerrar_corrida", { p_corrida: d.corrida_id, p_ok: d.ok, p_error: d.error ?? "" });
    }
  };
}

function mensajeIA(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "La clave de Anthropic no es válida. Revise ANTHROPIC_API_KEY en Cloudflare.";
  if (e instanceof Anthropic.PermissionDeniedError) return "La cuenta de Anthropic no tiene acceso a este modelo o no tiene saldo.";
  if (e instanceof Anthropic.RateLimitError) return "La IA está ocupada en este momento. Intente en unos minutos.";
  if (e instanceof Anthropic.BadRequestError && /credit|balance/i.test(e.message)) return "La cuenta de Anthropic se quedó sin saldo. Recárguela en console.anthropic.com.";
  if (e instanceof Anthropic.APIError) console.error("anthropic", e.status, e.message);
  else console.error("agente", e);
  return "No pude hablar con la IA. Intente de nuevo más tarde.";
}

/** Escoge prospectos y manda el lote de investigaciones. */
async function iniciar(db: Db, claude: Anthropic) {
  const c = (await db("iniciar")) as Corrida;
  if (!c.candidatos?.length) return { corrida_id: c.corrida_id, enviados: 0, mensaje: "No hay prestadores nuevos que cumplan los criterios." };
  try {
    const lote = await claude.messages.batches.create({
      requests: c.candidatos.map((cand) => ({ custom_id: cand.id, params: parametros(c, cand) })),
    });
    await db("lote_enviado", { corrida_id: c.corrida_id, lote_id: lote.id });
    return { corrida_id: c.corrida_id, enviados: c.candidatos.length };
  } catch (e) {
    const mensaje = e instanceof ErrorDb ? e.message : mensajeIA(e);
    await db("cerrar", { corrida_id: c.corrida_id, ok: false, error: mensaje }).catch(() => undefined);
    throw new ErrorDb(502, mensaje);
  }
}

/** Recoge los lotes que ya terminaron. */
async function revisar(db: Db, claude: Anthropic) {
  const pendientes = ((await db("pendientes")) ?? []) as { corrida_id: string; lote_id: string }[];
  let recogidos = 0;
  let enProceso = 0;
  for (const p of pendientes) {
    const lote = await claude.messages.batches.retrieve(p.lote_id);
    if (lote.processing_status !== "ended") {
      enProceso++;
      continue;
    }
    for await (const r of await claude.messages.batches.results(p.lote_id)) {
      if (r.result.type === "succeeded") {
        const l = leer(r.result.message, true);
        await db("guardar", { prospecto_id: r.custom_id, ...l, resultado: l.resultado });
      } else {
        const error = r.result.type === "errored" ? "La IA devolvió un error en este prospecto." : r.result.type === "expired" ? "El lote venció sin respuesta." : "Cancelado.";
        await db("guardar", { prospecto_id: r.custom_id, ok: false, error });
      }
      recogidos++;
    }
    await db("cerrar", { corrida_id: p.corrida_id, ok: true });
  }
  return { recogidos, en_proceso: enProceso };
}

/** GET: ¿está todo configurado en el servidor? (no muestra las claves). */
export async function onRequestGet({ env }: Contexto): Promise<Response> {
  return json(200, {
    configurado: Boolean(env.ANTHROPIC_API_KEY && env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY),
    programado: Boolean(env.AGENTE_CLAVE),
  });
}

export async function onRequestPost({ request, env }: Contexto): Promise<Response> {
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY || !env.ANTHROPIC_API_KEY) {
    return json(503, { error: "Falta la clave de Anthropic en Cloudflare (ANTHROPIC_API_KEY). Vea docs/agente.md." });
  }
  const claveRecibida = request.headers.get("X-Agente-Clave") ?? "";
  let modo: { clave: string } | { token: string };
  if (claveRecibida) {
    if (!env.AGENTE_CLAVE || env.AGENTE_CLAVE.length < 32 || !iguales(claveRecibida, env.AGENTE_CLAVE)) return json(403, { error: "Clave no válida." });
    modo = { clave: claveRecibida };
  } else {
    const origen = request.headers.get("Origin");
    if (!origen || origen !== new URL(request.url).origin) return json(403, { error: "Origen no permitido." });
    const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json(401, { error: "Inicie sesión de nuevo." });
    modo = { token };
  }

  const texto = await request.text();
  if (texto.length > 1000) return json(413, { error: "La solicitud es demasiado larga." });
  let accion: string;
  try {
    accion = String((JSON.parse(texto || "{}") as { accion?: unknown }).accion ?? "");
  } catch {
    return json(400, { error: "Solicitud no válida." });
  }
  if (accion !== "iniciar" && accion !== "revisar") return json(400, { error: "Acción no válida." });

  const db = baseDeDatos(env, modo);
  const claude = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined, maxRetries: 2, timeout: 60_000 });
  try {
    // Siempre se recogen primero los lotes terminados; «iniciar» además manda uno nuevo.
    const revisado = await revisar(db, claude);
    if (accion === "revisar") return json(200, revisado);
    return json(200, { ...revisado, ...(await iniciar(db, claude)) });
  } catch (e) {
    if (e instanceof ErrorDb) return json(e.estado, { error: e.message });
    return json(502, { error: mensajeIA(e) });
  }
}
