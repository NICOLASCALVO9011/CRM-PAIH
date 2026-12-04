// Webhook de WhatsApp: aquí Meta entrega los mensajes que escriben los clientes y el estado de los que
// enviamos (entregado, leído, error). Corre en el servidor de Cloudflare Pages, no en el navegador.
//
// No guarda ninguna clave: pasa a Supabase el cuerpo exacto que envió Meta y su firma
// (X-Hub-Signature-256), y la base comprueba la firma con el secreto de la app que está en el Vault.
// Solo usa la URL y la clave pública de Supabase que ya están en Cloudflare (VITE_SUPABASE_URL y
// VITE_SUPABASE_ANON_KEY).
//
// Dirección que se pega en Meta: https://<su-dominio>/api/whatsapp

interface Env {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
}

interface Contexto {
  request: Request;
  env: Env;
}

const texto = (status: number, cuerpo: string) =>
  new Response(cuerpo, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

async function rpc(env: Env, funcion: string, args: Record<string, unknown>) {
  const publica = env.VITE_SUPABASE_ANON_KEY!;
  const headers: Record<string, string> = { "Content-Type": "application/json", apikey: publica };
  // Clave anon antigua (JWT): también va como Authorization. La nueva (sb_publishable_…) basta en apikey.
  if (publica.startsWith("eyJ")) headers.Authorization = `Bearer ${publica}`;
  return fetch(`${env.VITE_SUPABASE_URL!.replace(/\/+$/, "")}/rest/v1/rpc/${funcion}`, {
    method: "POST",
    headers,
    body: JSON.stringify(args),
  });
}

// Meta comprueba la dirección una vez: responde el «challenge» si el token de verificación coincide.
export async function onRequestGet({ request, env }: Contexto): Promise<Response> {
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY) return texto(503, "Sin configurar");
  const u = new URL(request.url);
  const modo = u.searchParams.get("hub.mode");
  const token = u.searchParams.get("hub.verify_token") ?? "";
  const reto = u.searchParams.get("hub.challenge") ?? "";
  if (modo !== "subscribe" || !token || token.length > 200 || !/^[0-9A-Za-z_-]{1,200}$/.test(reto)) return texto(403, "No autorizado");
  const r = await rpc(env, "whatsapp_verificar_suscripcion", { p_token: token });
  if (r.ok && (await r.json()) === true) return texto(200, reto);
  return texto(403, "No autorizado");
}

// Mensajes y estados. Se responde 200 rápido; si la firma no es válida, 401.
export async function onRequestPost({ request, env }: Contexto): Promise<Response> {
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY) return texto(503, "Sin configurar");
  const firma = request.headers.get("X-Hub-Signature-256") ?? "";
  if (!/^sha256=[0-9a-f]{64}$/.test(firma)) return texto(401, "Firma requerida");
  const cuerpo = await request.text();
  if (cuerpo.length > 1_000_000) return texto(413, "Demasiado grande");

  const r = await rpc(env, "registrar_whatsapp_webhook", { p_cuerpo: cuerpo, p_firma: firma });
  if (r.ok) {
    const n = await r.json().catch(() => 0);
    return n === -1 ? texto(401, "Firma no válida") : texto(200, "ok");
  }
  const err = (await r.json().catch(() => ({}))) as { code?: string; message?: string };
  // Sin secreto de la app en el Vault: Meta reintentará más tarde.
  if (err.code === "42501") return texto(401, "No autorizado");
  console.error("registrar_whatsapp_webhook", r.status, err);
  return texto(500, "Error");
}
