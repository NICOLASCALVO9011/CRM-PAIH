import { useEffect, useState } from "react";
import { supabase, errorText } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { useSession } from "../lib/session";
import { etapa as etapaDe } from "../lib/format";
import { ETAPAS_CON_MINIMO, configCalificacion, type ConfigCalificacion, type CriterioCalificacion } from "../lib/calificacion";
import { NumeroInput } from "./NumeroInput";
import { ErrorBox, Interruptor, Panel } from "./ui";
import { Ayuda } from "./Ayuda";

const entre = (n: number | null | undefined, min: number, max: number, d: number) => Math.min(max, Math.max(min, Math.round(n ?? d)));

/** Configuración › Calificación: reglas (umbrales, peso de señales, regla de avance) y criterios con sus pesos. */
export function CalificacionConfig() {
  const { puedeAprobar } = useSession();
  return (
    <div className="grid2">
      <div className="stack"><Criterios editable={puedeAprobar} /></div>
      <div className="stack"><Reglas editable={puedeAprobar} /></div>
    </div>
  );
}

function Reglas({ editable }: { editable: boolean }) {
  const q = useQuery(() => supabase.from("configuracion").select("calificacion").eq("id", 1).single(), []);
  const [c, setC] = useState<ConfigCalificacion | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (q.data) setC(configCalificacion((q.data as { calificacion?: unknown }).calificacion));
  }, [q.data]);
  if (!c)
    return (
      <Panel titulo="Reglas de la calificación" color="teal">
        <ErrorBox error={q.error ? "Falta ejecutar la actualización de la base de datos de la calificación." : ""} reintentar={q.reload} />
      </Panel>
    );
  const guardar = async () => {
    setMsg("");
    setError("");
    const cerca = entre(c.cerca, 1, 100, 70);
    const duda = entre(c.duda, 0, 99, 40);
    if (duda >= cerca) return setError("El puntaje de «En duda» debe ser menor que el de «Cerca».");
    const limpio: ConfigCalificacion = {
      exigir: c.exigir,
      minimos: Object.fromEntries(ETAPAS_CON_MINIMO.map((e) => [e, entre(c.minimos[e], 0, 100, 0)]).filter(([, v]) => (v as number) > 0)),
      cerca,
      duda,
      peso_senales: entre(c.peso_senales, 0, 50, 25),
      brecha_optimismo: entre(c.brecha_optimismo, 5, 100, 25),
    };
    const { error } = await supabase.from("configuracion").update({ calificacion: limpio, actualizado_en: new Date().toISOString() }).eq("id", 1);
    if (error) return setError(errorText(error));
    setC(limpio);
    setMsg("Guardado.");
  };
  return (
    <Panel titulo="Reglas de la calificación" color="teal">
      <label className="check" style={{ alignItems: "flex-start" }}>
        <Interruptor etiqueta="Exigir la calificación al avanzar de etapa" checked={c.exigir} disabled={!editable} onChange={(v) => setC({ ...c, exigir: v })} />
        <span>
          <b>Exigir la calificación al avanzar de etapa</b>
          <Ayuda id="calificacion.exigir" />
          <span className="note" style={{ display: "block" }}>
            Encendida, nadie pasa una oportunidad a la etapa sin el puntaje mínimo de criterios (pasar a Perdida siempre se puede, y el gerente comercial
            puede corregir la etapa). Apagada, el mínimo solo se recomienda en la oportunidad.
          </span>
        </span>
      </label>
      <b className="guia-sub">Puntaje mínimo de criterios para entrar a cada etapa (0 = sin mínimo)<Ayuda id="calificacion.minimos" /></b>
      <div className="row">
        {ETAPAS_CON_MINIMO.map((e) => (
          <label key={e} style={{ width: 130 }}>
            {etapaDe(e).nombre}
            <NumeroInput tipo="entero" max={100} disabled={!editable} value={c.minimos[e] ?? 0} onChange={(n) => setC({ ...c, minimos: { ...c.minimos, [e]: n ?? 0 } })} />
          </label>
        ))}
      </div>
      <b className="guia-sub">Semáforo y lectura</b>
      <div className="row">
        <label style={{ width: 130 }}><span>🟢 Cerca desde<Ayuda id="calificacion.cerca" /></span><NumeroInput tipo="entero" max={100} disabled={!editable} value={c.cerca} onChange={(n) => setC({ ...c, cerca: n ?? 70 })} /></label>
        <label style={{ width: 130 }}><span>🟡 En duda desde<Ayuda id="calificacion.duda" /></span><NumeroInput tipo="entero" max={99} disabled={!editable} value={c.duda} onChange={(n) => setC({ ...c, duda: n ?? 40 })} /></label>
        <label style={{ width: 170 }}><span>Peso de señales automáticas (%)<Ayuda id="calificacion.peso_senales" /></span><NumeroInput tipo="entero" max={50} disabled={!editable} value={c.peso_senales} onChange={(n) => setC({ ...c, peso_senales: n ?? 25 })} /></label>
        <label style={{ width: 170 }}><span>Brecha para «Optimista» (puntos)<Ayuda id="calificacion.brecha_optimismo" /></span><NumeroInput tipo="entero" max={100} disabled={!editable} value={c.brecha_optimismo} onChange={(n) => setC({ ...c, brecha_optimismo: n ?? 25 })} /></label>
      </div>
      <p className="note">Puntaje = criterios × {100 - c.peso_senales} % + señales automáticas × {c.peso_senales} %.</p>
      <ErrorBox error={error} />
      {msg && <div className="okbox">{msg}</div>}
      {editable && <div className="actions"><button type="button" className="primary" onClick={guardar}>Guardar</button></div>}
    </Panel>
  );
}

function Criterios({ editable }: { editable: boolean }) {
  const q = useQuery(() => supabase.from("calificacion_criterios").select("*").order("orden"), []);
  const [lista, setLista] = useState<CriterioCalificacion[]>([]);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (q.data) setLista(q.data as CriterioCalificacion[]);
  }, [q.data]);
  if (q.error && !q.data) return null;
  const suma = lista.filter((c) => c.activo).reduce((s, c) => s + (c.peso || 0), 0);
  const cambiar = (i: number, v: Partial<CriterioCalificacion>) => setLista(lista.map((c, j) => (j === i ? { ...c, ...v } : c)));

  const guardar = async () => {
    setMsg("");
    setError("");
    if (lista.some((c) => c.nombre.trim().length < 2)) return setError("Cada criterio necesita un nombre.");
    if (!suma) return setError("Al menos un criterio activo debe tener peso.");
    for (const [i, c] of lista.entries()) {
      const datos = { nombre: c.nombre.trim(), pregunta: c.pregunta.trim(), guia: c.guia.trim(), ejemplo: c.ejemplo.trim(), peso: entre(c.peso, 0, 100, 0), orden: i + 1, activo: c.activo };
      const { error } = c.id.startsWith("nuevo-")
        ? await supabase.from("calificacion_criterios").insert(datos)
        : await supabase.from("calificacion_criterios").update({ ...datos, actualizado_en: new Date().toISOString() }).eq("id", c.id);
      if (error) return setError(`${c.nombre}: ${errorText(error)}`);
    }
    setMsg("Guardado. Las oportunidades se recalculan solas.");
    q.reload();
  };

  return (
    <Panel
      titulo="Criterios y pesos"
      color="adm"
      accion={editable && (
        <button type="button" onClick={() => setLista([...lista, { id: "nuevo-" + Date.now(), nombre: "", pregunta: "", guia: "", ejemplo: "", peso: 0, orden: lista.length + 1, activo: true }])}>
          Agregar criterio
        </button>
      )}
    >
      <p className="note">
        Suma de pesos activos: <b style={{ color: suma === 100 ? "var(--m-rad)" : "var(--warn)" }}>{suma}</b>
        {suma !== 100 && " (se recomienda 100; el puntaje igual se calcula sobre 100)"}. Un criterio no se borra: se desactiva, para no perder lo ya marcado.
      </p>
      {lista.map((c, i) => (
        <fieldset key={c.id} className="cal-config" disabled={!editable}>
          <div className="row">
            <label className="grow"><span>Criterio{i === 0 && <Ayuda id="calificacion.criterio" />}</span><input value={c.nombre} maxLength={80} onChange={(e) => cambiar(i, { nombre: e.target.value })} /></label>
            <label style={{ width: 90 }}><span>Peso{i === 0 && <Ayuda id="calificacion.peso" />}</span><NumeroInput tipo="entero" max={100} value={c.peso} onChange={(n) => cambiar(i, { peso: n ?? 0 })} /></label>
            <label className="check" style={{ paddingBottom: 8 }}>
              <input type="checkbox" checked={c.activo} onChange={(e) => cambiar(i, { activo: e.target.checked })} /> Activo{i === 0 && <Ayuda id="calificacion.activo" />}
            </label>
          </div>
          <label><span>Pregunta para el vendedor{i === 0 && <Ayuda id="calificacion.textos" />}</span><input value={c.pregunta} maxLength={300} onChange={(e) => cambiar(i, { pregunta: e.target.value })} /></label>
          <label>Cómo saberlo (guía)<textarea value={c.guia} maxLength={2000} style={{ minHeight: 48 }} onChange={(e) => cambiar(i, { guia: e.target.value })} /></label>
          <label>Ejemplo en una clínica u hospital<textarea value={c.ejemplo} maxLength={1000} style={{ minHeight: 48 }} onChange={(e) => cambiar(i, { ejemplo: e.target.value })} /></label>
        </fieldset>
      ))}
      <ErrorBox error={error} />
      {msg && <div className="okbox">{msg}</div>}
      {editable && <div className="actions"><button type="button" className="primary" onClick={guardar}>Guardar criterios</button></div>}
    </Panel>
  );
}
