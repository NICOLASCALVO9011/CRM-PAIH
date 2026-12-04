// Recibe el formulario público /contacto y lo registra en el CRM.
// Corre en el servidor de Cloudflare Pages (no en el navegador). Usa la URL y la clave pública de
// Supabase que ya están en Cloudflare (VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY) y la clave del
// formulario CONTACTO_CLAVE, que se guarda en Cloudflare como secreto (tipo Secret) y en el Vault de
// Supabase con el nombre contacto_clave. Esa clave solo sirve para registrar solicitudes y nunca va
// en el repositorio ni en la página.

interface Env {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  CONTACTO_CLAVE?: string;
}

interface Contexto {
  request: Request;
  env: Env;
}

const CAMPOS = ["nombre", "cargo", "entidad", "nit", "ciudad", "correo", "telefono", "mensaje", "utm_source", "utm_medium", "utm_campaign", "pagina", "municipio_codigo", "departamento"] as const;
const LARGOS: Record<(typeof CAMPOS)[number], number> = {
  nombre: 150, cargo: 150, entidad: 200, nit: 20, ciudad: 100, correo: 254, telefono: 30, mensaje: 2000,
  utm_source: 100, utm_medium: 100, utm_campaign: 100, pagina: 300, municipio_codigo: 5, departamento: 100,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

export async function onRequestPost({ request, env }: Contexto): Promise<Response> {
  // Solo desde el formulario del mismo sitio.
  const origen = request.headers.get("Origin");
  if (!origen || origen !== new URL(request.url).origin) return json(403, { error: "Origen no permitido." });
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY || !env.CONTACTO_CLAVE) return json(503, { error: "El formulario aún no está configurado." });

  const texto = await request.text();
  if (texto.length > 10_000) return json(413, { error: "La solicitud es demasiado larga." });
  let datos: Record<string, unknown>;
  try {
    datos = JSON.parse(texto);
  } catch {
    return json(400, { error: "Solicitud no válida." });
  }
  if (typeof datos !== "object" || datos === null) return json(400, { error: "Solicitud no válida." });

  // Robots: llenan el campo oculto o envían en menos de 3 segundos. Se les responde «ok» sin guardar.
  if (String(datos.sitio_web ?? "").trim() !== "" || Number(datos.segundos ?? 0) < 3) return json(200, { ok: true });

  const p: Record<string, string | boolean> = { autoriza_datos: datos.autoriza_datos === true };
  for (const c of CAMPOS) p[c] = String(datos[c] ?? "").trim().slice(0, LARGOS[c]);

  const publica = env.VITE_SUPABASE_ANON_KEY;
  const headers: Record<string, string> = { "Content-Type": "application/json", apikey: publica };
  // Clave anon antigua (JWT): también va como Authorization. La nueva (sb_publishable_…) basta en apikey.
  if (publica.startsWith("eyJ")) headers.Authorization = `Bearer ${publica}`;

  const r = await fetch(`${env.VITE_SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc/registrar_solicitud_contacto`, {
    method: "POST",
    headers,
    body: JSON.stringify({ p, p_clave: env.CONTACTO_CLAVE }),
  });
  if (r.ok) return json(200, { ok: true });

  const err = (await r.json().catch(() => ({}))) as { code?: string; message?: string };
  if (err.code === "22023") return json(400, { error: err.message || "Revise los datos del formulario." });
  if (err.code === "54000") return json(429, { error: err.message || "Intente más tarde." });
  console.error("registrar_solicitud_contacto", r.status, err);
  return json(500, { error: "No pudimos registrar su solicitud. Intente de nuevo en unos minutos." });
}
