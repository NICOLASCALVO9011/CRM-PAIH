import { useState } from "react";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { TIPOS_TAREA, vencimiento } from "../lib/format";
import type { Tarea } from "../lib/types";
import { TareaForm } from "./forms";

/** Lista de tareas con casilla para marcarlas hechas y edición al hacer clic. */
export function TaskList({
  tareas,
  onCambio,
  mostrarContexto = true,
  vacio = "No hay tareas.",
}: {
  tareas: Tarea[];
  onCambio: () => void;
  mostrarContexto?: boolean;
  vacio?: string;
}) {
  const { nombre } = useSession();
  const [editando, setEditando] = useState<Tarea | null>(null);
  const [error, setError] = useState("");

  const alternar = async (t: Tarea) => {
    setError("");
    const { error } = await supabase.from("tareas").update({ hecha: !t.hecha }).eq("id", t.id);
    if (error) setError(errorText(error));
    onCambio();
  };

  if (!tareas.length) return <p className="empty">{vacio}</p>;
  return (
    <>
      {error && <div className="error">{error}</div>}
      <ul className="tasks">
        {tareas.map((t) => {
          const v = vencimiento(t);
          return (
            <li key={t.id}>
              <input type="checkbox" checked={t.hecha} onChange={() => alternar(t)} aria-label={"Marcar hecha: " + t.titulo} />
              <div className={"tt" + (t.hecha ? " done" : "")}>
                <b>
                  <button type="button" className="ghost" style={{ padding: 0, color: "inherit", font: "inherit", fontWeight: 600, whiteSpace: "normal", textAlign: "left" }} onClick={() => setEditando(t)}>
                    {t.titulo}
                  </button>
                </b>
                <div className="meta">
                  <span className={"due " + v.cls}>{v.txt}</span>
                  <span>{TIPOS_TAREA[t.tipo]}</span>
                  <span>{nombre(t.responsable_id)}</span>
                  {mostrarContexto && t.oportunidad_id && (
                    <Link to={`/oportunidades/${t.oportunidad_id}`}>
                      {t.entidades?.nombre ? t.entidades.nombre + " · " : ""}
                      {t.oportunidades?.titulo ?? "Oportunidad"}
                    </Link>
                  )}
                  {mostrarContexto && !t.oportunidad_id && t.entidad_id && <Link to={`/entidades/${t.entidad_id}`}>{t.entidades?.nombre ?? "Entidad"}</Link>}
                  {t.automatica && <span className="chip">Automática</span>}
                </div>
                {t.resultado && <div className="note">{t.resultado}</div>}
              </div>
            </li>
          );
        })}
      </ul>
      <TareaForm
        abierto={!!editando}
        tarea={editando}
        onCerrar={() => setEditando(null)}
        onGuardado={() => {
          setEditando(null);
          onCambio();
        }}
      />
    </>
  );
}
