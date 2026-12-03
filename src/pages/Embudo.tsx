import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { ETAPAS, MOTIVOS_PERDIDA, etapasPermitidas, puedePasar, copCorto, diasDesde, etapa as etapaDe, descargarCSV, cop, fecha } from "../lib/format";
import type { Etapa, Oportunidad } from "../lib/types";
import { Cargando, ErrorBox, Modal } from "../components/ui";
import { OportunidadForm } from "../components/forms";

export default function Embudo() {
  const { perfiles, nombre } = useSession();
  const nav = useNavigate();
  const [resp, setResp] = useState("");
  const [buscar, setBuscar] = useState("");
  const [cerradas, setCerradas] = useState(false);
  const [nueva, setNueva] = useState(false);
  const [sobre, setSobre] = useState<Etapa | null>(null);
  const [perder, setPerder] = useState<{ o: Oportunidad; motivo: string } | null>(null);
  const [error, setError] = useState("");

  const q = useQuery(() => supabase.from("oportunidades").select("*, entidades(id,nombre,ciudad)").order("actualizado_en", { ascending: false }), []);
  const lista = (q.data as Oportunidad[] | null) ?? [];

  const filtradas = useMemo(() => {
    const b = buscar.trim().toLowerCase();
    return lista.filter(
      (o) =>
        (!resp || o.responsable_id === resp) &&
        (!b || o.titulo.toLowerCase().includes(b) || (o.entidades?.nombre ?? "").toLowerCase().includes(b)),
    );
  }, [lista, resp, buscar]);

  const columnas = ETAPAS.filter((e) => cerradas || (e.id !== "ganada" && e.id !== "perdida"));

  const mover = async (o: Oportunidad, et: Etapa, motivo = "") => {
    if (o.etapa === et) return;
    if (!puedePasar(o.etapa, et)) {
      setError(
        o.etapa === "ganada" || o.etapa === "perdida"
          ? `«${o.titulo}» ya está ${etapaDe(o.etapa).nombre.toLowerCase()}: es una etapa final. Solo el director puede reabrirla desde la oportunidad.`
          : `El embudo solo avanza: «${o.titulo}» no puede volver de ${etapaDe(o.etapa).nombre} a ${etapaDe(et).nombre}.`,
      );
      return;
    }
    if (et === "perdida" && !motivo) {
      setPerder({ o, motivo: "" });
      return;
    }
    setError("");
    const prob = etapaDe(et).prob;
    q.setData(lista.map((x) => (x.id === o.id ? { ...x, etapa: et, probabilidad: prob, etapa_desde: new Date().toISOString() } : x)));
    const { error } = await supabase.from("oportunidades").update({ etapa: et, probabilidad: prob, motivo_perdida: motivo }).eq("id", o.id);
    if (error) setError(errorText(error));
    q.reload();
  };

  const exportar = () =>
    descargarCSV(`embudo-paih-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Entidad", "Oportunidad", "Etapa", "Valor mensual", "Probabilidad %", "Valor ponderado", "Cierre estimado", "Responsable", "Días en la etapa", "Motivo de pérdida"],
      ...filtradas.map((o) => [
        o.entidades?.nombre,
        o.titulo,
        etapaDe(o.etapa).nombre,
        Math.round(o.valor_mensual),
        o.probabilidad,
        Math.round((o.valor_mensual * o.probabilidad) / 100),
        o.cierre_estimado ?? "",
        nombre(o.responsable_id),
        diasDesde(o.etapa_desde),
        MOTIVOS_PERDIDA[o.motivo_perdida] ?? "",
      ]),
    ]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Embudo de oportunidades</h1>
          <p className="sub">Arrastre una tarjeta a una etapa siguiente o cámbiela con el selector. El embudo solo avanza; Perdida se puede marcar en cualquier momento.</p>
        </div>
        <div className="actions">
          <button type="button" onClick={exportar}>Exportar a Excel (CSV)</button>
          <button type="button" className="primary" onClick={() => setNueva(true)}>Nueva oportunidad</button>
        </div>
      </div>
      <div className="toolbar">
        <label className="search grow">
          Buscar
          <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Entidad u oportunidad" />
        </label>
        <label style={{ width: 220 }}>
          Responsable
          <select value={resp} onChange={(e) => setResp(e.target.value)}>
            <option value="">Todo el equipo</option>
            {perfiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre || p.correo}
              </option>
            ))}
          </select>
        </label>
        <label className="check" style={{ paddingBottom: 8 }}>
          <input type="checkbox" checked={cerradas} onChange={(e) => setCerradas(e.target.checked)} /> Mostrar ganadas y perdidas
        </label>
      </div>
      <ErrorBox error={q.error || error} reintentar={q.reload} />
      {q.loading && !q.data ? (
        <Cargando />
      ) : (
        <div className="board">
          {columnas.map((col) => {
            const items = filtradas.filter((o) => o.etapa === col.id);
            const total = items.reduce((s, o) => s + Number(o.valor_mensual), 0);
            const pond = items.reduce((s, o) => s + (Number(o.valor_mensual) * o.probabilidad) / 100, 0);
            return (
              <section
                key={col.id}
                className={"col" + (sobre === col.id ? " over" : "")}
                style={{ ["--c" as string]: col.color }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setSobre(col.id);
                }}
                onDragLeave={() => setSobre(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setSobre(null);
                  const o = lista.find((x) => x.id === e.dataTransfer.getData("text/plain"));
                  if (o) mover(o, col.id);
                }}
                aria-label={col.nombre}
              >
                <div className="col-head">
                  <b>
                    {col.nombre} <span className="chip">{items.length}</span>
                  </b>
                  <small className="money">
                    {copCorto(total)}/mes{col.id !== "ganada" && col.id !== "perdida" ? ` · pond. ${copCorto(pond)}` : ""}
                  </small>
                </div>
                <div className="cards">
                  {items.map((o) => (
                    <article
                      key={o.id}
                      className="card"
                      draggable
                      onDragStart={(e) => e.dataTransfer.setData("text/plain", o.id)}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest("select,a")) return;
                        nav(`/oportunidades/${o.id}`);
                      }}
                    >
                      <span className="e">{o.entidades?.nombre}</span>
                      <Link className="t" to={`/oportunidades/${o.id}`}>{o.titulo}</Link>
                      <span className="m">
                        <span className="money">{cop(o.valor_mensual)}/mes</span>
                        <span>{o.probabilidad} %</span>
                      </span>
                      <span className="m">
                        <span>{nombre(o.responsable_id)}</span>
                        <span title="Días en esta etapa">{diasDesde(o.etapa_desde)} d</span>
                      </span>
                      {o.cierre_estimado && <span className="m"><span>Cierre {fecha(o.cierre_estimado)}</span></span>}
                      <select value={o.etapa} onChange={(e) => mover(o, e.target.value as Etapa)} aria-label="Cambiar etapa" disabled={o.etapa === "ganada" || o.etapa === "perdida"}>
                        {etapasPermitidas(o.etapa).map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.nombre}
                          </option>
                        ))}
                      </select>
                    </article>
                  ))}
                  {!items.length && <p className="note" style={{ textAlign: "center", padding: 8 }}>Sin oportunidades</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}
      <OportunidadForm
        abierto={nueva}
        onCerrar={() => setNueva(false)}
        onGuardado={(o) => {
          setNueva(false);
          nav(`/oportunidades/${o.id}`);
        }}
      />
      <Modal
        titulo="Marcar como perdida"
        abierto={!!perder}
        onCerrar={() => setPerder(null)}
        textoEnviar="Marcar perdida"
        onEnviar={() => {
          if (!perder?.motivo) return;
          const p = perder;
          setPerder(null);
          mover(p.o, "perdida", p.motivo);
        }}
      >
        <p style={{ margin: 0 }}>
          {perder?.o.entidades?.nombre} · {perder?.o.titulo}
        </p>
        <label>
          ¿Por qué se perdió?
          <select value={perder?.motivo ?? ""} onChange={(e) => perder && setPerder({ ...perder, motivo: e.target.value })} required>
            <option value="">Elija el motivo…</option>
            {Object.entries(MOTIVOS_PERDIDA).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
        </label>
      </Modal>
    </>
  );
}
