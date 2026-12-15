import { useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { CANALES, ETAPAS_ABIERTAS, MOTIVOS_PERDIDA, RESULTADOS, cop, copCorto, descargarCSV, etapa as etapaDe, hoy, mesMas, sumarDias } from "../lib/format";
import { LIMITES_POR_DEFECTO, type LimitesEtapa } from "../lib/salud";
import type { Canal, Etapa } from "../lib/types";
import { Cargando, ErrorBox, Panel } from "../components/ui";
import { useConfirmar } from "../components/Confirmar";

interface Informe {
  desde: string;
  hasta: string;
  embudo: { etapa: Etapa; llegaron: number; avanzaron: number }[];
  tiempo_etapa: { etapa: Etapa; pasos: number; dias_promedio: number | null; dias_mediana: number | null }[];
  resultado: {
    ganadas: number;
    perdidas: number;
    valor_ganado: number;
    valor_perdido: number;
    tasa_cierre: number | null;
    ciclo_dias: number | null;
    ticket_promedio: number | null;
  };
  motivos: { motivo: string; n: number; valor: number }[];
  competidores: { competidor: string; n: number }[];
  actividades: { perfil_id: string | null; total: number; por_canal: Partial<Record<Canal, number>>; respuestas: number }[];
  ganadas_por_comercial: { perfil_id: string | null; ganadas: number; perdidas: number; valor: number }[];
}

type Periodo = "mes" | "trimestre" | "anio" | "doce" | "otro";
const PERIODOS: Record<Periodo, string> = {
  mes: "Este mes",
  trimestre: "Últimos 3 meses",
  anio: "Este año",
  doce: "Últimos 12 meses",
  otro: "Otro periodo",
};

function rango(p: Periodo, desde: string, hasta: string): [string, string] {
  const h = hoy();
  const mes = h.slice(0, 8) + "01";
  if (p === "mes") return [mes, h];
  if (p === "trimestre") return [mesMas(mes, -2), h];
  if (p === "anio") return [h.slice(0, 5) + "01-01", h];
  if (p === "doce") return [sumarDias(h, -364), h];
  return [desde || mes, hasta || h];
}

const dias = (n: number | null) => (n === null ? "—" : `${Number(n).toLocaleString("es-CO", { maximumFractionDigits: 1 })} d`);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null);

/** Informes de ventas: conversión, tiempos, resultado, pérdidas y actividad del equipo. */
export default function Informes() {
  const { avisar } = useConfirmar();
  const { perfiles, nombre, puede } = useSession();
  const [periodo, setPeriodo] = useState<Periodo>("trimestre");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [resp, setResp] = useState("");
  const [d0, d1] = rango(periodo, desde, hasta);

  const q = useQuery(() => supabase.rpc("informe_ventas", { p_desde: d0, p_hasta: d1, p_responsable: resp || null }), [d0, d1, resp]);
  const web = useQuery(
    () => {
      let w = supabase.from("solicitudes_por_origen").select("campania,fuente,etapa,responsable_id").gte("creado_en", d0).lt("creado_en", sumarDias(d1, 1));
      if (resp) w = w.eq("responsable_id", resp);
      return w;
    },
    [d0, d1, resp],
  );
  const conf = useQuery(() => supabase.from("configuracion").select("limites_etapa").eq("id", 1).maybeSingle(), []);
  const limites: LimitesEtapa = (conf.data as { limites_etapa?: LimitesEtapa } | null)?.limites_etapa ?? LIMITES_POR_DEFECTO;
  const inf = q.data as Informe | null;

  const maxLlegaron = Math.max(1, ...(inf?.embudo ?? []).map((e) => e.llegaron));
  const comerciales = useMemo(() => {
    if (!inf) return [];
    const ids = new Set<string | null>([...inf.actividades.map((a) => a.perfil_id), ...inf.ganadas_por_comercial.map((g) => g.perfil_id)]);
    return [...ids]
      .map((id) => ({
        id,
        a: inf.actividades.find((x) => x.perfil_id === id),
        g: inf.ganadas_por_comercial.find((x) => x.perfil_id === id),
      }))
      .sort((x, y) => (y.g?.valor ?? 0) - (x.g?.valor ?? 0) || (y.a?.total ?? 0) - (x.a?.total ?? 0));
  }, [inf]);

  const [exportando, setExportando] = useState("");
  /** Todas las actividades del periodo (llamadas, visitas, correos…) con la entidad, el contacto y el resultado. */
  const exportarActividades = async () => {
    setExportando("Preparando…");
    const filas: (string | number)[][] = [["Fecha", "Comercial", "Entidad", "Oportunidad", "Etapa actual", "Canal", "Resultado", "Contacto", "Cargo", "Detalle"]];
    type Ev = {
      creado_en: string;
      autor_id: string | null;
      canal: string | null;
      resultado: string | null;
      detalle: string;
      contactos: { nombre: string; cargo: string } | null;
      oportunidades: { titulo: string; etapa: string; entidades: { nombre: string } | null } | null;
    };
    for (let desde = 0; desde < 20000; desde += 1000) {
      let w = supabase
        .from("eventos")
        .select("creado_en,autor_id,canal,resultado,detalle,contactos(nombre,cargo),oportunidades(titulo,etapa,entidades(nombre))")
        .eq("tipo", "actividad")
        .gte("creado_en", d0)
        .lt("creado_en", sumarDias(d1, 1))
        .order("creado_en")
        .range(desde, desde + 999);
      if (resp) w = w.eq("autor_id", resp);
      const { data, error } = await w;
      if (error) {
        setExportando("");
        return avisar("No se pudo exportar: " + error.message, "Exportar");
      }
      for (const e of (data ?? []) as unknown as Ev[]) {
        filas.push([
          new Date(e.creado_en).toLocaleString("es-CO", { timeZone: "America/Bogota" }),
          nombre(e.autor_id),
          e.oportunidades?.entidades?.nombre ?? "",
          e.oportunidades?.titulo ?? "",
          e.oportunidades ? etapaDe(e.oportunidades.etapa).nombre : "",
          e.canal ? CANALES[e.canal as keyof typeof CANALES] ?? e.canal : "",
          e.resultado ? RESULTADOS[e.resultado as keyof typeof RESULTADOS]?.nombre ?? e.resultado : "",
          e.contactos?.nombre ?? "",
          e.contactos?.cargo ?? "",
          e.detalle,
        ]);
      }
      if (!data || data.length < 1000) break;
    }
    descargarCSV(`actividades-${d0}-a-${d1}.csv`, filas);
    setExportando("");
  };
  const exportar = () => {
    if (!inf) return;
    const f: (string | number | null)[][] = [["Informe de ventas", `${d0} a ${d1}`], [], ["Embudo", "Llegaron", "Avanzaron", "% avance"]];
    inf.embudo.forEach((e) => f.push([etapaDe(e.etapa).nombre, e.llegaron, e.avanzaron, pct(e.avanzaron, e.llegaron)]));
    f.push([], ["Tiempo en etapa", "Salidas", "Días promedio", "Días mediana", "Máximo recomendado"]);
    inf.tiempo_etapa.forEach((t) => f.push([etapaDe(t.etapa).nombre, t.pasos, t.dias_promedio, t.dias_mediana, limites[t.etapa] ?? null]));
    f.push([], ["Comercial", "Ganadas", "Perdidas", "Valor ganado/mes", "Actividades", "Con respuesta"]);
    comerciales.forEach((c) => f.push([nombre(c.id), c.g?.ganadas ?? 0, c.g?.perdidas ?? 0, c.g?.valor ?? 0, c.a?.total ?? 0, c.a?.respuestas ?? 0]));
    f.push([], ["Motivo de pérdida", "Oportunidades", "Valor/mes"]);
    inf.motivos.forEach((m) => f.push([MOTIVOS_PERDIDA[m.motivo] ?? m.motivo, m.n, m.valor]));
    descargarCSV(`informe-ventas-${d0}-a-${d1}.csv`, f);
  };

  const r = inf?.resultado;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Informes de ventas</h1>
          <p className="sub">Cómo se mueve el embudo, cuánto tarda cada etapa y qué hace el equipo, en el periodo elegido.</p>
        </div>
        <div className="actions">
          {puede("exportar") && <button type="button" className="btn" onClick={exportar} disabled={!inf}>Exportar a Excel (CSV)</button>}
          {puede("exportar") && <button type="button" className="btn" onClick={exportarActividades} disabled={!!exportando}>{exportando || "Exportar actividades"}</button>}
        </div>
      </div>

      <div className="toolbar filtros-informe">
        <label>
          Periodo
          <select value={periodo} onChange={(e) => setPeriodo(e.target.value as Periodo)}>
            {(Object.keys(PERIODOS) as Periodo[]).map((p) => (
              <option key={p} value={p}>{PERIODOS[p]}</option>
            ))}
          </select>
        </label>
        {periodo === "otro" && (
          <>
            <label>
              Desde
              <input type="date" value={desde || d0} max={d1} onChange={(e) => setDesde(e.target.value)} />
            </label>
            <label>
              Hasta
              <input type="date" value={hasta || d1} min={d0} onChange={(e) => setHasta(e.target.value)} />
            </label>
          </>
        )}
        <label>
          Comercial
          <select value={resp} onChange={(e) => setResp(e.target.value)}>
            <option value="">Todo el equipo</option>
            {perfiles.filter((p) => p.activo).map((p) => (
              <option key={p.id} value={p.id}>{p.nombre || p.correo}</option>
            ))}
          </select>
        </label>
      </div>

      <ErrorBox error={q.error} reintentar={q.reload} />
      {!inf ? (
        <Cargando texto="Calculando el informe…" />
      ) : (
        <>
          <div className="kpis">
            <div className="kpi" style={{ borderTopColor: "var(--m-rad)" }}>
              <span>Ganadas</span>
              <b>{r?.ganadas ?? 0}</b>
              <small>{copCorto(r?.valor_ganado ?? 0)} al mes nuevos</small>
            </div>
            <div className="kpi">
              <span>Tasa de cierre</span>
              <b>{r?.tasa_cierre ?? "—"}{r?.tasa_cierre !== null && r?.tasa_cierre !== undefined ? " %" : ""}</b>
              <small>{r?.ganadas ?? 0} ganadas de {(r?.ganadas ?? 0) + (r?.perdidas ?? 0)} cerradas</small>
            </div>
            <div className="kpi" style={{ borderTopColor: "var(--m-adm)" }}>
              <span>Ciclo de venta</span>
              <b>{r?.ciclo_dias ?? "—"}{r?.ciclo_dias !== null && r?.ciclo_dias !== undefined ? " días" : ""}</b>
              <small>De crear la oportunidad a ganarla</small>
            </div>
            <div className="kpi" style={{ borderTopColor: "var(--m-fact)" }}>
              <span>Ticket promedio</span>
              <b className="money">{r?.ticket_promedio ? copCorto(r.ticket_promedio) : "—"}</b>
              <small>Valor mensual por cliente ganado</small>
            </div>
            <div className="kpi" style={{ borderTopColor: "var(--m-glo)" }}>
              <span>Perdidas</span>
              <b>{r?.perdidas ?? 0}</b>
              <small>{copCorto(r?.valor_perdido ?? 0)} al mes que no entraron</small>
            </div>
          </div>

          <div className="grid2">
            <div className="stack">
              <Panel titulo="Embudo de conversión" color="teal">
                <p className="note" style={{ marginTop: 0 }}>Oportunidades que llegaron a cada etapa en el periodo y cuántas pasaron a una etapa siguiente.</p>
                <div className="conversion">
                  {inf.embudo.map((e) => {
                    const p = pct(e.avanzaron, e.llegaron);
                    return (
                      <div key={e.etapa} className="conv-fila">
                        <span className="conv-etapa">{etapaDe(e.etapa).nombre}</span>
                        <span className="conv-barra" aria-hidden="true">
                          <i className="llegaron" style={{ width: `${(e.llegaron / maxLlegaron) * 100}%`, background: etapaDe(e.etapa).color }} />
                          <i className="avanzaron" style={{ width: `${(e.avanzaron / maxLlegaron) * 100}%` }} />
                        </span>
                        <span className="conv-num">
                          <b>{e.llegaron}</b> → {e.avanzaron}
                          <small>{p === null ? "" : ` · ${p} % avanza`}</small>
                        </span>
                      </div>
                    );
                  })}
                </div>
                <p className="leyenda"><i className="sw" style={{ background: "var(--muted)" }} /> Llegaron <i className="sw" style={{ background: "var(--navy)" }} /> Avanzaron</p>
              </Panel>

              <Panel titulo="Por comercial" color="rad">
                {comerciales.length ? (
                  <div className="tabla-scroll">
                    <table className="tabla-pronostico">
                      <thead>
                        <tr>
                          <th>Comercial</th>
                          <th>Ganadas</th>
                          <th>Perdidas</th>
                          <th>Valor ganado</th>
                          <th>Actividades</th>
                          <th title="Actividades en las que el cliente respondió">Con respuesta</th>
                        </tr>
                      </thead>
                      <tbody>
                        {comerciales.map((c) => (
                          <tr key={c.id ?? "sin"}>
                            <td><b>{c.id ? nombre(c.id) : "Sin responsable"}</b></td>
                            <td>{c.g?.ganadas ?? 0}</td>
                            <td>{c.g?.perdidas ?? 0}</td>
                            <td className="money">{cop(c.g?.valor ?? 0)}</td>
                            <td>
                              {c.a?.total ?? 0}
                              {c.a && (
                                <div className="note">
                                  {Object.entries(c.a.por_canal)
                                    .sort((x, y) => (y[1] ?? 0) - (x[1] ?? 0))
                                    .map(([k, v]) => `${v} ${CANALES[k as Canal]?.toLowerCase() ?? k}`)
                                    .join(" · ")}
                                </div>
                              )}
                            </td>
                            <td>{c.a ? `${pct(c.a.respuestas, c.a.total)} %` : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="empty">No hay actividades ni cierres en este periodo.</p>
                )}
              </Panel>
            </div>

            <div className="stack">
              <Panel titulo="Tiempo en cada etapa" color="adm">
                <table className="tabla-pronostico compacta">
                  <thead>
                    <tr>
                      <th>Etapa</th>
                      <th>Promedio</th>
                      <th>Mediana</th>
                      <th>Máximo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inf.tiempo_etapa.filter((t) => ETAPAS_ABIERTAS.some((e) => e.id === t.etapa)).map((t) => {
                      const lim = limites[t.etapa] ?? LIMITES_POR_DEFECTO[t.etapa] ?? 15;
                      const lento = t.dias_promedio !== null && t.dias_promedio > lim;
                      return (
                        <tr key={t.etapa}>
                          <td>
                            {etapaDe(t.etapa).nombre}
                            <div className="note">{t.pasos} salidas</div>
                          </td>
                          <td className={lento ? "atrasada" : ""}>{dias(t.dias_promedio)}</td>
                          <td>{dias(t.dias_mediana)}</td>
                          <td>{lim} d</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="note">Días desde que una oportunidad llega a la etapa hasta que sale de ella. En rojo, las que pasan el máximo de Configuración.</p>
              </Panel>

              <Panel titulo="Por qué perdemos" color="fact">
                {inf.motivos.length ? (
                  <>
                    <table className="tabla-pronostico compacta">
                      <thead>
                        <tr>
                          <th>Motivo</th>
                          <th>Perdidas</th>
                          <th>Valor al mes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {inf.motivos.map((m) => (
                          <tr key={m.motivo}>
                            <td>{MOTIVOS_PERDIDA[m.motivo] ?? (m.motivo || "Sin motivo")}</td>
                            <td>{m.n}</td>
                            <td className="money">{copCorto(m.valor)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {inf.competidores.length > 0 && (
                      <p className="note">Competidores: {inf.competidores.map((c) => `${c.competidor} (${c.n})`).join(", ")}.</p>
                    )}
                  </>
                ) : (
                  <p className="empty">No se perdió ninguna oportunidad en este periodo.</p>
                )}
              </Panel>

              <SolicitudesWeb filas={(web.data as FilaWeb[] | null) ?? []} />
            </div>
          </div>
        </>
      )}
    </>
  );
}

type FilaWeb = { campania: string; fuente: string; etapa: string | null; responsable_id: string | null };

/** Solicitudes del formulario de la web por campaña y fuente, con cuántas siguen vivas y cuántas se ganaron. */
function SolicitudesWeb({ filas }: { filas: FilaWeb[] }) {
  const grupos = useMemo(() => {
    const m = new Map<string, { campania: string; fuente: string; n: number; vivas: number; ganadas: number }>();
    for (const f of filas) {
      const k = f.campania + "|" + f.fuente;
      const g = m.get(k) ?? { campania: f.campania, fuente: f.fuente, n: 0, vivas: 0, ganadas: 0 };
      g.n++;
      if (f.etapa === "ganada") g.ganadas++;
      else if (f.etapa && f.etapa !== "perdida") g.vivas++;
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [filas]);
  return (
    <Panel titulo={`Solicitudes de la web (${filas.length})`} color="teal">
      {grupos.length ? (
        <table className="tabla-pronostico compacta">
          <thead>
            <tr>
              <th>Campaña</th>
              <th>Fuente</th>
              <th>Solicitudes</th>
              <th>En el embudo</th>
              <th>Ganadas</th>
            </tr>
          </thead>
          <tbody>
            {grupos.map((g) => (
              <tr key={g.campania + g.fuente}>
                <td>{g.campania}</td>
                <td>{g.fuente}</td>
                <td>{g.n}</td>
                <td>{g.vivas}</td>
                <td>{g.ganadas}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="empty">No llegaron solicitudes por el formulario de la web en este periodo.</p>
      )}
      <p className="note">Para medir una campaña, compártala con un enlace como /contacto?utm_source=linkedin&amp;utm_campaign=nombre.</p>
    </Panel>
  );
}
