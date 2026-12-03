import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { MOTIVOS_PERDIDA, cop, diasDesde, etapa as etapaDe, fecha, fechaHora } from "../lib/format";
import type { Contacto, Evento, Oportunidad, Propuesta, Tarea } from "../lib/types";
import { Cargando, ErrorBox, Panel } from "../components/ui";
import { CorregirEtapaForm, OportunidadForm, TareaForm } from "../components/forms";
import { TaskList } from "../components/TaskList";
import { PropuestaAcciones } from "../components/PropuestaAcciones";

export default function OportunidadPage() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const { nombre, puedeAprobar } = useSession();
  const [editar, setEditar] = useState(false);
  const [corregir, setCorregir] = useState(false);
  const [nuevaTarea, setNuevaTarea] = useState(false);
  const [nota, setNota] = useState("");
  const [error, setError] = useState("");

  const op = useQuery(() => supabase.from("oportunidades").select("*, entidades(id,nombre,ciudad)").eq("id", id).maybeSingle(), [id]);
  const o = op.data as Oportunidad | null;
  const props = useQuery(() => supabase.from("propuestas").select("*").eq("oportunidad_id", id).order("creado_en", { ascending: false }), [id]);
  const tareas = useQuery(() => supabase.from("tareas").select("*").eq("oportunidad_id", id).order("hecha").order("vence"), [id]);
  const eventos = useQuery(() => supabase.from("eventos").select("*").eq("oportunidad_id", id).order("creado_en", { ascending: false }).limit(50), [id]);
  const contactos = useQuery(
    () => supabase.from("contactos").select("*").eq("entidad_id", o?.entidad_id ?? "00000000-0000-0000-0000-000000000000").order("es_gerente", { ascending: false }),
    [o?.entidad_id],
  );

  const recargarTodo = () => {
    op.reload();
    props.reload();
    tareas.reload();
    eventos.reload();
  };

  const agregarNota = async () => {
    if (!nota.trim() || !o) return;
    setError("");
    const { error } = await supabase.from("eventos").insert({ oportunidad_id: o.id, tipo: "nota", detalle: nota.trim() });
    if (error) return setError(errorText(error));
    setNota("");
    eventos.reload();
  };

  const eliminar = async () => {
    if (!o || !confirm(`¿Eliminar la oportunidad «${o.titulo}» con sus tareas e historial?`)) return;
    const { error } = await supabase.from("oportunidades").delete().eq("id", o.id);
    if (error) return setError(/propuestas|foreign key|violates/i.test(error.message) ? "No se puede eliminar porque tiene propuestas con consecutivo. Márquela como perdida." : errorText(error));
    nav("/embudo");
  };

  if (op.loading && !o) return <Cargando />;
  if (!o) return <ErrorBox error={op.error || "No encontré esta oportunidad."} />;
  const et = etapaDe(o.etapa);
  const lp = (props.data as Propuesta[] | null) ?? [];
  const gerente = ((contactos.data as Contacto[] | null) ?? []).find((c) => c.es_gerente);
  const hayPendiente = lp.some((p) => p.estado === "pendiente");

  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs">
            <Link to="/embudo">Embudo</Link> › <Link to={`/entidades/${o.entidad_id}`}>{o.entidades?.nombre}</Link>
          </div>
          <h1>{o.titulo}</h1>
          <p className="sub">
            <span className="pill" style={{ color: et.color, borderColor: et.color }}>{et.nombre}</span> · {diasDesde(o.etapa_desde)} días en la etapa
          </p>
        </div>
        <div className="actions">
          <button type="button" onClick={() => setEditar(true)}>Editar</button>
          {puedeAprobar && (
            <button type="button" onClick={() => setCorregir(true)} title="Devolver o reabrir la oportunidad, con motivo">
              {o.etapa === "ganada" || o.etapa === "perdida" ? "Reabrir" : "Corregir etapa"}
            </button>
          )}
          <Link className="btn primary" to={`/oportunidades/${o.id}/cotizar`}>Nueva propuesta en el cotizador</Link>
        </div>
      </div>
      <ErrorBox error={error} />

      <div className="grid2">
        <div className="stack">
          <Panel titulo={`Propuestas (${lp.length})`} color="fact">
            <ErrorBox error={props.error} reintentar={props.reload} />
            {hayPendiente && <div className="warnbox">Hay una propuesta esperando la aprobación del director comercial.</div>}
            {lp.length ? (
              <div className="tablebox">
                <table style={{ minWidth: 640 }}>
                  <thead>
                    <tr>
                      <th>Consecutivo</th>
                      <th>Paquete</th>
                      <th className="r">Mensual</th>
                      <th className="r">Año 1</th>
                      <th>Estado y acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lp.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <b>{p.numero}</b>
                          {p.version > 1 && <span className="note"> v{p.version}</span>}
                        </td>
                        <td>
                          {p.paquete}
                          <div className="note">{p.usuarios} usuarios</div>
                        </td>
                        <td className="r money">{cop(p.valor_mensual)}</td>
                        <td className="r money">
                          {cop(p.valor_primer_anio)}
                          <div className="note">{p.con_iva ? "con IVA" : "+ IVA"}</div>
                        </td>
                        <td>
                          <PropuestaAcciones p={p} onCambio={recargarTodo} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty">
                Aún no hay propuestas. Use «Nueva propuesta en el cotizador»: al enviarla a aprobación recibe su consecutivo.
              </p>
            )}
          </Panel>

          <Panel titulo="Tareas de seguimiento" color="teal" accion={<button type="button" onClick={() => setNuevaTarea(true)}>Nueva tarea</button>}>
            <TaskList tareas={(tareas.data as Tarea[] | null) ?? []} onCambio={() => { tareas.reload(); eventos.reload(); }} mostrarContexto={false} vacio="Sin tareas. Agende la próxima acción para no perder el hilo." />
          </Panel>
        </div>

        <div className="stack">
          <Panel titulo="Datos">
            <dl className="facts">
              <dt>Entidad</dt>
              <dd><Link to={`/entidades/${o.entidad_id}`}>{o.entidades?.nombre}</Link>{o.entidades?.ciudad ? ` · ${o.entidades.ciudad}` : ""}</dd>
              <dt>Gerente</dt>
              <dd>{gerente ? `${gerente.nombre}${gerente.cargo ? ", " + gerente.cargo : ""}` : <Link to={`/entidades/${o.entidad_id}`}>Agregar gerente</Link>}</dd>
              <dt>Valor mensual</dt>
              <dd className="money">{cop(o.valor_mensual)}</dd>
              <dt>Valor año 1</dt>
              <dd className="money">{cop(o.valor_primer_anio)}</dd>
              <dt>Probabilidad</dt>
              <dd>{o.probabilidad} % · ponderado <span className="money">{cop((o.valor_mensual * o.probabilidad) / 100)}</span>/mes</dd>
              <dt>Cierre estimado</dt>
              <dd>{fecha(o.cierre_estimado)}</dd>
              <dt>Responsable</dt>
              <dd>{nombre(o.responsable_id)}</dd>
              {o.etapa === "perdida" && (
                <>
                  <dt>Motivo</dt>
                  <dd>{MOTIVOS_PERDIDA[o.motivo_perdida] ?? "—"}</dd>
                </>
              )}
              <dt>Creada</dt>
              <dd>{fecha(o.creado_en)}</dd>
            </dl>
          </Panel>

          <Panel titulo="Historial y notas" color="adm">
            <div className="row">
              <label className="grow">
                Nueva nota
                <textarea value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Qué se habló, acuerdos, objeciones…" style={{ minHeight: 56 }} />
              </label>
              <button type="button" onClick={agregarNota} disabled={!nota.trim()}>Agregar nota</button>
            </div>
            <ul className="timeline">
              {((eventos.data as Evento[] | null) ?? []).map((e) => (
                <li key={e.id} className={e.tipo}>
                  {e.detalle}
                  <small>
                    {fechaHora(e.creado_en)} · {nombre(e.autor_id)}
                  </small>
                </li>
              ))}
            </ul>
          </Panel>
          {puedeAprobar && (
            <button type="button" className="ghost danger" style={{ alignSelf: "flex-start" }} onClick={eliminar}>Eliminar oportunidad</button>
          )}
        </div>
      </div>

      <CorregirEtapaForm abierto={corregir} oportunidad={o} onCerrar={() => setCorregir(false)} onGuardado={() => { setCorregir(false); recargarTodo(); }} />
      <OportunidadForm abierto={editar} oportunidad={o} onCerrar={() => setEditar(false)} onGuardado={() => { setEditar(false); recargarTodo(); }} />
      <TareaForm abierto={nuevaTarea} oportunidadId={o.id} entidadId={o.entidad_id} onCerrar={() => setNuevaTarea(false)} onGuardado={() => { setNuevaTarea(false); tareas.reload(); }} />
    </>
  );
}
