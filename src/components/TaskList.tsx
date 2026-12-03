import { useState } from "react";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { TIPOS_TAREA, hoy, sumarDias, vencimiento } from "../lib/format";
import type { Tarea } from "../lib/types";
import { TareaForm } from "./forms";
import { ActividadForm } from "./ActividadForm";

/**
 * Lista de tareas con casilla para marcarlas hechas, edición al hacer clic y atajos para posponer.
 * Una tarea de una oportunidad se cumple registrando la actividad con su resultado y el próximo paso.
 */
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
  const [cumpliendo, setCumpliendo] = useState<Tarea | null>(null);
  const [error, setError] = useState("");

  const alternar = async (t: Tarea) => {
    setError("");
    if (!t.hecha && t.oportunidad_id) return setCumpliendo(t);
    const { error } = await supabase.from("tareas").update({ hecha: !t.hecha }).eq("id", t.id);
    if (error) setError(errorText(error));
    onCambio();
  };

  const posponer = async (t: Tarea, dias: number) => {
    setError("");
    const { error } = await supabase.from("tareas").update({ vence: sumarDias(hoy(), dias) }).eq("id", t.id);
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
              <input
                type="checkbox"
                checked={t.hecha}
                onChange={() => alternar(t)}
                aria-label={"Marcar hecha: " + t.titulo}
                title={!t.hecha && t.oportunidad_id ? "Marcar hecha: registra el resultado y el próximo paso" : undefined}
              />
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
                  {!t.hecha && (
                    <select
                      className="posponer"
                      value=""
                      onChange={(e) => e.target.value && posponer(t, Number(e.target.value))}
                      aria-label={"Posponer: " + t.titulo}
                    >
                      <option value="">Posponer…</option>
                      <option value="1">A mañana</option>
                      <option value="3">En 3 días</option>
                      <option value="7">En una semana</option>
                    </select>
                  )}
                </div>
                {t.resultado && <div className="note">{t.resultado}</div>}
              </div>
            </li>
          );
        })}
      </ul>
      <ActividadForm
        abierto={!!cumpliendo}
        oportunidadId={cumpliendo?.oportunidad_id ?? null}
        tarea={cumpliendo}
        onCerrar={() => setCumpliendo(null)}
        onGuardado={() => {
          setCumpliendo(null);
          onCambio();
        }}
      />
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
