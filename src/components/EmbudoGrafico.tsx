import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as EventoMouse } from "react";
import { Link } from "react-router-dom";
import { ETAPAS_ABIERTAS, copCorto, cop, etapa as etapaDe, fecha } from "../lib/format";
import type { Etapa, Oportunidad } from "../lib/types";
import type { NivelCierre } from "../lib/calificacion";
import { Ayuda } from "./Ayuda";

/** Lo que el gráfico necesita de la calificación de cada oportunidad (vista calificacion_oportunidades). */
export interface CalifResumen {
  puntaje: number;
  nivel: NivelCierre;
  respondidos: number;
  faltan: string[];
}

/** Grupos de color dentro de cada franja: los tres niveles de la calificación y «sin calificar». */
export type Grupo = NivelCierre | "sin";
export const GRUPOS: Record<Grupo, { nombre: string; color: string; ayuda: string }> = {
  cerca: { nombre: "Cerca", color: "var(--cal-cerca)", ayuda: "Puntaje alto: buenas posibilidades de cerrarse" },
  duda: { nombre: "En duda", color: "var(--cal-duda)", ayuda: "Puntaje medio: faltan datos importantes" },
  lejos: { nombre: "Lejos", color: "var(--cal-lejos)", ayuda: "Puntaje bajo: lejos de cerrarse" },
  sin: { nombre: "Sin calificar", color: "var(--cal-sin)", ayuda: "El vendedor no ha marcado ningún criterio" },
};
const ORDEN_GRUPOS: Grupo[] = ["cerca", "duda", "lejos", "sin"];

export const grupoDe = (c: CalifResumen | undefined): Grupo => (!c || c.respondidos === 0 ? "sin" : c.nivel);

type Medida = "valor" | "cantidad";
type Seleccion = { etapa: Etapa | null; grupo: Grupo | null };

interface Resumen {
  n: number;
  valor: number;
  pond: number;
  grupos: Record<Grupo, { n: number; valor: number }>;
}
const vacio = (): Resumen => ({ n: 0, valor: 0, pond: 0, grupos: { cerca: { n: 0, valor: 0 }, duda: { n: 0, valor: 0 }, lejos: { n: 0, valor: 0 }, sin: { n: 0, valor: 0 } } });

const plural = (n: number) => `${n} ${n === 1 ? "oportunidad" : "oportunidades"}`;

/**
 * Embudo dibujado: una franja por etapa abierta (de Prospecto a Negociación), cada una partida en colores según
 * qué tan cerca están sus oportunidades de cerrarse (Calificación). Abajo, la boquilla con lo ganado.
 * Pasar el mouse muestra el detalle; un clic en una franja o en un color muestra sus oportunidades.
 * Todo se calcula aquí con los datos que ya trae la página (sin consultas propias), para que sea fácil de portar.
 */
export function EmbudoGrafico({
  ops,
  calif,
  califError,
  nombre,
}: {
  ops: Oportunidad[];
  calif: Map<string, CalifResumen>;
  califError: boolean;
  nombre: (id: string | null) => string;
}) {
  const [medida, setMedida] = useState<Medida>("valor");
  const [sel, setSel] = useState<Seleccion>({ etapa: null, grupo: null });
  const [encima, setEncima] = useState<{ etapa: Etapa; grupo: Grupo | null; x: number; y: number } | null>(null);
  const caja = useRef<HTMLDivElement>(null);
  const [ancho, setAncho] = useState(1000);
  useEffect(() => {
    const el = caja.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setAncho(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const compacto = ancho < 640;

  const porEtapa = useMemo(() => {
    const m = new Map<Etapa, Resumen>();
    for (const o of ops) {
      const r = m.get(o.etapa) ?? vacio();
      const v = Number(o.valor_mensual) || 0;
      r.n++;
      r.valor += v;
      r.pond += (v * (o.probabilidad || 0)) / 100;
      if (o.etapa !== "ganada" && o.etapa !== "perdida") {
        const g = grupoDe(calif.get(o.id));
        r.grupos[g].n++;
        r.grupos[g].valor += v;
      }
      m.set(o.etapa, r);
    }
    return m;
  }, [ops, calif]);
  const res = (e: Etapa) => porEtapa.get(e) ?? vacio();

  const totales = useMemo(() => {
    const t = vacio();
    for (const e of ETAPAS_ABIERTAS) {
      const r = res(e.id);
      t.n += r.n;
      t.valor += r.valor;
      t.pond += r.pond;
      for (const g of ORDEN_GRUPOS) {
        t.grupos[g].n += r.grupos[g].n;
        t.grupos[g].valor += r.grupos[g].valor;
      }
    }
    return t;
  }, [porEtapa]); // eslint-disable-line react-hooks/exhaustive-deps

  // Geometría (unidades del viewBox; el SVG se escala al ancho disponible).
  const W = compacto ? 600 : 1000;
  const cx = W / 2;
  const arriba = compacto ? 580 : 560;
  const abajo = compacto ? 280 : 220;
  const alto = compacto ? 84 : 74;
  const sep = 8;
  const y0 = 10;
  const etapas = ETAPAS_ABIERTAS;
  const paso = (arriba - abajo) / etapas.length;
  const fuente = compacto ? 21 : 15;
  const ganadas = res("ganada");
  const perdidas = res("perdida");
  const yBoca = y0 + etapas.length * (alto + sep);
  const altoBoca = compacto ? 76 : 64;
  const H = yBoca + altoBoca + 12;

  const medir = (x: { n: number; valor: number }, total: { n: number; valor: number }) =>
    medida === "cantidad" || !total.valor ? x.n : x.valor;
  const textoValor = (x: { n: number; valor: number }) => `${plural(x.n)} · ${copCorto(x.valor)}/mes`;

  const mover = (e: EventoMouse, etapa: Etapa, grupo: Grupo | null) => {
    const r = caja.current?.getBoundingClientRect();
    if (!r) return;
    setEncima({ etapa, grupo, x: e.clientX - r.left, y: e.clientY - r.top });
  };
  const elegir = (etapa: Etapa | null, grupo: Grupo | null) =>
    setSel((s) => (s.etapa === etapa && s.grupo === grupo ? { etapa: null, grupo: null } : { etapa, grupo }));
  const teclado = (etapa: Etapa) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      elegir(etapa, null);
    }
  };
  const hayFoco = sel.etapa !== null || sel.grupo !== null;
  const atenuada = (etapa: Etapa) => hayFoco && sel.etapa !== null && sel.etapa !== etapa;

  const lista = useMemo(() => {
    if (!hayFoco) return [];
    return ops
      .filter((o) => {
        if (sel.etapa ? o.etapa !== sel.etapa : o.etapa === "ganada" || o.etapa === "perdida") return false;
        if (sel.grupo && grupoDe(calif.get(o.id)) !== sel.grupo) return false;
        return true;
      })
      .sort((a, b) => Number(b.valor_mensual) - Number(a.valor_mensual));
  }, [ops, calif, sel, hayFoco]);

  return (
    <div className="embudo-grafico">
      <div className="eg-cabeza">
        <div className="eg-leyenda" role="group" aria-label="Filtrar por calificación">
          {ORDEN_GRUPOS.map((g) => (
            <button
              key={g}
              type="button"
              className={"eg-chip" + (sel.grupo === g && !sel.etapa ? " activo" : "")}
              aria-pressed={sel.grupo === g && !sel.etapa}
              title={GRUPOS[g].ayuda}
              onClick={() => elegir(null, g)}
            >
              <i style={{ background: GRUPOS[g].color }} />
              <span>{GRUPOS[g].nombre}</span>
              <b>{totales.grupos[g].n}</b>
              <small className="money">{copCorto(totales.grupos[g].valor)}</small>
            </button>
          ))}
          <Ayuda
            texto={{
              titulo: "Cómo leer el embudo",
              que: "Cada franja es una etapa del embudo. Su ancho es fijo (como un embudo de verdad); lo que cambia son los colores de adentro: cuánto del valor de esa etapa está cerca, en duda o lejos de cerrarse según la Calificación.",
              casos: [
                ["Pase el mouse", "Verá cuántas oportunidades y cuánto valor hay en esa etapa y color."],
                ["Haga clic", "En una franja o en un color, y abajo aparecen esas oportunidades. Otro clic lo quita."],
                ["Los filtros de arriba", "Vendedor, mes de cierre, tipo de venta y los demás también cambian el gráfico."],
              ],
              consejo: "Mucho gris o rojo en Propuesta y Negociación es la señal para revisar esos negocios con el vendedor.",
            }}
          />
        </div>
        <div className="segmento" role="group" aria-label="Medir los colores por">
          <button type="button" className={medida === "valor" ? "activo" : ""} aria-pressed={medida === "valor"} onClick={() => setMedida("valor")}>
            Por valor
          </button>
          <button type="button" className={medida === "cantidad" ? "activo" : ""} aria-pressed={medida === "cantidad"} onClick={() => setMedida("cantidad")}>
            Por cantidad
          </button>
        </div>
      </div>
      {califError && (
        <p className="note">La calificación aún no está disponible en la base de datos: todas las oportunidades se muestran como «Sin calificar».</p>
      )}

      <div className="eg-lienzo" ref={caja} onMouseLeave={() => setEncima(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Embudo: ${plural(totales.n)} abiertas por ${copCorto(totales.valor)} al mes`}>
          <defs>
            {etapas.map((e, i) => {
              const y = y0 + i * (alto + sep);
              const a = arriba - i * paso;
              const b = arriba - (i + 1) * paso + paso * 0.15;
              return (
                <clipPath key={e.id} id={`eg-clip-${e.id}`}>
                  <polygon points={`${cx - a / 2},${y} ${cx + a / 2},${y} ${cx + b / 2},${y + alto} ${cx - b / 2},${y + alto}`} />
                </clipPath>
              );
            })}
          </defs>
          {etapas.map((e, i) => {
            const r = res(e.id);
            const y = y0 + i * (alto + sep);
            const a = arriba - i * paso;
            const b = arriba - (i + 1) * paso + paso * 0.15;
            const total = medir(r, r);
            let x = cx - a / 2;
            const puntos = `${cx - a / 2},${y} ${cx + a / 2},${y} ${cx + b / 2},${y + alto} ${cx - b / 2},${y + alto}`;
            const elegida = sel.etapa === e.id;
            const yLinea = y + alto / 2;
            return (
              <g
                key={e.id}
                className={"eg-franja" + (elegida ? " elegida" : "") + (atenuada(e.id) ? " atenuada" : "")}
                role="button"
                tabIndex={0}
                aria-pressed={elegida}
                aria-label={`${e.nombre}: ${textoValor(r)}. ${ORDEN_GRUPOS.filter((g) => r.grupos[g].n)
                  .map((g) => `${GRUPOS[g].nombre} ${r.grupos[g].n}`)
                  .join(", ")}`}
                onClick={() => elegir(e.id, null)}
                onKeyDown={teclado(e.id)}
              >
                <g clipPath={`url(#eg-clip-${e.id})`}>
                  {total > 0 ? (
                    ORDEN_GRUPOS.map((g) => {
                      const w = (a * medir(r.grupos[g], r)) / total;
                      if (w <= 0) return null;
                      const rx = x;
                      x += w;
                      return (
                        <rect
                          key={g}
                          className={"eg-seg" + (sel.grupo && sel.grupo !== g && (elegida || !sel.etapa) ? " apagado" : "")}
                          x={rx}
                          y={y}
                          width={w}
                          height={alto}
                          style={{ fill: GRUPOS[g].color }}
                          onMouseMove={(ev) => mover(ev, e.id, g)}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            elegir(e.id, g);
                          }}
                        />
                      );
                    })
                  ) : (
                    <rect x={cx - a / 2} y={y} width={a} height={alto} className="eg-vacia" onMouseMove={(ev) => mover(ev, e.id, null)} />
                  )}
                </g>
                <polygon points={puntos} className="eg-borde" style={{ ["--c" as string]: e.color }} />
                <Etiqueta
                  x={cx}
                  y={y + alto / 2}
                  fuente={fuente}
                  titulo={e.nombre}
                  dato={r.n ? `${r.n} · ${copCorto(r.valor)}/mes` : "Sin oportunidades"}
                />
                {!compacto && (
                  <>
                    <line x1={0} x2={cx - a / 2 - 10} y1={yLinea + alto / 2 - 2} y2={yLinea + alto / 2 - 2} className="eg-guia" />
                    <line x1={cx + a / 2 + 10} x2={W} y1={yLinea + alto / 2 - 2} y2={yLinea + alto / 2 - 2} className="eg-guia" />
                    <circle cx={8} cy={yLinea - 9} r={6} style={{ fill: e.color }} />
                    <text x={20} y={yLinea - 4} className="eg-lado-t">{e.nombre}</text>
                    <text x={20} y={yLinea + 15} className="eg-lado">
                      {plural(r.n)} · pond. {copCorto(r.pond)}
                    </text>
                    {ORDEN_GRUPOS.filter((g) => r.grupos[g].n).map((g, k, filas) => (
                      <text key={g} x={W - 4} y={yLinea + 4 - ((filas.length - 1) * 15) / 2 + k * 15} textAnchor="end" className="eg-lado">
                        <tspan style={{ fill: GRUPOS[g].color }}>●</tspan> {GRUPOS[g].nombre}: {r.grupos[g].n} · {copCorto(r.grupos[g].valor)}
                      </text>
                    ))}
                  </>
                )}
              </g>
            );
          })}
          {/* Boquilla: lo ganado (con los mismos filtros). */}
          <g
            className={"eg-franja eg-boca" + (sel.etapa === "ganada" ? " elegida" : "") + (atenuada("ganada") ? " atenuada" : "")}
            role="button"
            tabIndex={0}
            aria-pressed={sel.etapa === "ganada"}
            aria-label={`Ganadas: ${textoValor(ganadas)}`}
            onClick={() => elegir("ganada", null)}
            onKeyDown={teclado("ganada")}
            onMouseMove={(ev) => mover(ev, "ganada", null)}
          >
            <polygon
              points={`${cx - abajo / 2 + 18},${yBoca} ${cx + abajo / 2 - 18},${yBoca} ${cx + abajo / 2 - 40},${yBoca + altoBoca} ${cx - abajo / 2 + 40},${yBoca + altoBoca}`}
              className="eg-ganada"
            />
            <text x={cx} y={yBoca + altoBoca / 2 - 3} textAnchor="middle" className="eg-boca-t" style={{ fontSize: fuente + 1 }}>
              $ Ganadas
            </text>
            <text x={cx} y={yBoca + altoBoca / 2 + fuente} textAnchor="middle" className="eg-boca-d" style={{ fontSize: fuente - 2 }}>
              {ganadas.n} · {copCorto(ganadas.valor)}/mes
            </text>
          </g>
          {!compacto && perdidas.n > 0 && (
            <text
              x={W - 4}
              y={yBoca + altoBoca / 2 + 5}
              textAnchor="end"
              className={"eg-lado eg-perdidas" + (sel.etapa === "perdida" ? " elegida" : "")}
              role="button"
              tabIndex={0}
              onClick={() => elegir("perdida", null)}
              onKeyDown={teclado("perdida")}
            >
              Perdidas: {perdidas.n} · {copCorto(perdidas.valor)}/mes ›
            </text>
          )}
        </svg>
        {encima && <Globo etapa={encima.etapa} grupo={encima.grupo} r={res(encima.etapa)} x={encima.x} y={encima.y} ancho={ancho} />}
      </div>

      <p className="note eg-total">
        Abiertas: <b>{plural(totales.n)}</b> por <b className="money">{cop(totales.valor)}</b> al mes · ponderado <b className="money">{cop(totales.pond)}</b>
        {totales.valor > 0 && (
          <>
            {" "}· cerca de cerrarse <b style={{ color: "var(--cal-cerca)" }}>{Math.round((100 * totales.grupos.cerca.valor) / totales.valor)} %</b> del valor
          </>
        )}
      </p>

      {hayFoco ? (
        <section className="panel eg-detalle" aria-live="polite">
          <div className="head">
            <span>
              {sel.etapa ? etapaDe(sel.etapa).nombre : "Todas las etapas abiertas"}
              {sel.grupo && ` · ${GRUPOS[sel.grupo].nombre}`} · {plural(lista.length)} · {copCorto(lista.reduce((s, o) => s + Number(o.valor_mensual), 0))}/mes
            </span>
            <button type="button" onClick={() => setSel({ etapa: null, grupo: null })}>
              Quitar selección
            </button>
          </div>
          {sel.etapa && sel.etapa !== "ganada" && sel.etapa !== "perdida" && (
            <div className="eg-leyenda eg-sub" role="group" aria-label="Filtrar la etapa por calificación">
              <button type="button" className={"eg-chip" + (!sel.grupo ? " activo" : "")} aria-pressed={!sel.grupo} onClick={() => setSel({ etapa: sel.etapa, grupo: null })}>
                <span>Todas</span>
                <b>{res(sel.etapa).n}</b>
              </button>
              {ORDEN_GRUPOS.filter((g) => res(sel.etapa!).grupos[g].n).map((g) => (
                <button key={g} type="button" className={"eg-chip" + (sel.grupo === g ? " activo" : "")} aria-pressed={sel.grupo === g} onClick={() => setSel({ etapa: sel.etapa, grupo: g })}>
                  <i style={{ background: GRUPOS[g].color }} />
                  <span>{GRUPOS[g].nombre}</span>
                  <b>{res(sel.etapa!).grupos[g].n}</b>
                </button>
              ))}
            </div>
          )}
          {lista.length ? (
            <div className="tablebox">
              <table>
                <thead>
                  <tr>
                    <th>Entidad</th>
                    <th>Oportunidad</th>
                    {!sel.etapa && <th>Etapa</th>}
                    <th className="r">Valor/mes</th>
                    <th>Calificación</th>
                    <th>Qué falta</th>
                    <th>Vendedor</th>
                    <th>Cierre</th>
                  </tr>
                </thead>
                <tbody>
                  {lista.slice(0, 100).map((o) => {
                    const c = calif.get(o.id);
                    const g = grupoDe(c);
                    const cerrada = o.etapa === "ganada" || o.etapa === "perdida";
                    return (
                      <tr key={o.id}>
                        <td>
                          <b>{o.entidades?.nombre}</b>
                          {o.tipo && o.tipo !== "nueva" && <span className={"chip-tipo " + o.tipo}>{o.tipo === "renovacion" ? "Renovación" : "Ampliación"}</span>}
                        </td>
                        <td>
                          <Link to={`/oportunidades/${o.id}`}>{o.titulo}</Link>
                        </td>
                        {!sel.etapa && <td>{etapaDe(o.etapa).nombre}</td>}
                        <td className="r money">{copCorto(Number(o.valor_mensual))}</td>
                        <td>
                          {cerrada ? (
                            "—"
                          ) : (
                            <span className="punto-salud" title={GRUPOS[g].ayuda}>
                              <i style={{ background: GRUPOS[g].color }} />
                              {g === "sin" ? "Sin calificar" : `${c?.puntaje ?? 0} · ${GRUPOS[g].nombre}`}
                            </span>
                          )}
                        </td>
                        <td className="note">{cerrada || !c?.faltan.length ? "—" : c.faltan.slice(0, 3).join(", ") + (c.faltan.length > 3 ? "…" : "")}</td>
                        <td>{nombre(o.responsable_id)}</td>
                        <td>{o.cierre_estimado ? fecha(o.cierre_estimado) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="note" style={{ padding: 14, margin: 0 }}>No hay oportunidades aquí con estos filtros.</p>
          )}
          {lista.length > 100 && <p className="note" style={{ padding: "0 14px 10px", margin: 0 }}>Se muestran las 100 de mayor valor. Use los filtros para ver menos.</p>}
        </section>
      ) : (
        <p className="note eg-pista">Haga clic en una franja o en un color para ver esas oportunidades.</p>
      )}
    </div>
  );
}

/** Nombre y dato de la franja sobre un fondo blanco, para que se lean sobre cualquier color. */
function Etiqueta({ x, y, fuente, titulo, dato }: { x: number; y: number; fuente: number; titulo: string; dato: string }) {
  // Ancho aproximado del texto (el SVG no sabe medirlo antes de pintarlo).
  const ancho = Math.max(titulo.length * (fuente + 1) * 0.62, dato.length * (fuente - 2) * 0.6) + 26;
  const alto = fuente * 2 + 14;
  return (
    <g className="eg-etiqueta">
      <rect x={x - ancho / 2} y={y - alto / 2} width={ancho} height={alto} rx={alto / 2.4} />
      <text x={x} y={y - 2} textAnchor="middle" className="eg-nombre" style={{ fontSize: fuente + 1 }}>
        {titulo}
      </text>
      <text x={x} y={y + fuente - 1} textAnchor="middle" className="eg-dato" style={{ fontSize: fuente - 2 }}>
        {dato}
      </text>
    </g>
  );
}

/** Recuadro que sigue al mouse con el detalle de la franja o del color. */
function Globo({ etapa, grupo, r, x, y, ancho }: { etapa: Etapa; grupo: Grupo | null; r: Resumen; x: number; y: number; ancho: number }) {
  const e = etapaDe(etapa);
  const izquierda = x > ancho - 260;
  const cerrada = etapa === "ganada" || etapa === "perdida";
  return (
    <div className="eg-globo" style={{ top: y + 14, left: izquierda ? undefined : x + 14, right: izquierda ? ancho - x + 14 : undefined }} aria-hidden="true">
      <b>{e.nombre}</b>
      {grupo ? (
        <>
          <div>
            <i style={{ background: GRUPOS[grupo].color }} /> {GRUPOS[grupo].nombre}: {plural(r.grupos[grupo].n)}
          </div>
          <div className="money">{cop(r.grupos[grupo].valor)}/mes</div>
          <small>{GRUPOS[grupo].ayuda}. Clic para verlas.</small>
        </>
      ) : (
        <>
          <div>{plural(r.n)}</div>
          <div className="money">{cop(r.valor)}/mes</div>
          {!cerrada && <small>Ponderado: {cop(r.pond)}/mes</small>}
        </>
      )}
    </div>
  );
}
