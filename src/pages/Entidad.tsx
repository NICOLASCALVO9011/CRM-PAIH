import { useState } from "react";
import { Paginada } from "../components/Paginacion";
import { Link, useNavigate, useParams } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { nitLegible } from "../lib/nit";
import { ESTADO_ENTIDAD, INFORMES_ACTUALES, MESES, ORIGENES, ROLES_COMPRA, cop, diasDesde, etapa as etapaDe, fecha, hoy, proximoPresupuesto } from "../lib/format";
import type { Contacto, Entidad, Oportunidad, Tarea } from "../lib/types";
import { Cargando, ErrorBox, Panel, Pill } from "../components/ui";
import { ContactoForm, EntidadForm, OportunidadForm, TareaForm } from "../components/forms";
import { ubicacion } from "../lib/divipola";
import { TaskList } from "../components/TaskList";
import { useConfirmar } from "../components/Confirmar";
import { buscarTratamiento, nombreConTratamiento, useTratamientos } from "../lib/tratamientos";
import { useRegistrarConsulta } from "../lib/registro";

export default function EntidadPage() {
  const { confirmar } = useConfirmar();
  const tratamientos = useTratamientos();
  const { id = "" } = useParams();
  const nav = useNavigate();
  const { nombre, puede } = useSession();
  const [editar, setEditar] = useState(false);
  const [contacto, setContacto] = useState<Contacto | null | "nuevo">(null);
  const [nuevaOp, setNuevaOp] = useState(false);
  const [nuevaTarea, setNuevaTarea] = useState(false);
  const [error, setError] = useState("");

  const ent = useQuery(() => supabase.from("entidades").select("*").eq("id", id).maybeSingle(), [id]);
  const contactos = useQuery(() => supabase.from("contactos").select("*").eq("entidad_id", id).order("es_gerente", { ascending: false }).order("nombre"), [id]);
  const opps = useQuery(() => supabase.from("oportunidades").select("*").eq("entidad_id", id).order("creado_en", { ascending: false }), [id]);
  const tareas = useQuery(() => supabase.from("tareas").select("*, oportunidades(titulo)").eq("entidad_id", id).eq("hecha", false).order("vence"), [id]);
  const e = ent.data as Entidad | null;
  useRegistrarConsulta("entidad", id, e?.nombre);

  const eliminar = async () => {
    if (!e || !(await confirmar({ titulo: "Eliminar entidad", mensaje: `¿Eliminar «${e.nombre}» con sus contactos, oportunidades y tareas?`, textoAceptar: "Eliminar", peligro: true }))) return;
    const { error } = await supabase.from("entidades").delete().eq("id", e.id);
    if (error) return setError(/foreign key|violates|propuestas/i.test(error.message) ? "No se puede eliminar porque tiene propuestas con consecutivo." : errorText(error));
    nav("/entidades");
  };

  if (ent.loading && !e) return <Cargando />;
  if (!e) return <ErrorBox error={ent.error || "No encontré esta entidad."} />;
  const cs = (contactos.data as Contacto[] | null) ?? [];
  const os = (opps.data as Oportunidad[] | null) ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs"><Link to="/entidades">Entidades</Link></div>
          <h1>{e.nombre}</h1>
          <p className="sub">
            <Pill estado={e.estado}>{ESTADO_ENTIDAD[e.estado]}</Pill> · {e.tipo === "ese" ? "ESE pública" : "Clínica u hospital privado"} · complejidad {e.complejidad.toLowerCase()}
          </p>
        </div>
        <div className="actions">
          <button type="button" onClick={() => setEditar(true)}>Editar</button>
          <button type="button" className="primary" onClick={() => setNuevaOp(true)}>Nueva oportunidad</button>
        </div>
      </div>
      <ErrorBox error={error} />
      <div className="grid2">
        <div className="stack">
          <Panel titulo={`Contactos (${cs.length})`} color="rad" accion={<button type="button" onClick={() => setContacto("nuevo")}>Agregar contacto</button>}>
            {!cs.some((c) => c.es_gerente) && <div className="warnbox">Falta el gerente de la entidad. La propuesta va dirigida a su nombre y cargo.</div>}
            {cs.length ? (
              <Paginada filas={cs}>
                {(visibles) => (
                  <>
                  <div className="tablebox">
                    <table style={{ minWidth: 560 }}>
                      <thead><tr><th>Nombre</th><th>Rol</th><th>Correo</th><th>Teléfono</th><th></th></tr></thead>
                      <tbody>
                        {visibles.map((c) => (
                          <tr key={c.id}>
                            <td><b>{nombreConTratamiento(c.nombre, buscarTratamiento(c.tratamiento, tratamientos))}</b><div className="note">{c.cargo}</div></td>
                            <td>{c.es_gerente ? <Pill estado="ok">Gerente</Pill> : ROLES_COMPRA[c.rol_compra]}</td>
                            <td>{c.correo ? <a href={`mailto:${c.correo}`}>{c.correo}</a> : "—"}</td>
                            <td>{c.telefono ? <a href={`tel:${c.telefono.replace(/\s/g, "")}`}>{c.telefono}</a> : "—"}</td>
                            <td><button type="button" className="small" onClick={() => setContacto(c)}>Editar</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  </>
                )}
              </Paginada>
            ) : (
              <p className="empty">Sin contactos.</p>
            )}
          </Panel>
          <Panel titulo={`Oportunidades (${os.length})`} color="fact">
            {os.length ? (
              <Paginada filas={os}>
                {(visibles) => (
                  <>
                  <ul className="tasks">
                    {visibles.map((o) => {
                      const et = etapaDe(o.etapa);
                      return (
                        <li key={o.id}>
                          <div className="tt">
                            <b><Link to={`/oportunidades/${o.id}`}>{o.titulo}</Link></b>
                            <div className="meta">
                              <span className="pill" style={{ color: et.color, borderColor: et.color }}>{et.nombre}</span>
                              <span className="money">{cop(o.valor_mensual)}/mes</span>
                              <span>{nombre(o.responsable_id)}</span>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  </>
                )}
              </Paginada>
            ) : (
              <p className="empty">Sin oportunidades.</p>
            )}
          </Panel>
        </div>
        <div className="stack">
          <Panel titulo="Datos de la entidad">
            <dl className="facts">
              <dt>NIT</dt><dd>{nitLegible(e.nit) || "—"}</dd>
              <dt>Ubicación</dt><dd>{ubicacion(e.ciudad, e.departamento) || "—"}</dd>
              <dt>Sedes</dt><dd>{e.sedes}</dd>
              <dt>Camas</dt><dd>{e.camas ?? "—"}</dd>
              <dt>Origen</dt><dd>{ORIGENES[e.origen] ?? "—"}</dd>
              <dt>Responsable</dt><dd>{nombre(e.responsable_id)}</dd>
              <dt>Último contacto</dt><dd>{e.ultimo_contacto ? `${fecha(e.ultimo_contacto)} (hace ${diasDesde(e.ultimo_contacto)} días)` : "Sin actividades registradas"}</dd>
              <dt>Creada</dt><dd>{fecha(e.creado_en)}</dd>
            </dl>
            <h4 className="facts-titulo">Momento de compra</h4>
            <dl className="facts">
              <dt>Sistema</dt><dd>{[e.sistema_informacion, e.sistema_version].filter(Boolean).join(" · ") || "—"}</dd>
              <dt>Informes hoy</dt><dd>{INFORMES_ACTUALES[e.informes_actuales] ?? "—"}</dd>
              <dt>Contrato vence</dt><dd>{e.informes_vencen ? <>{fecha(e.informes_vencen)}<Faltan iso={e.informes_vencen} /></> : "—"}</dd>
              <dt>Presupuesto</dt><dd>{e.mes_presupuesto ? <>{MESES[e.mes_presupuesto - 1]}<Faltan iso={proximoPresupuesto(e.mes_presupuesto)} /></> : "—"}</dd>
            </dl>
            {e.notas && <p className="note" style={{ whiteSpace: "pre-wrap" }}>{e.notas}</p>}
          </Panel>
          <Panel titulo="Tareas pendientes" color="teal" accion={<button type="button" onClick={() => setNuevaTarea(true)}>Nueva tarea</button>}>
            <TaskList tareas={(tareas.data as Tarea[] | null) ?? []} onCambio={tareas.reload} vacio="Sin tareas pendientes." />
          </Panel>
          {puede("eliminar") && (
            <button type="button" className="ghost danger" style={{ alignSelf: "flex-start" }} onClick={eliminar}>Eliminar entidad</button>
          )}
        </div>
      </div>
      <EntidadForm abierto={editar} entidad={e} onCerrar={() => setEditar(false)} onGuardado={() => { setEditar(false); ent.reload(); }} />
      <ContactoForm
        abierto={contacto !== null}
        entidadId={e.id}
        contacto={contacto === "nuevo" ? null : contacto}
        onCerrar={() => setContacto(null)}
        onGuardado={() => { setContacto(null); contactos.reload(); }}
      />
      <OportunidadForm abierto={nuevaOp} entidadId={e.id} onCerrar={() => setNuevaOp(false)} onGuardado={(o) => { setNuevaOp(false); nav(`/oportunidades/${o.id}`); }} />
      <TareaForm abierto={nuevaTarea} entidadId={e.id} onCerrar={() => setNuevaTarea(false)} onGuardado={() => { setNuevaTarea(false); tareas.reload(); }} />
    </>
  );
}

/** «faltan N días» en rojo si quedan 90 días o menos. */
function Faltan({ iso }: { iso: string | null }) {
  if (!iso) return null;
  const d = Math.round((new Date(iso + "T12:00:00").getTime() - new Date(hoy() + "T12:00:00").getTime()) / 86400000);
  if (d < 0) return <span className="note"> · ya pasó</span>;
  return <span className={d <= 90 ? "txt-alerta" : "note"}> · faltan {d} días</span>;
}
