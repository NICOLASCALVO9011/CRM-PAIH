// Invitar usuarios desde el CRM (Seguridad › Usuarios, solo administrador). Corre en el servidor de Cloudflare.
//
// 1. Con la sesión de quien invita llama autorizar_invitacion() en Supabase: si no es administrador activo, se
//    rechaza; si lo es, queda en Seguridad › Bitácora.
// 2. Envía la invitación con la clave de servicio de Supabase (SUPABASE_SERVICE_ROLE_KEY), guardada en Cloudflare
//    como secreto (tipo Secret). Esa clave nunca llega a la página ni al repositorio, y no lleva el prefijo VITE_.

interface Env {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

interface Contexto {
  request: Request;
  env: Env;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

const cabeceras = (clave: string, token?: string) => {
  const h: Record<string, string> = { "Content-Type": "application/json", apikey: clave };
  if (token) h.Authorization = `Bearer ${token}`;
  else if (clave.startsWith("eyJ")) h.Authorization = `Bearer ${clave}`; // clave antigua (JWT)
  return h;
};

/** GET: si el servidor tiene la clave (no la muestra). */
export async function onRequestGet({ env }: Contexto): Promise<Response> {
  return json(200, { configurado: Boolean(env.SUPABASE_SERVICE_ROLE_KEY && env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY) });
}

export async function onRequestPost({ request, env }: Contexto): Promise<Response> {
  const origen = request.headers.get("Origin");
  if (!origen || origen !== new URL(request.url).origin) return json(403, { error: "Origen no permitido." });
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return json(503, { error: "Falta la clave SUPABASE_SERVICE_ROLE_KEY en Cloudflare. Vea el README › Invitar usuarios." });
  }
  const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json(401, { error: "Inicie sesión de nuevo." });
  const texto = await request.text();
  if (texto.length > 1_000) return json(413, { error: "La solicitud es demasiado larga." });
  let correo = "";
  try {
    correo = String((JSON.parse(texto) as { correo?: unknown }).correo ?? "");
  } catch {
    return json(400, { error: "Solicitud no válida." });
  }
  const base = env.VITE_SUPABASE_URL.replace(/\/+$/, "");

  // 1. ¿Es administrador? (lo decide la base con la sesión del usuario) y registro en la Bitácora.
  const ra = await fetch(`${base}/rest/v1/rpc/autorizar_invitacion`, {
    method: "POST",
    headers: cabeceras(env.VITE_SUPABASE_ANON_KEY, token),
    body: JSON.stringify({ p_correo: correo }),
  });
  if (!ra.ok) {
    const err = (await ra.json().catch(() => ({}))) as { code?: string; message?: string };
    if (err.code === "42501") return json(403, { error: err.message || "Solo el administrador invita usuarios." });
    if (err.code === "22023") return json(400, { error: err.message || "Revise el correo." });
    if (ra.status === 401) return json(401, { error: "Su sesión venció. Entre de nuevo." });
    console.error("autorizar_invitacion", ra.status, err);
    return json(500, { error: "No pude revisar el permiso. Intente de nuevo." });
  }
  const limpio = String(await ra.json());

  // 2. Invitación con la clave de servicio. Al aceptar, la persona crea su contraseña y entra como Vendedor.
  const ri = await fetch(`${base}/auth/v1/invite?redirect_to=${encodeURIComponent(new URL(request.url).origin)}`, {
    method: "POST",
    headers: cabeceras(env.SUPABASE_SERVICE_ROLE_KEY),
    body: JSON.stringify({ email: limpio }),
  });
  if (ri.ok) return json(200, { ok: true, correo: limpio });
  const err = (await ri.json().catch(() => ({}))) as { msg?: string; message?: string; error_code?: string };
  const msg = err.msg || err.message || "";
  console.error("invite", ri.status, err.error_code, msg);
  if (ri.status === 401 || ri.status === 403) return json(502, { error: "La clave SUPABASE_SERVICE_ROLE_KEY de Cloudflare no es válida." });
  if (/already|registered|exists/i.test(msg)) return json(400, { error: "Ese correo ya tiene una cuenta en Supabase." });
  if (ri.status === 429) return json(429, { error: "Se enviaron muchos correos seguidos. Intente en unos minutos." });
  return json(502, { error: "Supabase no pudo enviar la invitación. Intente de nuevo." });
}
