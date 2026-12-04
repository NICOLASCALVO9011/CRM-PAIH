import { useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { CATEGORIAS_PRONOSTICO, cop, copCorto, etapa as etapaDe, fecha } from "../lib/format";
import type { CategoriaPronostico, Etapa } from "../lib/types";
import { ErrorBox, Panel } from "./ui";

export interface DatosMiDia {
  fecha: string;
  tareas: { vencidas: number; hoy: number; semana: number };
  visitas_hoy: {
    tarea_id: string;
    titulo: string;
    entidad_id: string;
    entidad: string;
    ciudad: string | null;
    departamento: string | null;
    oportunidad_id: string | null;
    gerente: string | null;
    telefono: string | null;
  }[];
  propuestas_por_vencer: { id: string; numero: string; oportunidad_id: string; entidad: string; vigente_hasta: string; dias: number; valor_mensual: number }[];
  cierres_mes: {
    id: string;
    titulo: string;
    entidad: string;
    etapa: Etapa;
    cierre_estimado: string;
    valor_mensual: number;
    categoria: CategoriaPronostico;
    atrasada: boolean;
  }[];
  meta: { meta_valor: number; ganado: number; comprometido: number; mejor_caso: number; meta_ganadas: number; ganadas: number };
  actividades_semana: number;
  en_rojo: number;
  sin_paso: number;
}

const fechaLarga = (iso: string) =>
  new Date(iso + "T12:00:00").toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long" });

/** Lo que el comercial debe atender hoy: agenda, visitas, propuestas por vencer, cierres del mes y meta. */
export function MiDia({ version }: { version: number }) {
  const { perfil, perfiles, puedeAprobar } = useSession();
  const [quien, setQuien] = useState("");
  const id = quien || perfil?.id || "";
  const q = useQuery(() => supabase.rpc("mi_dia", { p_perfil: id }), [id, version]);
  const d = q.data as DatosMiDia | null;
  if (!perfil) return null;

  const m = d?.meta;
  const meta = Number(m?.meta_valor ?? 0);
  const ganado = Number(m?.ganado ?? 0);
  const comp = Number(m?.comprometido ?? 0);
  const tope = Math.max(meta, ganado + comp + Number(m?.mejor_caso ?? 0), 1);
  const w = (n: number) => `${Math.min(100, (n / tope) * 100)}%`;
  const falta = Math.max(0, meta - ganado);

  return (
    <Panel
      titulo={<>Mi día{d ? <span className="mi-dia-fecha"> · {fechaLarga(d.fecha)}</span> : null}</>}
      color="teal"
      accion={
        puedeAprobar ? (
          <select className="mi-dia-quien" value={id} onChange={(e) => setQuien(e.target.value === perfil.id ? "" : e.target.value)} aria-label="Ver el día de">
            {perfiles
              .filter((p) => p.activo !== false)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id === perfil.id ? "Yo" : p.nombre.trim() || p.correo}
                </option>
              ))}
          </select>
        ) : undefined
      }
    >
      <ErrorBox error={q.error} reintentar={q.reload} />
      {d && (
        <>
          <div className="mi-dia-chips">
            <Chip n={d.tareas.vencidas} texto="vencidas" alerta to="/tareas" />
            <Chip n={d.tareas.hoy} texto="tareas para hoy" to="/tareas" />
            <Chip n={d.visitas_hoy.length} texto={d.visitas_hoy.length === 1 ? "visita hoy" : "visitas hoy"} to="/visitas" />
            <Chip n={d.propuestas_por_vencer.length} texto="propuestas por vencer" alerta={d.propuestas_por_vencer.length > 0} />
            <Chip n={d.en_rojo} texto="en rojo" alerta={d.en_rojo > 0} to="/embudo" />
            <Chip n={d.sin_paso} texto="sin próximo paso" alerta={d.sin_paso > 0} />
            <Chip n={d.actividades_semana} texto={d.actividades_semana === 1 ? "actividad esta semana" : "actividades esta semana"} />
          </div>

          <div className="mi-dia-meta">
            <div className="mi-dia-meta-txt">
              <b>Meta del mes</b>
              {meta > 0 ? (
                <span>
                  Ganado <b>{copCorto(ganado)}</b> de {copCorto(meta)}
                  {comp > 0 && <> · comprometido {copCorto(comp)}</>}
                  {falta > 0 ? <> · faltan <b>{copCorto(falta)}</b></> : <> · <b>meta cumplida</b></>}
                  {Number(m?.meta_ganadas) > 0 && <> · {m?.ganadas} de {m?.meta_ganadas} entidades</>}
                </span>
              ) : (
                <span>
                  Sin meta fijada{ganado > 0 && <> · ganado {copCorto(ganado)}</>}.{" "}
                  {puedeAprobar && <Link to="/pronostico">Fijar metas</Link>}
                </span>
              )}
            </div>
            <div className="avance">
              <div className="barra">
                <i className="ganado" style={{ width: w(ganado) }} />
                <i className="comprometido" style={{ width: w(comp) }} />
                {meta > 0 && <b className="raya" style={{ left: w(meta) }} />}
              </div>
              <small>{meta > 0 ? `${Math.round((ganado / meta) * 100)} %` : "—"}</small>
            </div>
          </div>

          <div className="mi-dia-listas">
            <section>
              <h4>Visitas de hoy</h4>
              {d.visitas_hoy.length ? (
                <ul className="tasks">
                  {d.visitas_hoy.map((v) => (
                    <li key={v.tarea_id}>
                      <div className="tt">
                        <b>
                          <Link to={v.oportunidad_id ? `/oportunidades/${v.oportunidad_id}` : `/entidades/${v.entidad_id}`}>{v.entidad}</Link>
                        </b>
                        <div className="meta">
                          {v.ciudad && <span>{v.ciudad}</span>}
                          {v.gerente && <span>{v.gerente}</span>}
                          {v.telefono && <a href={`tel:${v.telefono.replace(/\s/g, "")}`}>{v.telefono}</a>}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty">No hay visitas para hoy. <Link to="/visitas">Planear una gira</Link></p>
              )}
            </section>

            <section>
              <h4>Propuestas por vencer</h4>
              {d.propuestas_por_vencer.length ? (
                <ul className="tasks">
                  {d.propuestas_por_vencer.map((p) => (
                    <li key={p.id}>
                      <div className="tt">
                        <b>
                          <Link to={`/oportunidades/${p.oportunidad_id}`}>{p.numero}</Link> · {p.entidad}
                        </b>
                        <div className="meta">
                          <span className={p.dias <= 2 ? "txt-alerta" : undefined}>
                            {p.dias === 0 ? "Vence hoy" : p.dias === 1 ? "Vence mañana" : `Vence en ${p.dias} días`}
                          </span>
                          <span className="money">{cop(p.valor_mensual)}/mes</span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty">Ninguna propuesta enviada vence esta semana.</p>
              )}
            </section>

            <section>
              <h4>Para cerrar este mes</h4>
              {d.cierres_mes.length ? (
                <ul className="tasks">
                  {d.cierres_mes.slice(0, 8).map((o) => (
                    <li key={o.id}>
                      <div className="tt">
                        <b>
                          <Link to={`/oportunidades/${o.id}`}>{o.entidad}</Link>
                        </b>
                        <div className="meta">
                          <span>{etapaDe(o.etapa).nombre}</span>
                          <span>{CATEGORIAS_PRONOSTICO[o.categoria]?.nombre ?? o.categoria}</span>
                          <span className="money">{cop(o.valor_mensual)}/mes</span>
                          {o.atrasada ? <span className="txt-alerta">Cierre vencido el {fecha(o.cierre_estimado)}</span> : <span>Cierre {fecha(o.cierre_estimado)}</span>}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty">No hay oportunidades con cierre previsto este mes.</p>
              )}
              {d.cierres_mes.length > 8 && <Link to="/pronostico" className="note">Ver las {d.cierres_mes.length} en el pronóstico</Link>}
            </section>
          </div>
        </>
      )}
    </Panel>
  );
}

function Chip({ n, texto, alerta, to }: { n: number; texto: string; alerta?: boolean; to?: string }) {
  const cls = "mi-dia-chip" + (alerta && n > 0 ? " alerta" : "") + (n === 0 ? " cero" : "");
  const cont = (
    <>
      <b>{n}</b> {texto}
    </>
  );
  return to ? (
    <Link className={cls} to={to}>
      {cont}
    </Link>
  ) : (
    <span className={cls}>{cont}</span>
  );
}
