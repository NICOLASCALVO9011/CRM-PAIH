import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

/**
 * Confirmaciones y avisos dentro del sistema, en lugar de las ventanas del navegador (confirm/alert).
 * Uso:  const { confirmar, avisar } = useConfirmar();
 *       if (!(await confirmar({ titulo: "Eliminar tarea", mensaje: "¿Eliminar esta tarea?", peligro: true }))) return;
 *       avisar("No se pudo exportar: …");
 */
export interface Pregunta {
  titulo?: string;
  mensaje: ReactNode;
  /** Lista de puntos bajo el mensaje (por ejemplo, lo que falta). */
  puntos?: string[];
  textoAceptar?: string;
  textoCancelar?: string;
  /** Acción que borra o no se puede deshacer: botón rojo. */
  peligro?: boolean;
}

interface Abierta extends Pregunta {
  soloAviso: boolean;
  responder: (si: boolean) => void;
}

interface Api {
  confirmar: (p: Pregunta | string) => Promise<boolean>;
  avisar: (mensaje: ReactNode, titulo?: string) => Promise<void>;
}

const Contexto = createContext<Api | null>(null);

export function ConfirmarProvider({ children }: { children: ReactNode }) {
  const [abierta, setAbierta] = useState<Abierta | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const aceptarRef = useRef<HTMLButtonElement>(null);
  const cancelarRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (abierta && !d.open) {
      d.showModal();
      // En acciones peligrosas el foco queda en «Cancelar», para que un Enter no borre nada por error.
      (abierta.peligro && !abierta.soloAviso ? cancelarRef : aceptarRef).current?.focus();
    }
    if (!abierta && d.open) d.close();
  }, [abierta]);

  const preguntar = useCallback(
    (p: Pregunta, soloAviso: boolean) =>
      new Promise<boolean>((resolve) => {
        setAbierta({ ...p, soloAviso, responder: resolve });
      }),
    [],
  );

  const api = useMemo<Api>(
    () => ({
      confirmar: (p) => preguntar(typeof p === "string" ? { mensaje: p } : p, false),
      avisar: async (mensaje, titulo) => {
        await preguntar({ mensaje, titulo: titulo ?? "Aviso", textoAceptar: "Entendido" }, true);
      },
    }),
    [preguntar],
  );

  const cerrar = (si: boolean) => {
    abierta?.responder(si);
    setAbierta(null);
  };

  return (
    <Contexto.Provider value={api}>
      {children}
      <dialog
        ref={ref}
        className="confirmar"
        aria-label={abierta?.titulo ?? "Confirmar"}
        onCancel={(e) => {
          e.preventDefault();
          cerrar(false);
        }}
      >
        {abierta && (
          <>
            <div className="head">
              <span>{abierta.titulo ?? (abierta.soloAviso ? "Aviso" : "Confirmar")}</span>
              <button type="button" onClick={() => cerrar(false)} aria-label="Cerrar">
                ×
              </button>
            </div>
            <form
              method="dialog"
              onSubmit={(e) => {
                e.preventDefault();
                cerrar(true);
              }}
            >
              <div className="mensaje">{abierta.mensaje}</div>
              {abierta.puntos && abierta.puntos.length > 0 && (
                <ul className="puntos">
                  {abierta.puntos.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
              <div className="foot">
                {!abierta.soloAviso && (
                  <button type="button" ref={cancelarRef} onClick={() => cerrar(false)}>
                    {abierta.textoCancelar ?? "Cancelar"}
                  </button>
                )}
                <button type="submit" ref={aceptarRef} className={abierta.peligro ? "peligro" : "primary"}>
                  {abierta.textoAceptar ?? (abierta.soloAviso ? "Entendido" : "Aceptar")}
                </button>
              </div>
            </form>
          </>
        )}
      </dialog>
    </Contexto.Provider>
  );
}

export function useConfirmar(): Api {
  const api = useContext(Contexto);
  if (!api) throw new Error("useConfirmar necesita ConfirmarProvider");
  return api;
}
