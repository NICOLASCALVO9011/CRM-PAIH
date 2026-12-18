import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { parejasDuplicadas } from "../lib/similares";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { nitLegible } from "../lib/nit";
import { normalizar } from "../lib/divipola";
import { ESTADO_ENTIDAD, INFORMES_ACTUALES, MESES, ORIGENES, descargarCSV, diasDesde, fecha, hoy, proximoPresupuesto, sumarDias } from "../lib/format";
import type { Contacto, Entidad } from "../lib/types";
import { Cargando, ErrorBox, Pill } from "../components/ui";
import { EntidadForm } from "../components/forms";
import { useConfirmar } from "../components/Confirmar";
import { usePaginacion } from "../components/Paginacion";

type Fila = Entidad & { contactos: Pick<Contacto, "nombre" | "tratamiento" | "cargo" | "es_gerente" | "correo" | "telefono">[]; oportunidades: { id: string; etapa: string }[] };

export default function Entidades() {
  const nav = useNavigate();
  const { nombre, puedeAprobar, puede } = useSession();
  const [verDup, setVerDup] = useState(false);
  const [buscar, setBuscar] = useState("");
  const [estado, setEstado] = useState("");
  const [depto, setDepto] = useState("");
  const [momento, setMomento] = useState("");
  const [nueva, setNueva] = useState(false);
  const q = useQuery(
    () => supabase.from("entidades").select("*, contactos(nombre,tratamiento,cargo,es_gerente,correo,telefono), oportunidades(id,etapa)").order("nombre"),
    [],
  );
  const filas = useMemo(() => {
    const b = normalizar(buscar);
    const digitos = buscar.replace(/\D/g, "");
    const en90 = sumarDias(hoy(), 90);
    const cumpleMomento = (e: Fila) => {
      if (!momento) return true;
      if (momento === "presupuesto") { const p = proximoPresupuesto(e.mes_presupuesto); return !!p && p <= en90; }
      if (momento === "contrato") return !!e.informes_vencen && e.informes_vencen >= hoy() && e.informes_vencen <= en90;
      if (momento === "sin_contacto") return !e.ultimo_contacto || diasDesde(e.ultimo_contacto) > 30;
      if (momento === "sin_datos") return !e.mes_presupuesto && !e.informes_actuales;
      return true;
    };
    return ((q.data as Fila[] | null) ?? []).filter(
      (e) =>
        cumpleMomento(e) &&
        (!estado || e.estado === estado) &&
        (!depto || e.departamento === depto) &&
        (!b || [e.nombre, e.ciudad, e.departamento].some((x) => normalizar(x).includes(b)) || (digitos !== "" && e.nit.replace(/\D/g, "").includes(digitos))),
    );
  }, [q.data, buscar, estado, depto, momento]);
  const departamentos = useMemo(
    () => [...new Set(((q.data as Fila[] | null) ?? []).map((e) => e.departamento).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es")),
    [q.data],
  );
  const pag = usePaginacion(filas);

  const exportar = () =>
    descargarCSV(`entidades-paih-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Entidad", "NIT", "Tipo", "Complejidad", "Municipio", "Departamento", "Código DANE", "Sedes", "Camas", "Estado", "Origen", "Tratamiento", "Gerente", "Cargo", "Correo", "Teléfono", "Responsable", "Sistema de información", "Versión", "Informes hoy", "Contrato vence", "Mes de presupuesto", "Último contacto"],
      ...filas.map((e) => {
        const g = e.contactos.find((c) => c.es_gerente);
        return [e.nombre, e.nit, e.tipo === "ese" ? "ESE" : "Privada", e.complejidad, e.ciudad, e.departamento, e.municipio_codigo ?? "", e.sedes, e.camas ?? "", ESTADO_ENTIDAD[e.estado], ORIGENES[e.origen] ?? "", g?.tratamiento ?? "", g?.nombre ?? "", g?.cargo ?? "", g?.correo ?? "", g?.telefono ?? "", nombre(e.responsable_id), e.sistema_informacion, e.sistema_version, INFORMES_ACTUALES[e.informes_actuales] ?? "", e.informes_vencen ?? "", e.mes_presupuesto ? MESES[e.mes_presupuesto - 1] : "", e.ultimo_contacto ? e.ultimo_contacto.slice(0, 10) : ""];
      }),
    ]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Entidades</h1>
          <p className="sub">Clínicas, hospitales e IPS con sus contactos y oportunidades.</p>
        </div>
        <div className="actions">
          {puedeAprobar && <button type="button" onClick={() => setVerDup(!verDup)}>{verDup ? "Ocultar duplicados" : "Buscar duplicados"}</button>}
          <Link className="btn" to="/entidades/reps">REPS: completar y prospectar</Link>
          {puede("importar") && <Link className="btn" to="/entidades/importar">Importar desde Excel</Link>}
          {puede("exportar") && <button type="button" onClick={exportar}>Exportar a Excel (CSV)</button>}
          <button type="button" className="primary" onClick={() => setNueva(true)}>Nueva entidad</button>
        </div>
      </div>
      <div className="toolbar">
        <label className="search grow">
          Buscar
          <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Nombre, NIT o ciudad" />
        </label>
        <label style={{ width: 220 }}>
          Departamento
          <select value={depto} onChange={(e) => setDepto(e.target.value)}>
            <option value="">Todos</option>
            {departamentos.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </label>
        <label style={{ width: 230 }}>
          Momento de compra
          <select value={momento} onChange={(e) => setMomento(e.target.value)}>
            <option value="">Todas</option>
            <option value="presupuesto">Presupuesto en 90 días</option>
            <option value="contrato">Contrato de informes vence en 90 días</option>
            <option value="sin_contacto">Sin contacto hace más de 30 días</option>
            <option value="sin_datos">Sin presupuesto ni informes registrados</option>
          </select>
        </label>
        <label style={{ width: 200 }}>
          Estado
          <select value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="">Todos</option>
            {Object.entries(ESTADO_ENTIDAD).map(([k, t]) => (
              <option key={k} value={k}>{t}</option>
            ))}
          </select>
        </label>
      </div>
      <ErrorBox error={q.error} reintentar={q.reload} />
      {verDup && q.data && <Duplicados filas={q.data as Fila[]} onFusion={q.reload} />}
      {q.loading && !q.data ? (
        <Cargando />
      ) : (
        <div className="tablebox" style={{ background: "var(--surface)" }}>
          <table style={{ minWidth: 820 }}>
            <thead>
              <tr>
                <th>Entidad</th>
                <th>Ciudad</th>
                <th>Gerente</th>
                <th>Estado</th>
                <th className="r">Oportunidades abiertas</th>
                <th>Responsable</th>
                <th>Último contacto</th>
              </tr>
            </thead>
            <tbody>
              {pag.filas.map((e) => {
                const g = e.contactos.find((c) => c.es_gerente);
                const abiertas = e.oportunidades.filter((o) => o.etapa !== "ganada" && o.etapa !== "perdida").length;
                return (
                  <tr key={e.id} className="link" onClick={() => nav(`/entidades/${e.id}`)}>
                    <td>
                      <a href={`/entidades/${e.id}`} onClick={(ev) => { ev.preventDefault(); nav(`/entidades/${e.id}`); }}><b>{e.nombre}</b></a>
                      <div className="note">{e.tipo === "ese" ? "ESE pública" : "Privada"} · complejidad {e.complejidad.toLowerCase()}{e.nit ? ` · NIT ${nitLegible(e.nit)}` : ""}</div>
                    </td>
                    <td>{e.ciudad || "—"}</td>
                    <td>{g ? g.nombre : <span className="note">Sin gerente</span>}</td>
                    <td><Pill estado={e.estado}>{ESTADO_ENTIDAD[e.estado]}</Pill></td>
                    <td className="r">{abiertas}</td>
                    <td>{nombre(e.responsable_id)}</td>
                    <td>
                      {e.ultimo_contacto ? fecha(e.ultimo_contacto) : <span className="note">Nunca</span>}
                      {e.mes_presupuesto && <div className="note">Presupuesto: {MESES[e.mes_presupuesto - 1]}</div>}
                    </td>
                  </tr>
                );
              })}
              {!filas.length && (
                <tr><td colSpan={7} className="empty">{(q.data as Fila[] | null)?.length ? "Ninguna entidad coincide con la búsqueda." : "Aún no hay entidades. Cree la primera con «Nueva entidad»."}</td></tr>
              )}
            </tbody>
          </table>
          {pag.control}
        </div>
      )}
      <EntidadForm abierto={nueva} onCerrar={() => setNueva(false)} onGuardado={(e) => { setNueva(false); nav(`/entidades/${e.id}`); }} />
    </>
  );
}

/** Parejas que parecen la misma entidad, con la opción de fusionarlas (solo la dirección). */
function Duplicados({ filas, onFusion }: { filas: Fila[]; onFusion: () => void }) {
  const { confirmar } = useConfirmar();
  const parejas = useMemo(() => parejasDuplicadas(filas), [filas]);
  const pag = usePaginacion(parejas);
  const [ocupado, setOcupado] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const fusionar = async (conservar: Fila, eliminar: Fila) => {
    if (!(await confirmar({ titulo: "Fusionar entidades", mensaje: `¿Fusionar «${eliminar.nombre}» dentro de «${conservar.nombre}»?\n\nSus contactos, oportunidades y tareas pasan a «${conservar.nombre}», se completan los datos que le falten y «${eliminar.nombre}» se borra. No se puede deshacer.`, textoAceptar: "Fusionar", peligro: true }))) return;
    setOcupado(conservar.id + eliminar.id);
    setError("");
    setMsg("");
    const { error } = await supabase.rpc("fusionar_entidades", { p_conservar: conservar.id, p_eliminar: eliminar.id });
    setOcupado("");
    if (error) return setError(errorText(error));
    setMsg(`Listo: «${eliminar.nombre}» quedó dentro de «${conservar.nombre}».`);
    onFusion();
  };
  const resumen = (e: Fila) => {
    const abiertas = e.oportunidades.filter((o) => o.etapa !== "ganada" && o.etapa !== "perdida").length;
    return `${e.ciudad || "Sin municipio"} · ${e.contactos.length} contactos · ${abiertas} oportunidades abiertas${e.nit ? ` · NIT ${nitLegible(e.nit)}` : ""}`;
  };
  return (
    <section className="panel" style={{ marginBottom: 16 }}>
      <div className="head fact">Posibles duplicados ({parejas.length})</div>
      <div className="body">
        <ErrorBox error={error} />
        {msg && <div className="okbox">{msg}</div>}
        {parejas.length ? (
          <>
            <p className="note" style={{ margin: 0 }}>Mismo NIT, o nombre muy parecido en el mismo municipio. Elija cuál se conserva: la otra pasa a ella con todo lo que tiene.</p>
            <ul className="tasks">
              {pag.filas.map(({ a, b, motivo }) => (
                <li key={a.id + b.id} className="duplicado">
                  <div className="tt">
                    <div className="meta"><span className="txt-alerta">{motivo}</span></div>
                    <div className="dup-par">
                      {[a, b].map((e) => (
                        <div key={e.id}>
                          <b><Link to={`/entidades/${e.id}`}>{e.nombre}</Link></b>
                          <div className="note">{resumen(e)}</div>
                          <button type="button" disabled={!!ocupado} onClick={() => fusionar(e, e === a ? b : a)}>
                            {ocupado === e.id + (e === a ? b : a).id ? "Fusionando…" : "Conservar esta"}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            {pag.control}
          </>
        ) : (
          <p className="empty">No encontré entidades duplicadas.</p>
        )}
      </div>
    </section>
  );
}
