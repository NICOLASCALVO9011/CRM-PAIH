import { useEffect, useState } from "react";
import { supabase } from "./supabase";

/**
 * Colores y logo del sistema (Configuración › Sistema). Solo el administrador los cambia; la base revisa el
 * contraste con la misma regla de aquí (migración 20270318000000_marca_sistema.sql) y audita el cambio.
 *
 * Portabilidad: este es el único archivo que usa el almacenamiento de archivos (Supabase Storage, carpeta
 * «marca» con lectura pública). En otro ambiente basta cambiar `urlLogo`, `subirLogo` y `borrarLogo`.
 */
export interface Marca {
  principal: string | null;
  acento: string | null;
  fondo: string | null;
  logo: string | null;
}

/** Colores PAIH de siempre (los de los tableros y el cotizador). */
export const COLORES_PAIH = { principal: "#1b3358", acento: "#1f9aa0", fondo: "#eef3f9" } as const;
export const MARCA_VACIA: Marca = { principal: null, acento: null, fondo: null, logo: null };
export const TIPOS_LOGO: Record<string, "png" | "jpg" | "webp"> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
export const MAX_LOGO = 512 * 1024;
const BUCKET = "marca";
const CLAVE = "marca_sistema";
const EVENTO = "marca-sistema";
const GRIS_NOTAS = "#5a6a80";

export const HEX = /^#[0-9a-f]{6}$/;

function luminancia(hex: string) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** Contraste WCAG 2.1 entre dos colores #rrggbb (1 a 21). */
export function contraste(a: string, b: string) {
  const x = luminancia(a);
  const y = luminancia(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export interface Revision {
  texto: string;
  valor: number;
  minimo: number;
  ok: boolean;
}

/** Las cuatro reglas de legibilidad que también exige la base. */
export function revisarColores(principal: string, acento: string, fondo: string): Revision[] {
  const r = (texto: string, valor: number, minimo: number) => ({ texto, valor, minimo, ok: valor >= minimo });
  return [
    r("Letra blanca sobre el color principal (menú y encabezados)", contraste("#ffffff", principal), 4.5),
    r("Títulos en color principal sobre el fondo", contraste(principal, fondo), 4.5),
    r("Letra blanca sobre el color de los botones", contraste("#ffffff", acento), 3),
    r("Notas en gris sobre el fondo", contraste(GRIS_NOTAS, fondo), 4.5),
  ];
}

export function urlLogo(ruta: string | null) {
  if (!ruta) return null;
  return supabase.storage.from(BUCKET).getPublicUrl(ruta).data.publicUrl;
}

/** Sube el archivo con un nombre nuevo (logo-<fecha>.ext) y devuelve ese nombre. */
export async function subirLogo(archivo: File): Promise<string> {
  const ext = TIPOS_LOGO[archivo.type];
  if (!ext) throw new Error("Use una imagen PNG, JPG o WEBP.");
  if (archivo.size > MAX_LOGO) throw new Error("La imagen pesa más de 512 KB. Redúzcala e intente de nuevo.");
  const ruta = `logo-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(ruta, archivo, { contentType: archivo.type, upsert: false, cacheControl: "31536000" });
  if (error) throw new Error(error.message);
  return ruta;
}

export async function borrarLogo(ruta: string) {
  await supabase.storage.from(BUCKET).remove([ruta]);
}

function guardada(): Marca {
  try {
    const m = JSON.parse(localStorage.getItem(CLAVE) || "null");
    return m && typeof m === "object" ? { ...MARCA_VACIA, ...m } : MARCA_VACIA;
  } catch {
    return MARCA_VACIA;
  }
}

/** Pone los colores en la página (variables CSS) y el logo como ícono de la pestaña. */
function pintar(m: Marca) {
  const raiz = document.documentElement.style;
  const poner = (variable: string, valor: string | null) => (valor && HEX.test(valor) ? raiz.setProperty(variable, valor) : raiz.removeProperty(variable));
  poner("--navy", m.principal);
  poner("--navy-2", m.principal);
  poner("--teal", m.acento);
  poner("--bg", m.fondo);
  const icono = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icono) {
    const url = urlLogo(m.logo);
    icono.href = url ?? "/favicon.svg";
    icono.type = url ? "" : "image/svg+xml";
  }
}

/** Guarda la marca en el equipo (para la pantalla de ingreso), la aplica y avisa a las pantallas abiertas. */
export function aplicarMarca(m: Marca) {
  try {
    localStorage.setItem(CLAVE, JSON.stringify(m));
  } catch {
    /* modo privado: solo no se recuerda */
  }
  pintar(m);
  window.dispatchEvent(new CustomEvent(EVENTO, { detail: m }));
}

/** Marca actual. Con `consultar`, la trae de la base (requiere sesión); sin la migración, se queda con la de PAIH. */
export function useMarca(consultar = false): Marca {
  const [marca, setMarca] = useState(guardada);
  useEffect(() => {
    pintar(marca);
    const oir = (e: Event) => setMarca((e as CustomEvent<Marca>).detail);
    window.addEventListener(EVENTO, oir);
    return () => window.removeEventListener(EVENTO, oir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!consultar) return;
    let vivo = true;
    supabase.rpc("marca_sistema").then(({ data, error }) => {
      if (vivo && !error && data && typeof data === "object") aplicarMarca({ ...MARCA_VACIA, ...(data as Partial<Marca>) });
    });
    return () => {
      vivo = false;
    };
  }, [consultar]);
  return marca;
}

/** El logo como imagen embebida (data:…), para el cotizador y la propuesta en Word/PDF. Sin logo propio, null. */
export function useLogoEmbebido(ruta: string | null): string | null {
  const [data, setData] = useState<string | null>(null);
  useEffect(() => {
    const url = urlLogo(ruta);
    setData(null);
    if (!url) return;
    let vivo = true;
    fetch(url)
      .then((r) => (r.ok ? r.blob() : null))
      .then(
        (b) =>
          b &&
          new Promise<string | null>((res) => {
            const f = new FileReader();
            f.onload = () => res(typeof f.result === "string" ? f.result : null);
            f.onerror = () => res(null);
            f.readAsDataURL(b);
          }),
      )
      .then((d) => vivo && setData(d ?? null))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [ruta]);
  return data;
}
