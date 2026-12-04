import type { FilaSalud } from "../lib/types";

export const NIVELES: Record<FilaSalud["nivel"], { nombre: string; color: string }> = {
  verde: { nombre: "Sana", color: "var(--m-rad)" },
  amarillo: { nombre: "En observación", color: "var(--warn)" },
  rojo: { nombre: "En riesgo", color: "var(--bad)" },
};

/** Punto de color con el puntaje; las razones salen al pasar el mouse. */
export function PuntoSalud({ s }: { s: FilaSalud | undefined }) {
  if (!s) return <span className="note">—</span>;
  const n = NIVELES[s.nivel];
  const titulo = `${n.nombre} (${s.puntaje}/100)` + (s.razones.length ? ": " + s.razones.join("; ") : "");
  return (
    <span className={"punto-salud " + s.nivel} title={titulo} aria-label={titulo}>
      <i style={{ background: n.color }} />
      {s.puntaje}
    </span>
  );
}

/** Semáforo completo para la ficha de la oportunidad. */
export function SemaforoSalud({ s }: { s: FilaSalud | null }) {
  if (!s) return null;
  const n = NIVELES[s.nivel];
  return (
    <section className={"semaforo " + s.nivel} aria-label="Salud de la oportunidad">
      <div className="semaforo-head">
        <span className="luces" aria-hidden="true">
          {(["rojo", "amarillo", "verde"] as const).map((l) => (
            <i key={l} className={l === s.nivel ? "on " + l : l} />
          ))}
        </span>
        <div>
          <b>{n.nombre}</b> <span className="note">· {s.puntaje} de 100</span>
          <div className="note">{s.razones.length ? "Qué la pone en riesgo:" : "Tiene próximo paso, actividad reciente y avanza a tiempo."}</div>
        </div>
      </div>
      {s.razones.length > 0 && (
        <ul>
          {s.razones.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
