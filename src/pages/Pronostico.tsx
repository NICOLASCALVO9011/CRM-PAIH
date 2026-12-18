import { useMemo, useState } from "react";
import { usePaginacion } from "../components/Paginacion";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import {
  CATEGORIAS_PRONOSTICO,
  MOTIVOS_PERDIDA,
  categoriaEfectiva,
  cop,
  copCorto,
  etapa as etapaDe,
  fecha,
  hoy,
  mesMas,
  nombreMes,
} from "../lib/format";
import type {
  CategoriaPronostico,
  FilaPronostico,
  Oportunidad,
} from "../lib/types";
import { Cargando, ErrorBox, Panel } from "../components/ui";
import { NumeroInput } from "../components/NumeroInput";

type Suma = Required<Omit<FilaPronostico, "responsable_id" | "mes">>;
const CERO: Suma = {
  meta_valor: 0,
  meta_ganadas: 0,
  ganado: 0,
  ganadas: 0,
  comprometido: 0,
  mejor_caso: 0,
  embudo: 0,
  ponderado: 0,
  abiertas: 0,
  atrasadas: 0,
  meta_renovacion: 0,
  meta_ampliacion: 0,
  renovado: 0,
  ampliado: 0,
  renovacion_abierta: 0,
  ampliacion_abierta: 0,
  base_atrasadas: 0,
};
const sumar = (filas: Suma[]): Suma =>
  filas.reduce<Suma>(
    (a, f) => {
      const r = { ...a };
      (Object.keys(CERO) as (keyof Suma)[]).forEach(
        (k) => (r[k] = Number(a[k]) + Number(f[k] ?? 0)),
      );
      return r;
    },
    { ...CERO },
  );
const pct = (a: number, b: number) =>
  b > 0 ? Math.round((a / b) * 100) : null;

interface Perdida {
  motivo: string;
  competidor: string | null;
  oportunidades: number;
  valor_mensual: number;
  con_reactivacion: number;
}

/** Pronóstico del mes por comercial, metas del gerente comercial y en qué se está perdiendo. */
export default function Pronostico() {
  const { perfiles, puedeAprobar, nombre } = useSession();
  const mesHoy = hoy().slice(0, 8) + "01";
  const [mes, setMes] = useState(mesHoy);
  const [editando, setEditando] = useState<Record<
    string,
    { valor: number; ganadas: number }
  > | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState("");

  const pron = useQuery(
    () =>
      supabase
        .from("pronostico_mensual")
        .select("*")
        .or(`and(mes.gte.${mes},mes.lte.${mesMas(mes, 3)}),mes.is.null`),
    [mes],
  );
  // Para el mes actual también entran las atrasadas (cierre estimado antes de hoy, sin cerrar).
  const ops = useQuery(() => {
    let q = supabase
      .from("oportunidades")
      .select(
        "id,titulo,etapa,valor_mensual,probabilidad,cierre_estimado,categoria_pronostico,responsable_id,tipo,entidades(id,nombre,ciudad)",
      )
      .not("etapa", "in", "(ganada,perdida)")
      .lt("cierre_estimado", mesMas(mes, 1))
      .order("valor_mensual", { ascending: false });
    if (mes !== mesHoy) q = q.gte("cierre_estimado", mes);
    return q;
  }, [mes]);
  const perdidas = useQuery(
    () =>
      supabase
        .from("perdidas_resumen")
        .select("*")
        .order("oportunidades", { ascending: false })
        .limit(12),
    [],
  );

  const filas = useMemo(
    () =>
      ((pron.data as FilaPronostico[] | null) ?? []).map((f) => ({
        ...f,
        meta_renovacion: Number(f.meta_renovacion ?? 0),
        meta_ampliacion: Number(f.meta_ampliacion ?? 0),
        renovado: Number(f.renovado ?? 0),
        ampliado: Number(f.ampliado ?? 0),
        renovacion_abierta: Number(f.renovacion_abierta ?? 0),
        ampliacion_abierta: Number(f.ampliacion_abierta ?? 0),
        base_atrasadas: Number(f.base_atrasadas ?? 0),
        mes: f.mes?.slice(0, 10) ?? null,
      })),
    [pron.data],
  );
  const delMes = filas.filter((f) => f.mes === mes);
  const sinFecha = sumar(filas.filter((f) => f.mes === null));
  const equipo = sumar(delMes);

  // Una fila por comercial activo (aunque no tenga datos) más quien tenga datos y ya no esté activo.
  const personas = useMemo(() => {
    const ids = new Set<string | null>(
      perfiles.filter((p) => p.activo && p.rol !== "admin").map((p) => p.id),
    );
    delMes.forEach((f) => ids.add(f.responsable_id));
    return [...ids].sort((a, b) => nombre(a).localeCompare(nombre(b)));
  }, [perfiles, delMes, nombre]);
  // Dos personas con el mismo nombre (por ejemplo un usuario repetido): se muestra el correo para distinguirlas.
  const repetido = (id: string) =>
    personas.filter((x) => x && nombre(x) === nombre(id)).length > 1;
  const fila = (id: string | null): Suma =>
    delMes.find((f) => f.responsable_id === id) ?? CERO;

  const proyeccion = equipo.ganado + equipo.comprometido;
  const conBase =
    equipo.meta_renovacion + equipo.meta_ampliacion + equipo.renovado + equipo.ampliado +
      equipo.renovacion_abierta + equipo.ampliacion_abierta > 0;
  const lista = (ops.data as Oportunidad[] | null) ?? [];
  const pagLista = usePaginacion(lista);

  const cambiarCategoria = async (
    o: Oportunidad,
    c: CategoriaPronostico | "",
  ) => {
    const { error } = await supabase
      .from("oportunidades")
      .update({ categoria_pronostico: c || null })
      .eq("id", o.id);
    if (error)
      return setAviso("No se cambió el pronóstico: " + errorText(error));
    ops.setData(
      lista.map((x) =>
        x.id === o.id ? { ...x, categoria_pronostico: c || null } : x,
      ) as unknown as typeof ops.data,
    );
    pron.reload();
  };

  const editarMetas = () => {
    const e: Record<string, { valor: number; ganadas: number }> = {};
    personas.forEach((id) => {
      if (!id) return;
      const f = fila(id);
      e[id] = { valor: Number(f.meta_valor), ganadas: Number(f.meta_ganadas) };
    });
    setEditando(e);
  };

  const guardarMetas = async () => {
    if (!editando) return;
    setGuardando(true);
    const filasMeta = Object.entries(editando).map(([perfil_id, v]) => ({
      perfil_id,
      mes,
      valor_mensual: Math.max(0, Math.round(v.valor)),
      ganadas: Math.max(0, Math.round(v.ganadas)),
    }));
    const { error } = await supabase
      .from("metas")
      .upsert(filasMeta, { onConflict: "perfil_id,mes" });
    setGuardando(false);
    if (error)
      return setAviso("No se guardaron las metas: " + errorText(error));
    setEditando(null);
    setAviso(`Metas de ${nombreMes(mes)} guardadas.`);
    pron.reload();
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Pronóstico y metas</h1>
          <p className="sub">
            Ventas nuevas y base instalada (renovaciones y ampliaciones) de{" "}
            {nombreMes(mes)} frente a la meta de cada comercial.
            {puedeAprobar &&
              " Las metas se fijan aquí a mano o salen del plan anual oficial."}
          </p>
        </div>
        <div className="actions mes-selector">
          <button
            type="button"
            className="btn"
            onClick={() => setMes(mesMas(mes, -1))}
            aria-label="Mes anterior"
          >
            ‹
          </button>
          <b>{nombreMes(mes)}</b>
          <button
            type="button"
            className="btn"
            onClick={() => setMes(mesMas(mes, 1))}
            aria-label="Mes siguiente"
          >
            ›
          </button>
          {puedeAprobar && (
            <Link className="btn" to="/plan">
              Plan anual
            </Link>
          )}
          {mes !== mesHoy && (
            <button
              type="button"
              className="btn"
              onClick={() => setMes(mesHoy)}
            >
              Este mes
            </button>
          )}
        </div>
      </div>

      <ErrorBox error={pron.error} reintentar={pron.reload} />
      {aviso && (
        <div className="okbox" role="status">
          {aviso}
        </div>
      )}

      <div className="kpis">
        <div className="kpi">
          <span>Meta del equipo</span>
          <b className="money">{copCorto(equipo.meta_valor)}</b>
          <small>
            {equipo.meta_ganadas
              ? `${equipo.meta_ganadas} entidades nuevas`
              : puedeAprobar
                ? "Fíjela abajo, por comercial"
                : "Sin meta fijada"}
          </small>
        </div>
        <div className="kpi" style={{ borderTopColor: "var(--m-rad)" }}>
          <span>Ganado</span>
          <b className="money">{copCorto(equipo.ganado)}</b>
          <small>
            {equipo.ganadas === 1 ? "1 ganada" : `${equipo.ganadas} ganadas`}
            {pct(equipo.ganado, equipo.meta_valor) !== null
              ? ` · ${pct(equipo.ganado, equipo.meta_valor)} % de la meta`
              : ""}
          </small>
        </div>
        <div className="kpi" style={{ borderTopColor: "var(--m-adm)" }}>
          <span>Proyección (ganado + comprometido)</span>
          <b className="money">{copCorto(proyeccion)}</b>
          <small>
            Con el mejor caso: {copCorto(proyeccion + equipo.mejor_caso)}
          </small>
        </div>
        <div
          className="kpi"
          style={{
            borderTopColor:
              equipo.meta_valor > proyeccion ? "var(--m-glo)" : "var(--teal)",
          }}
        >
          <span>
            {equipo.meta_valor > proyeccion
              ? "Falta para la meta"
              : "Meta cubierta"}
          </span>
          <b className="money">
            {copCorto(Math.max(0, equipo.meta_valor - proyeccion))}
          </b>
          <small>
            Embudo del mes: {copCorto(equipo.embudo)} · ponderado{" "}
            {copCorto(equipo.ponderado)}
          </small>
        </div>
      </div>

      <Panel
        titulo={`Ventas nuevas por comercial · ${nombreMes(mes)}`}
        color="teal"
        accion={
          puedeAprobar &&
          (editando ? (
            <span className="actions">
              <button
                type="button"
                onClick={() => setEditando(null)}
                disabled={guardando}
              >
                Cancelar
              </button>
              <button type="button" onClick={guardarMetas} disabled={guardando}>
                {guardando ? "Guardando…" : "Guardar metas"}
              </button>
            </span>
          ) : (
            <button type="button" onClick={editarMetas}>
              Fijar metas
            </button>
          ))
        }
      >
        {pron.loading && !pron.data ? (
          <Cargando />
        ) : (
          <div className="tabla-scroll">
            <table className="tabla-pronostico">
              <thead>
                <tr>
                  <th>Comercial</th>
                  <th>Meta</th>
                  <th>Ganado</th>
                  <th className="col-avance">Avance</th>
                  <th title={CATEGORIAS_PRONOSTICO.comprometido.ayuda}>
                    Comprometido
                  </th>
                  <th title={CATEGORIAS_PRONOSTICO.mejor_caso.ayuda}>
                    Mejor caso
                  </th>
                  <th title={CATEGORIAS_PRONOSTICO.embudo.ayuda}>Embudo</th>
                  <th title="Suma del valor por la probabilidad de cada oportunidad abierta del mes">
                    Ponderado
                  </th>

                </tr>
              </thead>
              <tbody>
                {personas.map((id) => {
                  const f = fila(id);
                  const meta = editando && id ? editando[id] : null;
                  return (
                    <tr key={id ?? "sin"}>
                      <td>
                        <b>{id ? nombre(id) : "Sin responsable"}</b>
                        {id && repetido(id) && (
                          <div className="note">
                            {perfiles.find((p) => p.id === id)?.correo}
                            {perfiles.find((p) => p.id === id)?.activo === false ? " · inactivo" : ""}
                          </div>
                        )}
                        {f.atrasadas > 0 && (
                          <div className="note atrasada">
                            {f.atrasadas} con cierre vencido
                          </div>
                        )}
                      </td>
                      <td className="money">
                        {meta && id ? (
                          <div className="meta-edit">
                            <NumeroInput
                              tipo="pesos"
                              value={meta.valor}
                              onChange={(n) =>
                                setEditando({
                                  ...editando!,
                                  [id]: { ...meta, valor: n ?? 0 },
                                })
                              }
                              aria-label={`Meta en pesos de ${nombre(id)}`}
                            />
                            <NumeroInput
                              tipo="entero"
                              value={meta.ganadas}
                              onChange={(n) =>
                                setEditando({
                                  ...editando!,
                                  [id]: { ...meta, ganadas: n ?? 0 },
                                })
                              }
                              aria-label={`Entidades nuevas de ${nombre(id)}`}
                            />
                            <small>entidades</small>
                          </div>
                        ) : f.meta_valor ? (
                          <>
                            {cop(f.meta_valor)}
                            {f.meta_ganadas > 0 && (
                              <div className="note">
                                {f.meta_ganadas} entidades
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="note">—</span>
                        )}
                      </td>
                      <td className="money">
                        {cop(f.ganado)}
                        <div className="note">
                          {f.ganadas === 1
                            ? "1 ganada"
                            : `${f.ganadas} ganadas`}
                        </div>
                      </td>
                      <td className="col-avance">
                        <Avance
                          meta={f.meta_valor}
                          ganado={f.ganado}
                          comprometido={f.comprometido}
                          mejor={f.mejor_caso}
                        />
                      </td>
                      <td className="money">{cop(f.comprometido)}</td>
                      <td className="money">{cop(f.mejor_caso)}</td>
                      <td className="money">{cop(f.embudo)}</td>
                      <td className="money">{cop(f.ponderado)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>
                    <b>Equipo</b>
                  </td>
                  <td className="money">{cop(equipo.meta_valor)}</td>
                  <td className="money">{cop(equipo.ganado)}</td>
                  <td className="col-avance">
                    <Avance
                      meta={equipo.meta_valor}
                      ganado={equipo.ganado}
                      comprometido={equipo.comprometido}
                      mejor={equipo.mejor_caso}
                    />
                  </td>
                  <td className="money">{cop(equipo.comprometido)}</td>
                  <td className="money">{cop(equipo.mejor_caso)}</td>
                  <td className="money">{cop(equipo.embudo)}</td>
                  <td className="money">{cop(equipo.ponderado)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        <p className="leyenda">
          <i className="sw ganado" /> Ganado <i className="sw comprometido" />{" "}
          Comprometido <i className="sw mejor" /> Mejor caso{" "}
          <span className="note">· la raya es la meta</span>
        </p>
        {sinFecha.abiertas > 0 && (
          <div className="warnbox">
            {sinFecha.abiertas} oportunidades abiertas (
            {copCorto(
              sinFecha.comprometido + sinFecha.mejor_caso + sinFecha.embudo,
            )}{" "}
            al mes) no tienen fecha de cierre estimado y no cuentan en el
            pronóstico.{" "}
            <Link to="/embudo">Póngales fecha desde el embudo.</Link>
          </div>
        )}
      </Panel>

      {conBase && (
        <Panel titulo={`Base instalada por comercial · ${nombreMes(mes)}`} color="adm">
          <p className="note" style={{ marginTop: 0 }}>
            Clientes ya instalados: renovaciones y ampliaciones (venta cruzada) ganadas en el mes frente a la meta del
            plan anual, y lo que está abierto para cerrar este mes.
          </p>
          <div className="tabla-scroll">
            <table className="tabla-pronostico">
              <thead>
                <tr>
                  <th>Comercial</th>
                  <th>Meta renovación</th>
                  <th>Renovado</th>
                  <th className="col-avance">Avance</th>
                  <th>Renovación abierta</th>
                  <th>Meta ampliación</th>
                  <th>Ampliado</th>
                  <th className="col-avance">Avance</th>
                  <th>Ampliación abierta</th>
                </tr>
              </thead>
              <tbody>
                {personas
                  .filter((id) => {
                    const f = fila(id);
                    return f.meta_renovacion + f.meta_ampliacion + f.renovado + f.ampliado + f.renovacion_abierta + f.ampliacion_abierta > 0;
                  })
                  .map((id) => (
                    <BaseFila key={id ?? "sin"} titulo={id ? nombre(id) : "Sin responsable"} f={fila(id)} />
                  ))}
              </tbody>
              <tfoot>
                <BaseFila titulo="Equipo" f={equipo} />
              </tfoot>
            </table>
          </div>
        </Panel>
      )}

      <div className="grid2">
        <Panel
          titulo={`Oportunidades que cierran en ${nombreMes(mes)} (${lista.length})`}
          color="adm"
        >
          <ErrorBox error={ops.error} reintentar={ops.reload} />
          <p className="note" style={{ marginTop: 0 }}>
            Marque cada una según qué tan seguro está del cierre.{" "}
            {mes === mesHoy &&
              "Incluye las que ya pasaron su fecha de cierre sin cerrarse."}
          </p>
          {ops.loading && !ops.data ? (
            <Cargando />
          ) : lista.length ? (
            <>
            <ul className="tasks">
              {pagLista.filas.map((o) => {
                const vencida =
                  !!o.cierre_estimado && o.cierre_estimado < hoy();
                return (
                  <li key={o.id}>
                    <div className="tt">
                      <b>
                        <Link to={`/oportunidades/${o.id}`}>
                          {o.entidades?.nombre ?? o.titulo}
                        </Link>
                      </b>
                      <div className="meta">
                        {o.tipo && o.tipo !== "nueva" && (
                          <span className="pill">{o.tipo === "renovacion" ? "Renovación" : "Ampliación"}</span>
                        )}
                        <span>{etapaDe(o.etapa).nombre}</span>
                        <span className="money">
                          {cop(o.valor_mensual)}/mes
                        </span>
                        <span className={vencida ? "atrasada" : ""}>
                          Cierre {fecha(o.cierre_estimado)}
                          {vencida ? " (vencido)" : ""}
                        </span>
                        <span>{nombre(o.responsable_id)}</span>
                      </div>
                    </div>
                    <select
                      className="cat-select"
                      value={o.categoria_pronostico ?? ""}
                      onChange={(e) =>
                        cambiarCategoria(
                          o,
                          e.target.value as CategoriaPronostico | "",
                        )
                      }
                      aria-label="Categoría del pronóstico"
                    >
                      <option value="">
                        Auto:{" "}
                        {
                          CATEGORIAS_PRONOSTICO[
                            categoriaEfectiva(
                              o.etapa,
                              null,
                            ) as CategoriaPronostico
                          ].nombre
                        }
                      </option>
                      {(
                        Object.keys(
                          CATEGORIAS_PRONOSTICO,
                        ) as CategoriaPronostico[]
                      ).map((c) => (
                        <option key={c} value={c}>
                          {CATEGORIAS_PRONOSTICO[c].nombre}
                        </option>
                      ))}
                    </select>
                  </li>
                );
              })}
            </ul>
            {pagLista.control}
            </>
          ) : (
            <p className="empty">
              Ninguna oportunidad abierta tiene cierre estimado en este mes.
            </p>
          )}
        </Panel>

        <div className="stack">
          <Panel titulo="Próximos meses (equipo)">
            <div className="tabla-scroll">
              <table className="tabla-pronostico compacta">
                <thead>
                  <tr>
                    <th>Mes</th>
                    <th>Meta</th>
                    <th>Comprometido</th>
                    <th>Mejor caso</th>
                  </tr>
                </thead>
                <tbody>
                  {[1, 2, 3].map((n) => {
                    const m = mesMas(mes, n);
                    const s = sumar(filas.filter((f) => f.mes === m));
                    return (
                      <tr key={m}>
                        <td>
                          <button
                            type="button"
                            className="linklike"
                            onClick={() => setMes(m)}
                          >
                            {nombreMes(m)}
                          </button>
                        </td>
                        <td className="money">{copCorto(s.meta_valor)}</td>
                        <td className="money">{copCorto(s.comprometido)}</td>
                        <td className="money">{copCorto(s.mejor_caso)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel titulo="Por qué perdemos (últimos 12 meses)" color="fact">
            <ErrorBox error={perdidas.error} />
            {perdidas.loading && !perdidas.data ? (
              <Cargando />
            ) : ((perdidas.data as Perdida[] | null) ?? []).length ? (
              <table className="tabla-pronostico compacta">
                <thead>
                  <tr>
                    <th>Motivo</th>
                    <th>Competidor</th>
                    <th>Perdidas</th>
                    <th>Valor al mes</th>
                  </tr>
                </thead>
                <tbody>
                  {((perdidas.data as Perdida[]) ?? []).map((p, i) => (
                    <tr key={i}>
                      <td>
                        {MOTIVOS_PERDIDA[p.motivo] ??
                          (p.motivo || "Sin motivo")}
                      </td>
                      <td>{p.competidor ?? "—"}</td>
                      <td>
                        {p.oportunidades}
                        {p.con_reactivacion > 0 && (
                          <div className="note">
                            {p.con_reactivacion} para reactivar
                          </div>
                        )}
                      </td>
                      <td className="money">{copCorto(p.valor_mensual)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="empty">
                No hay oportunidades perdidas en los últimos 12 meses.
              </p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

/** Barra apilada: ganado, comprometido y mejor caso frente a la meta (la raya). */
function Avance({
  meta,
  ganado,
  comprometido,
  mejor,
}: {
  meta: number;
  ganado: number;
  comprometido: number;
  mejor: number;
}) {
  const tope = Math.max(meta, ganado + comprometido + mejor, 1);
  const w = (n: number) => `${(Number(n) / tope) * 100}%`;
  const p = pct(ganado, meta);
  return (
    <div
      className="avance"
      title={meta ? `${p} % de la meta ganado` : "Sin meta"}
    >
      <div className="barra">
        <i className="ganado" style={{ width: w(ganado) }} />
        <i className="comprometido" style={{ width: w(comprometido) }} />
        <i className="mejor" style={{ width: w(mejor) }} />
        {meta > 0 && <b className="raya" style={{ left: w(meta) }} />}
      </div>
      <small>{p === null ? "Sin meta" : `${p} %`}</small>
    </div>
  );
}

/** Fila de la base instalada: renovación y ampliación frente a su meta. */
function BaseFila({ titulo, f }: { titulo: string; f: Suma }) {
  return (
    <tr>
      <td>
        <b>{titulo}</b>
        {f.base_atrasadas > 0 && <div className="note atrasada">{f.base_atrasadas} con cierre vencido</div>}
      </td>
      <td className="money">{f.meta_renovacion ? cop(f.meta_renovacion) : <span className="note">—</span>}</td>
      <td className="money">{cop(f.renovado)}</td>
      <td className="col-avance">
        <Avance meta={f.meta_renovacion} ganado={f.renovado} comprometido={0} mejor={f.renovacion_abierta} />
      </td>
      <td className="money">{cop(f.renovacion_abierta)}</td>
      <td className="money">{f.meta_ampliacion ? cop(f.meta_ampliacion) : <span className="note">—</span>}</td>
      <td className="money">{cop(f.ampliado)}</td>
      <td className="col-avance">
        <Avance meta={f.meta_ampliacion} ganado={f.ampliado} comprometido={0} mejor={f.ampliacion_abierta} />
      </td>
      <td className="money">{cop(f.ampliacion_abierta)}</td>
    </tr>
  );
}
