import { useEffect, useState } from "react";
import { supabase, errorText } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { useSession } from "../lib/session";
import { etapa as etapaDe, etapaFinal, fechaHora, ETAPAS } from "../lib/format";
import {
  ESTADOS,
  LECTURA,
  NIVEL_CIERRE,
  configCalificacion,
  nivelDe,
  puntajeCriterios,
  type CriterioCalificacion,
  type EstadoCriterio,
  type FilaCalificacion,
  type RespuestaCalificacion,
} from "../lib/calificacion";
import type { Oportunidad } from "../lib/types";
import { Panel } from "./ui";

interface Borrador {
  estado: EstadoCriterio | null;
  evidencia: string;
  error: string;
  guardando: boolean;
}

const VACIO: Borrador = { estado: null, evidencia: "", error: "", guardando: false };

/** Calificación de la oportunidad: el vendedor marca cada criterio con evidencia; muestra el puntaje y qué tan cerca está. */
export function CalificacionPanel({ oportunidad }: { oportunidad: Oportunidad }) {
  const { nombre, puedeAprobar } = useSession();
  const crit = useQuery(() => supabase.from("calificacion_criterios").select("*").eq("activo", true).order("orden"), []);
  const resp = useQuery(() => supabase.from("oportunidad_calificacion").select("*").eq("oportunidad_id", oportunidad.id), [oportunidad.id]);
  const fila = useQuery(
    () => supabase.from("calificacion_oportunidades").select("*").eq("oportunidad_id", oportunidad.id).maybeSingle(),
    [oportunidad.id, resp.data, oportunidad.etapa, oportunidad.probabilidad],
  );
  const cfgQ = useQuery(() => supabase.from("configuracion").select("calificacion").eq("id", 1).single(), []);
  const [borradores, setBorradores] = useState<Record<string, Borrador>>({});
  const [abierta, setAbierta] = useState<string | null>(null);

  const criterios = (crit.data as CriterioCalificacion[] | null) ?? [];
  const respuestas = (resp.data as RespuestaCalificacion[] | null) ?? [];

  useEffect(() => {
    const b: Record<string, Borrador> = {};
    for (const r of (resp.data as RespuestaCalificacion[] | null) ?? []) b[r.criterio_id] = { estado: r.estado, evidencia: r.evidencia, error: "", guardando: false };
    setBorradores(b);
  }, [resp.data]);

  // Sin la migración en Supabase, el panel no aparece.
  if (crit.error && !crit.data) return null;
  if (!criterios.length) return null;

  const cfg = configCalificacion((cfgQ.data as { calificacion?: unknown } | null)?.calificacion);
  const puntaje = puntajeCriterios(criterios, respuestas);
  const f = fila.data as FilaCalificacion | null;
  const total = f?.puntaje ?? puntaje;
  const nivel = f?.nivel ?? nivelDe(total, cfg);
  const n = NIVEL_CIERRE[nivel];

  // Próxima etapa con puntaje mínimo exigido.
  const orden = ETAPAS.findIndex((e) => e.id === oportunidad.etapa);
  const siguiente = !etapaFinal(oportunidad.etapa)
    ? ETAPAS.slice(orden + 1).find((e) => e.id !== "perdida" && (cfg.minimos[e.id] ?? 0) > 0)
    : undefined;
  const minimo = siguiente ? cfg.minimos[siguiente.id] ?? 0 : 0;

  const set = (id: string, cambio: Partial<Borrador>) =>
    setBorradores((b) => ({ ...b, [id]: { ...VACIO, ...b[id], ...cambio } }));

  const guardar = async (c: CriterioCalificacion, estado: EstadoCriterio, evidencia: string) => {
    if (estado === "si" && evidencia.trim().length < 3) {
      set(c.id, { estado, evidencia, error: "Para marcar «Sí» escriba la evidencia: quién lo dijo o qué documento lo muestra." });
      setAbierta(c.id);
      return;
    }
    set(c.id, { estado, evidencia, error: "", guardando: true });
    const { error } = await supabase
      .from("oportunidad_calificacion")
      .upsert({ oportunidad_id: oportunidad.id, criterio_id: c.id, estado, evidencia: evidencia.trim() }, { onConflict: "oportunidad_id,criterio_id" });
    set(c.id, { guardando: false, error: error ? errorText(error) : "" });
    if (!error) resp.reload();
  };

  return (
    <Panel titulo={`Calificación · ${n.emoji} ${n.nombre}`} color="adm">
      <div className="cal-resumen" style={{ ["--c" as string]: n.color }}>
        <div className="cal-numero">
          <b>{total}</b>
          <span>de 100</span>
        </div>
        <div className="grow">
          <div className="cal-barra" aria-hidden="true"><i style={{ width: `${total}%` }} /></div>
          <div className="note">
            Criterios {puntaje} · señales automáticas {f?.senales ?? "—"} (peso {cfg.peso_senales} %)
            {f?.propuesta_vista && " · el cliente abrió la propuesta en los últimos 14 días"}
          </div>
          {f && (
            <div className="note">
              Probabilidad declarada {f.probabilidad} % ·{" "}
              <span style={{ color: LECTURA[f.lectura].color, fontWeight: 600 }} title={LECTURA[f.lectura].ayuda}>{LECTURA[f.lectura].nombre}</span>
            </div>
          )}
        </div>
      </div>
      {siguiente && (
        <p className={"note " + (cfg.exigir && puntaje < minimo ? "cal-exigido" : "")}>
          {cfg.exigir
            ? `Para pasar a ${siguiente.nombre} se exigen ${minimo} puntos de criterios (tiene ${puntaje}).`
            : `Recomendado para pasar a ${siguiente.nombre}: ${minimo} puntos de criterios (tiene ${puntaje}).`}
        </p>
      )}
      <ul className="cal-lista">
        {criterios.map((c) => {
          const b = borradores[c.id];
          const r = respuestas.find((x) => x.criterio_id === c.id);
          const estado = b?.estado ?? null;
          const cambioEvidencia = !!b && b.evidencia.trim() !== (r?.evidencia ?? "") && !!estado;
          return (
            <li key={c.id} className={"cal-item " + (estado ?? "vacio")} title={r ? `Actualizado ${fechaHora(r.actualizado_en)} · ${nombre(r.actualizado_por)}` : undefined}>
              <div className="cal-fila">
                <div className="grow">
                  <b>{c.nombre}</b> <span className="note">· {c.peso} pts</span>
                  <div className="note">{c.pregunta}</div>
                </div>
                <div className="segmento" role="group" aria-label={c.nombre}>
                  {ESTADOS.map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      className={estado === e.id ? "activo" : ""}
                      aria-pressed={estado === e.id}
                      disabled={b?.guardando}
                      onClick={() => guardar(c, e.id, b?.evidencia ?? "")}
                    >
                      {e.nombre}
                    </button>
                  ))}
                </div>
              </div>
              {(estado === "si" || abierta === c.id || !!r?.evidencia) && (
                <div className="row" style={{ marginTop: 6 }}>
                  <label className="grow">
                    Evidencia {estado === "si" ? "(obligatoria)" : "(opcional)"}
                    <input
                      value={b?.evidencia ?? ""}
                      maxLength={500}
                      placeholder="Quién lo dijo, cuándo, o qué documento lo muestra"
                      onChange={(e) => set(c.id, { evidencia: e.target.value })}
                      onKeyDown={(e) => { if (e.key === "Enter" && estado) guardar(c, estado, b?.evidencia ?? ""); }}
                    />
                  </label>
                  {cambioEvidencia && <button type="button" disabled={b?.guardando} onClick={() => estado && guardar(c, estado, b?.evidencia ?? "")}>Guardar</button>}
                </div>
              )}
              {b?.error && <div className="error">{b.error}</div>}
              <button type="button" className="ghost small" onClick={() => setAbierta(abierta === c.id ? null : c.id)} aria-expanded={abierta === c.id}>
                {abierta === c.id ? "Ocultar guía" : "¿Cómo saberlo?"}
              </button>
              {abierta === c.id && (
                <div className="cal-guia">
                  {c.guia && <p>{c.guia}</p>}
                  {c.ejemplo && <p><b>En una clínica u hospital se ve así:</b> {c.ejemplo}</p>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="note" style={{ marginBottom: 0 }}>
        Etapa actual: {etapaDe(oportunidad.etapa).nombre}. Sí = puntos completos, A medias = la mitad.
        {puedeAprobar && " Los criterios y pesos se ajustan en Configuración › Calificación."}
      </p>
    </Panel>
  );
}
