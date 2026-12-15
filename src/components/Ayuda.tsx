import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as TeclaReact, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AYUDAS, type TextoAyuda } from "../lib/ayudas";

/**
 * Botón «?» que abre una ayuda corta junto a una opción (sin ventanas del navegador).
 * Úselo con un texto del catálogo (`<Ayuda id="calificacion.exigir" />`, ver src/lib/ayudas.ts)
 * o con un texto propio (`<Ayuda texto={{ titulo, que, casos }} />`).
 *
 * La ayuda se pinta fuera del formulario (en document.body): así, hacer clic dentro de ella no marca
 * ni desmarca la casilla de la etiqueta donde está el botón, y no la recortan los paneles.
 * Se cierra con Esc, con la ×, o al hacer clic fuera.
 */
export function Ayuda({ id, texto, etiqueta }: { id?: string; texto?: TextoAyuda; etiqueta?: string }) {
  const t = texto ?? (id ? AYUDAS[id] : undefined);
  const [abierta, setAbierta] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; arriba: boolean } | null>(null);
  const boton = useRef<HTMLSpanElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const idCaja = useId();

  const ubicar = useCallback(() => {
    const b = boton.current?.getBoundingClientRect();
    if (!b) return;
    const ancho = Math.min(340, window.innerWidth - 16);
    const alto = caja.current?.offsetHeight ?? 220;
    const left = Math.max(8, Math.min(b.left + b.width / 2 - ancho / 2, window.innerWidth - ancho - 8));
    const cabeAbajo = b.bottom + 8 + alto <= window.innerHeight || b.top < alto + 16;
    setPos({ top: cabeAbajo ? b.bottom + 8 : b.top - alto - 8, left, arriba: !cabeAbajo });
  }, []);

  useLayoutEffect(() => {
    if (abierta) ubicar();
  }, [abierta, ubicar]);

  useEffect(() => {
    if (!abierta) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAbierta(false);
        boton.current?.focus();
      }
    };
    const fuera = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!caja.current?.contains(n) && !boton.current?.contains(n)) setAbierta(false);
    };
    window.addEventListener("keydown", tecla);
    window.addEventListener("pointerdown", fuera);
    window.addEventListener("resize", ubicar);
    window.addEventListener("scroll", ubicar, true);
    return () => {
      window.removeEventListener("keydown", tecla);
      window.removeEventListener("pointerdown", fuera);
      window.removeEventListener("resize", ubicar);
      window.removeEventListener("scroll", ubicar, true);
    };
  }, [abierta, ubicar]);

  if (!t) return null;
  const alternar = (e: MouseEvent | TeclaReact) => {
    // Dentro de una <label>, el clic no debe marcar la casilla de la opción.
    e.preventDefault();
    e.stopPropagation();
    setAbierta((a) => !a);
  };
  return (
    <>
      {/* Un <span> y no un <button>: dentro de un <fieldset disabled> (quien solo puede ver) la ayuda igual se abre. */}
      <span
        ref={boton}
        role="button"
        tabIndex={0}
        className={"ayuda-btn" + (abierta ? " abierta" : "")}
        aria-label={`Ayuda: ${etiqueta ?? t.titulo}`}
        aria-expanded={abierta}
        aria-controls={abierta ? idCaja : undefined}
        onClick={alternar}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") alternar(e);
        }}
      >
        ?
      </span>
      {abierta &&
        createPortal(
          <div
            ref={caja}
            id={idCaja}
            role="dialog"
            aria-label={t.titulo}
            className={"ayuda-pop" + (pos?.arriba ? " arriba" : "")}
            style={{ top: pos?.top ?? -9999, left: pos?.left ?? 0 }}
          >
            <div className="ayuda-head">
              <b>{t.titulo}</b>
              <button type="button" aria-label="Cerrar ayuda" onClick={() => setAbierta(false)}>
                ×
              </button>
            </div>
            <p>{t.que}</p>
            {t.casos?.map(([cuando, pasa]) => (
              <p key={cuando} className="ayuda-caso">
                <b>{cuando}:</b> {pasa}
              </p>
            ))}
            {t.consejo && <p className="ayuda-consejo">💡 {t.consejo}</p>}
          </div>,
          document.body,
        )}
    </>
  );
}

/** Texto de una etiqueta con su «?» al lado, para no repetir el mismo marcado en cada opción. */
export function ConAyuda({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span className="con-ayuda">
      {children}
      <Ayuda id={id} />
    </span>
  );
}
