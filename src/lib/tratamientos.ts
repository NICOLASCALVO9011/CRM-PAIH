/**
 * Tratamiento de los contactos (Doctor, Doctora, Señor, Señora, Ingeniero…).
 *
 * En el contacto se guarda el título completo («Doctora»), que es único en la lista; la abreviatura y el
 * saludo salen de Configuración › Reglas › Tratamientos. Vacío = sin tratamiento (así quedan los contactos
 * que ya existían: el sistema nunca lo adivina por el nombre).
 *
 * La misma lógica está en la base (public.saludo_contacto) para el asistente con IA, y en el cotizador
 * (public/cotizador/index.html) para la carta y la propuesta.
 */
import { useEffect, useState } from "react";
import { supabase } from "./supabase";

export type Genero = "f" | "m" | "";

export interface Tratamiento {
  /** Título completo, como va en la carta: «Doctora». Es la clave que se guarda en el contacto. */
  titulo: string;
  /** Abreviatura para el saludo y los correos: «Dra.». */
  abrev: string;
  /** Para concordar el saludo: f = «Estimada», m = «Estimado», vacío = «Estimado(a)». */
  genero: Genero;
}

/** Lista inicial (la misma que pone la migración 20270415000000_tratamiento_contactos.sql). */
export const TRATAMIENTOS_BASE: Tratamiento[] = [
  { titulo: "Doctor", abrev: "Dr.", genero: "m" },
  { titulo: "Doctora", abrev: "Dra.", genero: "f" },
  { titulo: "Señor", abrev: "Sr.", genero: "m" },
  { titulo: "Señora", abrev: "Sra.", genero: "f" },
  { titulo: "Ingeniero", abrev: "Ing.", genero: "m" },
  { titulo: "Ingeniera", abrev: "Ing.", genero: "f" },
  { titulo: "Licenciado", abrev: "Lic.", genero: "m" },
  { titulo: "Licenciada", abrev: "Lic.", genero: "f" },
];

export const MAX_TRATAMIENTOS = 30;

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Datos del tratamiento guardado en un contacto. Si ya no está en la lista, se usa tal cual y sin género. */
export function buscarTratamiento(titulo: string | null | undefined, lista: Tratamiento[]): Tratamiento | null {
  const t = (titulo ?? "").trim();
  if (!t) return null;
  return lista.find((x) => norm(x.titulo) === norm(t)) ?? { titulo: t, abrev: t, genero: "" };
}

/**
 * Reconoce lo que alguien escribió en Excel («Dra.», «doctora», «DRA»): devuelve el título de la lista o null.
 * Si la abreviatura la comparten dos (Ing. = Ingeniero o Ingeniera) no la adivina: devuelve null.
 */
export function reconocerTratamiento(texto: string, lista: Tratamiento[]): string | null {
  const t = norm(texto).replace(/\.$/, "");
  if (!t) return null;
  const porTitulo = lista.find((x) => norm(x.titulo) === t);
  if (porTitulo) return porTitulo.titulo;
  const porAbrev = lista.filter((x) => norm(x.abrev).replace(/\.$/, "") === t);
  return porAbrev.length === 1 ? porAbrev[0].titulo : null;
}

/** «Estimada», «Estimado» o «Estimado(a)». */
export const palabraSaludo = (g: Genero) => (g === "f" ? "Estimada" : g === "m" ? "Estimado" : "Estimado(a)");

/** «Dra. Ana Pérez» o solo «Ana Pérez». */
export function nombreConTratamiento(nombre: string, t: Tratamiento | null) {
  const n = nombre.trim();
  return t && n ? `${t.abrev} ${n}` : n;
}

/** «Estimada Dra. Ana Pérez» (sin los dos puntos, para que cada plantilla ponga su puntuación). */
export function saludo(nombre: string, t: Tratamiento | null) {
  const n = nombre.trim();
  if (!n) return "";
  return `${palabraSaludo(t?.genero ?? "")} ${nombreConTratamiento(n, t)}`;
}

/** Variables de plantilla de correo y WhatsApp que dependen del tratamiento. */
export function variablesTratamiento(contacto: { nombre: string; tratamiento?: string | null } | null, lista: Tratamiento[]) {
  if (!contacto) return { tratamiento: "", gerente_con_tratamiento: "", saludo: "" };
  const t = buscarTratamiento(contacto.tratamiento, lista);
  return {
    tratamiento: t?.abrev ?? "",
    gerente_con_tratamiento: nombreConTratamiento(contacto.nombre, t),
    saludo: saludo(contacto.nombre, t),
  };
}

/** Revisa la lista antes de guardarla. Devuelve el error o "" si está bien. */
export function validarTratamientos(lista: Tratamiento[]): string {
  if (lista.length > MAX_TRATAMIENTOS) return `Máximo ${MAX_TRATAMIENTOS} tratamientos.`;
  const vistos = new Set<string>();
  for (const t of lista) {
    if (!t.titulo.trim()) return "Cada tratamiento necesita el título completo (por ejemplo «Doctora»).";
    if (!t.abrev.trim()) return `Falta la abreviatura de «${t.titulo.trim()}».`;
    if (t.titulo.trim().length > 30 || t.abrev.trim().length > 12) return "El título va hasta 30 letras y la abreviatura hasta 12.";
    const k = norm(t.titulo);
    if (vistos.has(k)) return `«${t.titulo.trim()}» está repetido.`;
    vistos.add(k);
  }
  return "";
}

let cache: Tratamiento[] | null = null;
const oyentes = new Set<(l: Tratamiento[]) => void>();

function limpiarLista(v: unknown): Tratamiento[] | null {
  if (!Array.isArray(v)) return null;
  return v
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map((x) => ({
      titulo: String(x.titulo ?? "").trim(),
      abrev: String(x.abrev ?? "").trim(),
      genero: (x.genero === "f" || x.genero === "m" ? x.genero : "") as Genero,
    }))
    .filter((x) => x.titulo);
}

/** Avisa a las pantallas abiertas que la lista cambió (después de guardarla en Configuración). */
export function tratamientosGuardados(lista: Tratamiento[]) {
  cache = lista;
  oyentes.forEach((f) => f(lista));
}

/** Lista de tratamientos de Configuración (se consulta una vez por sesión). Sin la migración, la lista base. */
export function useTratamientos(): Tratamiento[] {
  const [lista, setLista] = useState<Tratamiento[]>(cache ?? TRATAMIENTOS_BASE);
  useEffect(() => {
    oyentes.add(setLista);
    if (!cache)
      supabase
        .from("configuracion")
        .select("tratamientos")
        .eq("id", 1)
        .maybeSingle()
        .then(({ data, error }) => {
          const l = error ? null : limpiarLista((data as { tratamientos?: unknown } | null)?.tratamientos);
          if (l) tratamientosGuardados(l);
        });
    return () => {
      oyentes.delete(setLista);
    };
  }, []);
  return lista;
}
