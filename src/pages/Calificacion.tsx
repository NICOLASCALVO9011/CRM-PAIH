import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { useSession } from "../lib/session";
import { cop, descargarCSV, etapa as etapaDe, fecha } from "../lib/format";
import {
  LECTURA,
  NIVEL_CIERRE,
  configCalificacion,
  type CriterioCalificacion,
  type FilaCalificacion,
  type NivelCierre,
} from "../lib/calificacion";
import { Cargando, ErrorBox, Panel, Pestanas } from "../components/ui";
import { usePaginacion } from "../components/Paginacion";

type Pestana = "oportunidades" | "vendedores" | "guia";

/** Punto de color con el puntaje (cerca / en duda / lejos). */
function Puntaje({ f }: { f: FilaCalificacion }) {
  const n = NIVEL_CIERRE[f.nivel];
  const titulo = `${n.nombre}: ${f.puntaje}/100 (criterios ${f.puntaje_criterios}, señales ${f.senales})` + (f.razones_salud.length ? ". Señales en contra: " + f.razones_salud.join("; ") : "");
  return (
    <span className="punto-salud" title={titulo} aria-label={titulo}>
      <i style={{ background: n.color }} />
      {f.puntaje}
    </span>
  );
}

export default function Calificacion() {
  const { nombre, puede, perfiles } = useSession();
  const [params, setParams] = useSearchParams();
  const pedida = params.get("pestana") as Pestana | null;
  const activa: Pestana = pedida === "vendedores" || pedida === "guia" ? pedida : "oportunidades";
  const [vendedor, setVendedor] = useState("");
  const [nivel, setNivel] = useState<"" | NivelCierre | "optimista" | "sin">("");

  const q = useQuery(() => supabase.from("calificacion_oportunidades").select("*").order("valor_mensual", { ascending: false }), []);
  const crit = useQuery(() => supabase.from("calificacion_criterios").select("*").eq("activo", true).order("orden"), []);
  const cfgQ = useQuery(() => supabase.from("configuracion").select("calificacion").eq("id", 1).single(), []);
  const filas = useMemo(() => (q.data as FilaCalificacion[] | null) ?? [], [q.data]);
  const ids = useMemo(() => [...new Set(filas.map((f) => f.entidad_id))], [filas]);
  const ents = useQuery(
    () => supabase.from("entidades").select("id,nombre").in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
    [ids.join(",")],
  );
  const entidad = useMemo(() => new Map(((ents.data as { id: string; nombre: string }[] | null) ?? []).map((e) => [e.id, e.nombre])), [ents.data]);
  const cfg = configCalificacion((cfgQ.data as { calificacion?: unknown } | null)?.calificacion);
  const criterios = (crit.data as CriterioCalificacion[] | null) ?? [];

  const filtradas = filas.filter(
    (f) =>
      (!vendedor || f.responsable_id === vendedor) &&
      (!nivel ||
        (nivel === "optimista" ? f.lectura === "optimista" : nivel === "sin" ? f.respondidos === 0 : f.nivel === nivel)),
  );
  const pag = usePaginacion(filtradas);

  // Ranking por vendedor.
  const ranking = useMemo(() => {
    const m = new Map<string, FilaCalificacion[]>();
    for (const f of filas) {
      const k = f.responsable_id ?? "";
      m.set(k, [...(m.get(k) ?? []), f]);
    }
    return [...m.entries()]
      .map(([id, l]) => {
        const valor = l.reduce((s, f) => s + f.valor_mensual, 0);
        const faltas = new Map<string, number>();
        for (const f of l) for (const c of f.faltan) faltas.set(c, (faltas.get(c) ?? 0) + 1);
        const debil = [...faltas.entries()].sort((a, b) => b[1] - a[1])[0];
        return {
          id,
          n: l.length,
          sinCalificar: l.filter((f) => f.respondidos === 0).length,
          promedio: Math.round(l.reduce((s, f) => s + f.puntaje, 0) / l.length),
          ponderado: valor ? Math.round(l.reduce((s, f) => s + f.puntaje * f.valor_mensual, 0) / valor) : 0,
          cerca: l.filter((f) => f.nivel === "cerca").length,
          duda: l.filter((f) => f.nivel === "duda").length,
          lejos: l.filter((f) => f.nivel === "lejos").length,
          valorCerca: l.filter((f) => f.nivel === "cerca").reduce((s, f) => s + f.valor_mensual, 0),
          optimistas: l.filter((f) => f.lectura === "optimista").length,
          debil: debil ? `${debil[0]} (${debil[1]} de ${l.length})` : "—",
        };
      })
      .sort((a, b) => b.ponderado - a.ponderado);
  }, [filas]);

  const total = (n: NivelCierre) => filas.filter((f) => f.nivel === n);
  const optimistas = filas.filter((f) => f.lectura === "optimista");
  const sinCalificar = filas.filter((f) => f.respondidos === 0);

  const exportar = () =>
    descargarCSV(`calificacion-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Entidad", "Oportunidad", "Vendedor", "Etapa", "Valor mensual", "Puntaje", "Nivel", "Criterios", "Señales", "Probabilidad declarada", "Lectura", "Qué falta", "Última calificación"],
      ...filtradas.map((f) => [
        entidad.get(f.entidad_id) ?? "",
        f.titulo,
        nombre(f.responsable_id),
        etapaDe(f.etapa).nombre,
        Math.round(f.valor_mensual),
        f.puntaje,
        NIVEL_CIERRE[f.nivel].nombre,
        f.puntaje_criterios,
        f.senales,
        f.probabilidad,
        LECTURA[f.lectura].nombre,
        f.faltan.join(", "),
        f.calificada_en ? fecha(f.calificada_en) : "Sin calificar",
      ]),
    ]);

  if (q.error && !q.data)
    return (
      <ErrorBox
        error={/calificacion_oportunidades|does not exist|schema cache/i.test(q.error) ? "Falta ejecutar la actualización de la base de datos de la calificación (20270315000000_calificacion_oportunidades.sql)." : q.error}
        reintentar={q.reload}
      />
    );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Calificación de oportunidades</h1>
          <p className="sub">Qué tan cerca está cada negociación, medido con criterios y no con intuición. Solo oportunidades abiertas.</p>
        </div>
        <div className="actions">
          <Link className="btn" to="/embudo?vista=grafico">Ver en el embudo gráfico</Link>
          {puede("exportar") && activa === "oportunidades" && <button type="button" onClick={exportar} disabled={!filtradas.length}>Exportar a Excel</button>}
        </div>
      </div>
      <Pestanas<Pestana>
        etiqueta="Secciones de la calificación"
        activa={activa}
        onCambio={(id) => setParams({ pestana: id }, { replace: true })}
        pestanas={[
          { id: "oportunidades", titulo: "Oportunidades", aviso: optimistas.length },
          { id: "vendedores", titulo: "Por vendedor" },
          { id: "guia", titulo: "Cómo funciona y capacitación" },
        ]}
      />
      <div role="tabpanel">
        {q.loading && !q.data ? (
          <Cargando />
        ) : activa === "oportunidades" ? (
          <div className="stack">
            <div className="seg-kpis">
              {(["cerca", "duda", "lejos"] as const).map((n) => (
                <button key={n} type="button" className="seg-kpi" style={{ ["--c" as string]: NIVEL_CIERRE[n].color, textAlign: "left" }} onClick={() => setNivel(nivel === n ? "" : n)} aria-pressed={nivel === n}>
                  <span className="note">{NIVEL_CIERRE[n].emoji} {NIVEL_CIERRE[n].nombre}</span>
                  <b>{total(n).length}</b>
                  <small className="note">{cop(total(n).reduce((s, f) => s + f.valor_mensual, 0))}/mes</small>
                </button>
              ))}
              <button type="button" className="seg-kpi" style={{ ["--c" as string]: "var(--bad)", textAlign: "left" }} onClick={() => setNivel(nivel === "optimista" ? "" : "optimista")} aria-pressed={nivel === "optimista"}>
                <span className="note">Probabilidad optimista</span>
                <b>{optimistas.length}</b>
                <small className="note">{cfg.brecha_optimismo}+ puntos sobre la calificación</small>
              </button>
              <button type="button" className="seg-kpi" style={{ ["--c" as string]: "var(--muted)", textAlign: "left" }} onClick={() => setNivel(nivel === "sin" ? "" : "sin")} aria-pressed={nivel === "sin"}>
                <span className="note">Sin calificar</span>
                <b>{sinCalificar.length}</b>
                <small className="note">ningún criterio marcado</small>
              </button>
            </div>
            <Panel
              titulo={`Oportunidades (${filtradas.length})`}
              color="adm"
              accion={
                <select value={vendedor} onChange={(e) => setVendedor(e.target.value)} aria-label="Vendedor" style={{ width: "auto" }}>
                  <option value="">Todo el equipo</option>
                  {perfiles.filter((p) => p.activo).map((p) => (
                    <option key={p.id} value={p.id}>{p.nombre || p.correo}</option>
                  ))}
                </select>
              }
            >
              {filtradas.length ? (
                <div className="tablebox">
                  <table style={{ minWidth: 900 }}>
                    <thead>
                      <tr>
                        <th>Oportunidad</th>
                        <th>Vendedor</th>
                        <th>Etapa</th>
                        <th className="r">Mensual</th>
                        <th className="r" title="Criterios + señales automáticas">Puntaje</th>
                        <th title="Probabilidad que declaró el vendedor frente a la calificación">Declarada</th>
                        <th>Qué le falta</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pag.filas.map((f) => (
                        <tr key={f.oportunidad_id}>
                          <td>
                            <Link to={`/oportunidades/${f.oportunidad_id}`}><b>{entidad.get(f.entidad_id) ?? "…"}</b></Link>
                            <div className="note">{f.titulo}</div>
                          </td>
                          <td>{nombre(f.responsable_id)}</td>
                          <td>{etapaDe(f.etapa).nombre}</td>
                          <td className="r money">{cop(f.valor_mensual)}</td>
                          <td className="r"><Puntaje f={f} /></td>
                          <td>
                            {f.probabilidad} %{" "}
                            <span style={{ color: LECTURA[f.lectura].color, fontWeight: 600 }} title={LECTURA[f.lectura].ayuda}>· {LECTURA[f.lectura].nombre}</span>
                          </td>
                          <td>
                            {f.respondidos === 0 ? (
                              <span className="note">Sin calificar</span>
                            ) : f.faltan.length ? (
                              <span>{f.faltan.slice(0, 3).join(", ")}{f.faltan.length > 3 ? ` y ${f.faltan.length - 3} más` : ""}</span>
                            ) : (
                              <span className="note">Todos los criterios confirmados</span>
                            )}
                            {f.calificada_en && <div className="note">Actualizada {fecha(f.calificada_en)}</div>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {pag.control}
                </div>
              ) : (
                <p className="empty">No hay oportunidades abiertas con este filtro.</p>
              )}
            </Panel>
          </div>
        ) : activa === "vendedores" ? (
          <Panel titulo="Ranking por vendedor" color="adm">
            {ranking.length ? (
              <div className="tablebox">
                <table style={{ minWidth: 860 }}>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Vendedor</th>
                      <th className="r">Abiertas</th>
                      <th className="r" title="Promedio del puntaje, pesando más las oportunidades de mayor valor">Puntaje ponderado</th>
                      <th className="r">Promedio</th>
                      <th>🟢 / 🟡 / 🔴</th>
                      <th className="r">Valor cerca</th>
                      <th className="r">Optimistas</th>
                      <th className="r">Sin calificar</th>
                      <th>Criterio más débil</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ranking.map((r, i) => (
                      <tr key={r.id}>
                        <td>{i + 1}</td>
                        <td>
                          <button type="button" className="ghost" style={{ padding: 0, color: "var(--navy)", fontWeight: 600 }} onClick={() => { setVendedor(r.id); setNivel(""); setParams({ pestana: "oportunidades" }, { replace: true }); }}>
                            {r.id ? nombre(r.id) : "Sin responsable"}
                          </button>
                        </td>
                        <td className="r">{r.n}</td>
                        <td className="r"><b>{r.ponderado}</b></td>
                        <td className="r">{r.promedio}</td>
                        <td>{r.cerca} / {r.duda} / {r.lejos}</td>
                        <td className="r money">{cop(r.valorCerca)}</td>
                        <td className="r" style={r.optimistas ? { color: "var(--bad)", fontWeight: 600 } : undefined}>{r.optimistas}</td>
                        <td className="r">{r.sinCalificar}</td>
                        <td>{r.debil}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty">Aún no hay oportunidades abiertas.</p>
            )}
            <p className="note" style={{ marginBottom: 0 }}>
              El «criterio más débil» es el que más le falta confirmar al vendedor en sus oportunidades: es el tema para la próxima sesión de acompañamiento.
            </p>
          </Panel>
        ) : (
          <GuiaMetodo criterios={criterios} cfg={cfg} />
        )}
      </div>
    </>
  );
}

/** Explicación de la metodología y guía corta para capacitar al equipo. */
function GuiaMetodo({ criterios, cfg }: { criterios: CriterioCalificacion[]; cfg: ReturnType<typeof configCalificacion> }) {
  return (
    <div className="grid2">
      <div className="stack">
        <Panel titulo="Cómo se calcula" color="adm">
          <p>
            Cada oportunidad se califica con {criterios.length} criterios (una versión simple de MEDDPICC, el método que usan los equipos de venta
            consultiva). El vendedor marca cada uno como <b>Sí</b> (puntos completos, con evidencia), <b>A medias</b> (la mitad) o <b>No</b>.
          </p>
          <ul>
            {criterios.map((c) => (
              <li key={c.id}><b>{c.nombre}</b> ({c.peso} pts): {c.pregunta}</li>
            ))}
          </ul>
          <p>
            A eso se suman las <b>señales automáticas</b> que el CRM ya mide ({cfg.peso_senales} % del puntaje): el semáforo de salud (próximo paso,
            días en la etapa, última actividad, comité de compra, propuesta vencida) y si el cliente abrió la propuesta en línea en los últimos 14 días.
          </p>
          <p>
            <b>🟢 Cerca</b> desde {cfg.cerca} puntos, <b>🟡 En duda</b> desde {cfg.duda}, <b>🔴 Lejos</b> por debajo. Si el vendedor declara una
            probabilidad {cfg.brecha_optimismo} puntos o más por encima del puntaje, la oportunidad se marca <b>Optimista</b>.
          </p>
          <p className="note" style={{ marginBottom: 0 }}>
            {cfg.exigir
              ? "La regla de avance está encendida: el embudo no deja pasar de etapa sin el puntaje mínimo de criterios."
              : "La regla de avance está apagada: el puntaje mínimo por etapa solo se recomienda. Se enciende en Configuración › Calificación."}
          </p>
        </Panel>
        <Panel titulo="Cómo leerlo como gerente comercial" color="teal">
          <ul>
            <li><b>Optimistas primero:</b> en la reunión semanal revise las oportunidades marcadas «Optimista». Pregunte por la evidencia de cada «Sí».</li>
            <li><b>Valor cerca vs. meta:</b> el valor en 🟢 es lo que realmente puede entrar este mes; compárelo con el pronóstico.</li>
            <li><b>Criterio más débil:</b> si un vendedor siempre falla en «Quién firma», acompáñelo a la próxima visita con el gerente de la entidad.</li>
            <li><b>Sin calificar:</b> una oportunidad sin calificar no se debe contar en el pronóstico comprometido.</li>
          </ul>
        </Panel>
      </div>
      <div className="stack">
        <Panel titulo="Capacitación del equipo (45 minutos)" color="rad">
          <ol>
            <li><b>Por qué (5 min):</b> la probabilidad «a ojo» falla. Con criterios, todos medimos igual y el gerente sabe dónde ayudar.</li>
            <li><b>Los criterios (15 min):</b> recorra cada uno con el botón «¿Cómo saberlo?» de la oportunidad y sus ejemplos de clínicas y hospitales.</li>
            <li><b>Evidencia (10 min):</b> un «Sí» necesita quién lo dijo o qué documento lo muestra. «Creo que sí» es «A medias».</li>
            <li><b>Práctica (10 min):</b> cada vendedor califica en vivo sus 3 oportunidades más grandes; el gerente pregunta por cada «Sí».</li>
            <li><b>Rutina (5 min):</b> actualizar la calificación después de cada reunión con el cliente y antes de la revisión semanal.</li>
          </ol>
          <p className="note" style={{ marginBottom: 0 }}>
            Sugerencia: las dos primeras semanas deje la regla de avance apagada. Cuando todos califiquen, enciéndala en Configuración › Calificación.
          </p>
        </Panel>
        <Panel titulo="Preguntas que destapan cada criterio" color="fact">
          {criterios.map((c) => (
            <div key={c.id} style={{ marginBottom: 10 }}>
              <b>{c.nombre}</b>
              {c.guia && <div>{c.guia}</div>}
              {c.ejemplo && <div className="note">Ejemplo: {c.ejemplo}</div>}
            </div>
          ))}
        </Panel>
      </div>
    </div>
  );
}
