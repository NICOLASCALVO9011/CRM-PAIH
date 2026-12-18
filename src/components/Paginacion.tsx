import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Paginación de listas: en vez de desplazarse hasta el final, la lista se muestra
 * de a 10, 20 o 30 registros con botones Anterior / Siguiente.
 *
 * La cantidad por página es una sola preferencia del usuario para todo el sistema
 * (se guarda en este navegador), así no hay que elegirla en cada pantalla.
 *
 * Uso con datos ya cargados:
 *   const pag = usePaginacion(filas);
 *   … {pag.filas.map(…)} …   {pag.control}
 *
 * Uso cuando la lista se calcula dentro del JSX (o después de un return temprano):
 *   <Paginada filas={filas}>{(visibles) => <table>…{visibles.map(…)}…</table>}</Paginada>
 *
 * Uso con consultas que pagina la base (p. ej. Auditoría): useTamanoPagina() + <Paginador />.
 */

export const TAMANOS_PAGINA = [10, 20, 30] as const;
const CLAVE = "paih-por-pagina";
const EVENTO = "paih-por-pagina";

function leerTamano(): number {
  try {
    const n = Number(localStorage.getItem(CLAVE));
    return (TAMANOS_PAGINA as readonly number[]).includes(n) ? n : TAMANOS_PAGINA[0];
  } catch {
    return TAMANOS_PAGINA[0];
  }
}

/** Cantidad de registros por página elegida por el usuario (compartida por todas las listas). */
export function useTamanoPagina(): [number, (n: number) => void] {
  const [tamano, setTamano] = useState(leerTamano);
  useEffect(() => {
    const alCambiar = () => setTamano(leerTamano());
    window.addEventListener(EVENTO, alCambiar);
    window.addEventListener("storage", alCambiar);
    return () => {
      window.removeEventListener(EVENTO, alCambiar);
      window.removeEventListener("storage", alCambiar);
    };
  }, []);
  const cambiar = (n: number) => {
    try {
      localStorage.setItem(CLAVE, String(n));
    } catch {
      /* sin almacenamiento: vale solo para esta pantalla */
    }
    setTamano(n);
    window.dispatchEvent(new Event(EVENTO));
  };
  return [tamano, cambiar];
}

/** Barra de paginación: «Mostrando 11–20 de 57», cantidad por página y Anterior / Siguiente. */
export function Paginador({
  pagina,
  tamano,
  total,
  enPagina,
  onPagina,
  onTamano,
}: {
  /** Página actual, desde 0. */
  pagina: number;
  tamano: number;
  /** Total de registros. Si no se conoce, se usa enPagina para saber si hay siguiente. */
  total?: number | null;
  /** Registros que trae la página actual (solo cuando no se conoce el total). */
  enPagina?: number;
  onPagina: (p: number) => void;
  onTamano: (n: number) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  // Al cambiar de página, si el inicio de la lista quedó arriba de la pantalla, se vuelve a él.
  const irA = (p: number) => {
    onPagina(p);
    const caja = ref.current?.parentElement;
    if (caja && caja.getBoundingClientRect().top < 0) caja.scrollIntoView({ block: "start" });
  };
  const conTotal = typeof total === "number";
  const desde = pagina * tamano + 1;
  const hasta = conTotal ? Math.min(total, (pagina + 1) * tamano) : pagina * tamano + (enPagina ?? 0);
  const paginas = conTotal ? Math.max(1, Math.ceil(total / tamano)) : null;
  const haySiguiente = paginas !== null ? pagina + 1 < paginas : (enPagina ?? 0) >= tamano;
  // Con pocos registros no hace falta la barra.
  if (conTotal && total <= TAMANOS_PAGINA[0]) return null;
  if (!conTotal && pagina === 0 && !haySiguiente && (enPagina ?? 0) <= TAMANOS_PAGINA[0]) return null;
  return (
    <nav ref={ref} className="paginador" aria-label="Paginación">
      <span className="note">
        {hasta >= desde ? `Mostrando ${desde}–${hasta}${conTotal ? ` de ${total}` : ""}` : "Sin registros en esta página"}
      </span>
      <label className="paginador-tamano">
        <span className="note">Ver</span>
        <select value={tamano} onChange={(e) => onTamano(Number(e.target.value))} aria-label="Registros por página">
          {TAMANOS_PAGINA.map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
        <span className="note">por página</span>
      </label>
      <div className="paginador-botones">
        <button type="button" className="small" disabled={pagina === 0} onClick={() => irA(0)} title="Primera página" aria-label="Primera página">«</button>
        <button type="button" className="small" disabled={pagina === 0} onClick={() => irA(pagina - 1)}>‹ Anterior</button>
        <span className="note paginador-num">{paginas !== null ? `Página ${pagina + 1} de ${paginas}` : `Página ${pagina + 1}`}</span>
        <button type="button" className="small" disabled={!haySiguiente} onClick={() => irA(pagina + 1)}>Siguiente ›</button>
        {paginas !== null && (
          <button type="button" className="small" disabled={!haySiguiente} onClick={() => irA(paginas - 1)} title="Última página" aria-label="Última página">»</button>
        )}
      </div>
    </nav>
  );
}

/** Pagina en pantalla una lista que ya está cargada completa. */
export function usePaginacion<T>(filas: readonly T[]): { filas: T[]; control: ReactNode; pagina: number; tamano: number } {
  const [tamano, setTamano] = useTamanoPagina();
  const [pagina, setPagina] = useState(0);
  const total = filas.length;
  // Si cambian los filtros (cambia el total), se vuelve a la primera página.
  const [totalVisto, setTotalVisto] = useState(total);
  if (totalVisto !== total) {
    setTotalVisto(total);
    setPagina(0);
  }
  const ultima = Math.max(0, Math.ceil(total / tamano) - 1);
  const actual = Math.min(pagina, ultima);
  const visibles = filas.slice(actual * tamano, actual * tamano + tamano);
  const control = (
    <Paginador
      pagina={actual}
      tamano={tamano}
      total={total}
      onPagina={setPagina}
      onTamano={(n) => {
        setTamano(n);
        setPagina(0);
      }}
    />
  );
  return { filas: visibles, control, pagina: actual, tamano };
}

/** Versión en componente de usePaginacion, para listas que se calculan dentro del JSX. */
export function Paginada<T>({ filas, children }: { filas: readonly T[]; children: (visibles: T[]) => ReactNode }) {
  const pag = usePaginacion(filas);
  return (
    <>
      {children(pag.filas)}
      {pag.control}
    </>
  );
}
