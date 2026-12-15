// Webhook de Zernio (cuando WhatsApp se conecta por zernio.com en lugar de Meta directo).
// Zernio entrega aquí los mensajes que escriben los clientes (message.received) y el estado de los que
// enviamos (message.delivered, message.read, message.failed).
//
// No guarda ninguna clave: pasa a Supabase el cuerpo exacto y la cabecera X-Zernio-Signature, y la base
// comprueba la firma (HMAC-SHA256) con el secreto que el CRM generó y que está en el Vault.
// Usa solo VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY, que ya están en Cloudflare.
//
// Dirección que se pega en Zernio › Webhooks: https://<su-dominio>/api/zernio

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

export async function onRequestPost({ request, env }: Contexto): Promise<Response> {
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY) return texto(503, "Sin configurar");
  const firma = (request.headers.get("X-Zernio-Signature") ?? "").trim();
  if (!/^(sha256=)?[0-9a-fA-F]{64}$/.test(firma)) return texto(401, "Firma requerida");
  const cuerpo = await request.text();
  if (cuerpo.length > 1_000_000) return texto(413, "Demasiado grande");

  const publica = env.VITE_SUPABASE_ANON_KEY;
  const headers: Record<string, string> = { "Content-Type": "application/json", apikey: publica };
  if (publica.startsWith("eyJ")) headers.Authorization = `Bearer ${publica}`;
  const r = await fetch(`${env.VITE_SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc/registrar_zernio_webhook`, {
    method: "POST",
    headers,
    body: JSON.stringify({ p_cuerpo: cuerpo, p_firma: firma }),
  });
  if (r.ok) {
    const n = await r.json().catch(() => 0);
    return n === -1 ? texto(401, "Firma no válida") : texto(200, "ok");
  }
  const err = (await r.json().catch(() => ({}))) as { code?: string };
  if (err.code === "42501") return texto(401, "No autorizado");
  console.error("registrar_zernio_webhook", r.status, err);
  // 5xx: Zernio reintenta más tarde.
  return texto(500, "Error");
}
