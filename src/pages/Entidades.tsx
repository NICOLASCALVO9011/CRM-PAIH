import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { nitLegible } from "../lib/nit";
import { normalizar } from "../lib/divipola";
import { ESTADO_ENTIDAD, ORIGENES, descargarCSV, fecha } from "../lib/format";
import type { Contacto, Entidad } from "../lib/types";
import { Cargando, ErrorBox, Pill } from "../components/ui";
import { EntidadForm } from "../components/forms";

type Fila = Entidad & { contactos: Pick<Contacto, "nombre" | "cargo" | "es_gerente" | "correo" | "telefono">[]; oportunidades: { id: string; etapa: string }[] };

export default function Entidades() {
  const nav = useNavigate();
  const { nombre } = useSession();
  const [buscar, setBuscar] = useState("");
  const [estado, setEstado] = useState("");
  const [depto, setDepto] = useState("");
  const [nueva, setNueva] = useState(false);
  const q = useQuery(
    () => supabase.from("entidades").select("*, contactos(nombre,cargo,es_gerente,correo,telefono), oportunidades(id,etapa)").order("nombre"),
    [],
  );
  const filas = useMemo(() => {
    const b = normalizar(buscar);
    const digitos = buscar.replace(/\D/g, "");
    return ((q.data as Fila[] | null) ?? []).filter(
      (e) =>
        (!estado || e.estado === estado) &&
        (!depto || e.departamento === depto) &&
        (!b || [e.nombre, e.ciudad, e.departamento].some((x) => normalizar(x).includes(b)) || (digitos !== "" && e.nit.replace(/\D/g, "").includes(digitos))),
    );
  }, [q.data, buscar, estado, depto]);
  const departamentos = useMemo(
    () => [...new Set(((q.data as Fila[] | null) ?? []).map((e) => e.departamento).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es")),
    [q.data],
  );

  const exportar = () =>
    descargarCSV(`entidades-paih-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Entidad", "NIT", "Tipo", "Complejidad", "Municipio", "Departamento", "Código DANE", "Sedes", "Camas", "Estado", "Origen", "Gerente", "Cargo", "Correo", "Teléfono", "Responsable"],
      ...filas.map((e) => {
        const g = e.contactos.find((c) => c.es_gerente);
        return [e.nombre, e.nit, e.tipo === "ese" ? "ESE" : "Privada", e.complejidad, e.ciudad, e.departamento, e.municipio_codigo ?? "", e.sedes, e.camas ?? "", ESTADO_ENTIDAD[e.estado], ORIGENES[e.origen] ?? "", g?.nombre ?? "", g?.cargo ?? "", g?.correo ?? "", g?.telefono ?? "", nombre(e.responsable_id)];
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
          <Link className="btn" to="/entidades/importar">Importar desde Excel</Link>
          <button type="button" onClick={exportar}>Exportar a Excel (CSV)</button>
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
                <th>Actualizada</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((e) => {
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
                    <td>{fecha(e.actualizado_en)}</td>
                  </tr>
                );
              })}
              {!filas.length && (
                <tr><td colSpan={7} className="empty">{(q.data as Fila[] | null)?.length ? "Ninguna entidad coincide con la búsqueda." : "Aún no hay entidades. Cree la primera con «Nueva entidad»."}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <EntidadForm abierto={nueva} onCerrar={() => setNueva(false)} onGuardado={(e) => { setNueva(false); nav(`/entidades/${e.id}`); }} />
    </>
  );
}
