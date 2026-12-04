import { useEffect, useRef, type FormEvent, type ReactNode } from "react";

export function Modal({
  titulo,
  abierto,
  onCerrar,
  onEnviar,
  children,
  textoEnviar = "Guardar",
  ocupado = false,
  error = "",
  extra,
}: {
  titulo: string;
  abierto: boolean;
  onCerrar: () => void;
  onEnviar: () => void | Promise<void>;
  children: ReactNode;
  textoEnviar?: string;
  ocupado?: boolean;
  error?: string;
  extra?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (abierto && !d.open) d.showModal();
    if (!abierto && d.open) d.close();
  }, [abierto]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onEnviar();
  };
  return (
    <dialog ref={ref} onClose={onCerrar} aria-label={titulo}>
      {abierto && (
        <>
          <div className="head">
            <span>{titulo}</span>
            <button type="button" onClick={onCerrar} aria-label="Cerrar">
              ×
            </button>
          </div>
          <form onSubmit={submit}>
            {children}
            {error && <div className="error" role="alert">{error}</div>}
            <div className="foot">
              {extra}
              <span style={{ flex: 1 }} />
              <button type="button" onClick={onCerrar}>
                Cancelar
              </button>
              <button type="submit" className="primary" disabled={ocupado}>
                {ocupado ? "Guardando…" : textoEnviar}
              </button>
            </div>
          </form>
        </>
      )}
    </dialog>
  );
}

export function Pill({ estado, children }: { estado: string; children: ReactNode }) {
  return <span className={"pill st-" + estado}>{children}</span>;
}

export function Panel({
  titulo,
  color,
  accion,
  children,
}: {
  titulo: ReactNode;
  color?: "teal" | "fact" | "rad" | "adm";
  accion?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="panel">
      <div className={"head " + (color ?? "")}>
        <span>{titulo}</span>
        {accion}
      </div>
      <div className="body">{children}</div>
    </section>
  );
}

export function Cargando({ texto = "Cargando…" }: { texto?: string }) {
  return <p className="empty">{texto}</p>;
}

export function ErrorBox({ error, reintentar }: { error: string; reintentar?: () => void }) {
  if (!error) return null;
  return (
    <div className="error" role="alert">
      {error}{" "}
      {reintentar && (
        <button type="button" className="small" onClick={reintentar}>
          Reintentar
        </button>
      )}
    </div>
  );
}

/** Pestañas dentro de una página. La pestaña elegida queda en la dirección (?pestana=…) para volver a ella. */
export function Pestanas<T extends string>({
  pestanas,
  activa,
  onCambio,
  etiqueta,
}: {
  pestanas: { id: T; titulo: string; aviso?: number }[];
  activa: T;
  onCambio: (id: T) => void;
  etiqueta: string;
}) {
  return (
    <div className="subtabs" role="tablist" aria-label={etiqueta}>
      {pestanas.map((p) => (
        <button
          key={p.id}
          type="button"
          role="tab"
          aria-selected={p.id === activa}
          className={p.id === activa ? "activa" : ""}
          onClick={() => onCambio(p.id)}
        >
          {p.titulo}
          {!!p.aviso && <span className="count">{p.aviso}</span>}
        </button>
      ))}
    </div>
  );
}

/** Interruptor de encendido/apagado accesible (un checkbox con otro aspecto). */
export function Interruptor({
  checked,
  onChange,
  disabled,
  etiqueta,
}: {
  checked: boolean;
  onChange?: (v: boolean) => void;
  disabled?: boolean;
  etiqueta: string;
}) {
  return (
    <input
      type="checkbox"
      role="switch"
      className="switch"
      checked={checked}
      disabled={disabled}
      aria-label={etiqueta}
      onChange={(e) => onChange?.(e.target.checked)}
    />
  );
}
