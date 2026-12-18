import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { ESTADO_CLIENTE, ESTADO_PROPUESTA, cop, descargarCSV, fechaHora } from "../lib/format";
import type { Propuesta } from "../lib/types";
import { Cargando, ErrorBox } from "../components/ui";
import { PropuestaAcciones } from "../components/PropuestaAcciones";
import { usePaginacion } from "../components/Paginacion";

export default function Propuestas() {
  const { nombre, puedeAprobar, puede } = useSession();
  const [sp, setSp] = useSearchParams();
  const ver = sp.get("ver");
  const [estado, setEstado] = useState(puedeAprobar ? "pendiente" : "");
  const [buscar, setBuscar] = useState("");
  const q = useQuery(
    () => supabase.from("propuestas").select("*, oportunidades(id,titulo,entidad_id,entidades(nombre))").order("actualizado_en", { ascending: false }),
    [],
  );
  const todas = useMemo(() => (q.data as Propuesta[] | null) ?? [], [q.data]);
  const filas = useMemo(() => {
    const b = buscar.trim().toLowerCase();
    return todas.filter((p) => {
      if (ver) return p.id === ver;
      if (estado === "por_enviar" ? !(p.estado === "aprobada" && p.estado_cliente === "sin_enviar") : estado && p.estado !== estado && p.estado_cliente !== estado) return false;
      return !b || p.numero.toLowerCase().includes(b) || (p.oportunidades?.entidades?.nombre ?? "").toLowerCase().includes(b);
    });
  }, [todas, estado, buscar, ver]);
  const n = (f: (p: Propuesta) => boolean) => todas.filter(f).length;
  const pag = usePaginacion(filas);

  const exportar = () =>
    descargarCSV(`propuestas-paih-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Consecutivo", "Versión", "Entidad", "Oportunidad", "Paquete", "Usuarios", "Implementación", "Mensual", "Total año 1", "IVA", "Estado", "Estado con el cliente", "Envió", "Enviada", "Revisó", "Revisada", "Comentario"],
      ...filas.map((p) => [
        p.numero, p.version, p.oportunidades?.entidades?.nombre, p.oportunidades?.titulo, p.paquete, p.usuarios,
        Math.round(p.valor_implementacion), Math.round(p.valor_mensual), Math.round(p.valor_primer_anio), p.con_iva ? "Incluido" : "No incluido",
        ESTADO_PROPUESTA[p.estado], ESTADO_CLIENTE[p.estado_cliente], nombre(p.enviada_por), fechaHora(p.enviada_en),
        p.revisada_por ? nombre(p.revisada_por) : "", p.revisada_en ? fechaHora(p.revisada_en) : "", p.comentario,
      ]),
    ]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Control de propuestas</h1>
          <p className="sub">Cada propuesta recibe su consecutivo al enviarse a aprobación. Solo las aprobadas se descargan en Word o PDF.</p>
        </div>
        <div className="actions">
          {puede("exportar") && <button type="button" onClick={exportar}>Exportar a Excel (CSV)</button>}
        </div>
      </div>
      {ver ? (
        <div className="okbox">
          Mostrando una propuesta. <button type="button" className="small" onClick={() => setSp({})}>Ver todas</button>
        </div>
      ) : (
        <div className="toolbar">
          <label className="search grow">
            Buscar
            <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Consecutivo o entidad" />
          </label>
          <label style={{ width: 260 }}>
            Estado
            <select value={estado} onChange={(e) => setEstado(e.target.value)}>
              <option value="">Todas ({todas.length})</option>
              <option value="pendiente">Pendientes de aprobación ({n((p) => p.estado === "pendiente")})</option>
              <option value="por_enviar">Aprobadas sin enviar ({n((p) => p.estado === "aprobada" && p.estado_cliente === "sin_enviar")})</option>
              <option value="enviada">Enviadas al cliente ({n((p) => p.estado_cliente === "enviada")})</option>
              <option value="aceptada">Aceptadas ({n((p) => p.estado_cliente === "aceptada")})</option>
              <option value="no_aceptada">No aceptadas ({n((p) => p.estado_cliente === "no_aceptada")})</option>
              <option value="rechazada">Rechazadas por el gerente comercial ({n((p) => p.estado === "rechazada")})</option>
            </select>
          </label>
        </div>
      )}
      <ErrorBox error={q.error} reintentar={q.reload} />
      {q.loading && !q.data ? (
        <Cargando />
      ) : (
        <div className="tablebox" style={{ background: "var(--surface)" }}>
          <table style={{ minWidth: 900 }}>
            <thead>
              <tr>
                <th>Consecutivo</th>
                <th>Entidad y oportunidad</th>
                <th>Paquete</th>
                <th className="r">Mensual</th>
                <th className="r">Total año 1</th>
                <th style={{ width: "34%" }}>Estado y acciones</th>
              </tr>
            </thead>
            <tbody>
              {pag.filas.map((p) => (
                <tr key={p.id}>
                  <td><b>{p.numero}</b>{p.version > 1 && <span className="note"> v{p.version}</span>}</td>
                  <td>
                    <Link to={`/oportunidades/${p.oportunidad_id}`}>{p.oportunidades?.entidades?.nombre}</Link>
                    <div className="note">{p.oportunidades?.titulo}</div>
                  </td>
                  <td>{p.paquete}<div className="note">{p.usuarios} usuarios</div></td>
                  <td className="r money">{cop(p.valor_mensual)}</td>
                  <td className="r money">{cop(p.valor_primer_anio)}<div className="note">{p.con_iva ? "con IVA" : "+ IVA"}</div></td>
                  <td><PropuestaAcciones p={p} onCambio={q.reload} /></td>
                </tr>
              ))}
              {!filas.length && (
                <tr><td colSpan={6} className="empty">{todas.length ? "No hay propuestas con ese filtro." : "Aún no hay propuestas. Se crean desde una oportunidad con el cotizador."}</td></tr>
              )}
            </tbody>
          </table>
          {pag.control}
        </div>
      )}
    </>
  );
}
