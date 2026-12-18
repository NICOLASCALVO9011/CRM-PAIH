import { useState } from "react";
import { Paginada } from "../components/Paginacion";
import { Link, useNavigate, useParams } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { SemaforoSalud } from "../components/Semaforo";
import { CorreoForm } from "../components/CorreoForm";
import { WhatsAppForm } from "../components/WhatsAppForm";
import { CANALES, MOTIVOS_PERDIDA, RESULTADOS, cop, diasDesde, etapa as etapaDe, etapaFinal, fecha, fechaHora, hoy } from "../lib/format";
import type { Contacto, Evento, FilaSalud, Oportunidad, Propuesta, Tarea } from "../lib/types";
import { Cargando, ErrorBox, Panel } from "../components/ui";
import { CorregirEtapaForm, OportunidadForm, TareaForm } from "../components/forms";
import { TaskList } from "../components/TaskList";
import { PropuestaAcciones } from "../components/PropuestaAcciones";
import { ActividadForm } from "../components/ActividadForm";
import { GuiaPanel } from "../components/GuiaPanel";
import { ComitePanel } from "../components/ComitePanel";
import { MarcarPago } from "../components/MarcarPago";
import { usePuedeVerComisiones } from "../lib/comisiones";
import { AsistentePanel } from "../components/AsistentePanel";
import { buscarTratamiento, nombreConTratamiento, useTratamientos } from "../lib/tratamientos";
import { CalificacionPanel } from "../components/CalificacionPanel";
import type { CorreoIA } from "../lib/asistente";
import { useConfirmar } from "../components/Confirmar";
import { useRegistrarConsulta } from "../lib/registro";

export default function OportunidadPage() {
  const { confirmar, avisar } = useConfirmar();
  const tratamientos = useTratamientos();
  const { id = "" } = useParams();
  const nav = useNavigate();
  const { nombre, puedeAprobar, puede } = useSession();
  const verComisiones = usePuedeVerComisiones();
  const [editar, setEditar] = useState(false);
  const [corregir, setCorregir] = useState(false);
  const [nuevaTarea, setNuevaTarea] = useState(false);
  const [actividad, setActividad] = useState(false);
  const [correo, setCorreo] = useState(false);
  const [whatsapp, setWhatsapp] = useState(false);
  const [inicialActividad, setInicialActividad] = useState<{ canal: "correo" | "whatsapp"; detalle: string; contactoId: string | null } | null>(null);
  const [nota, setNota] = useState("");
  const [tareaSugerida, setTareaSugerida] = useState<Pick<Tarea, "titulo" | "tipo" | "vence"> | null>(null);
  const [borradorIA, setBorradorIA] = useState<CorreoIA | null>(null);
  const [error, setError] = useState("");

  const op = useQuery(() => supabase.from("oportunidades").select("*, entidades(id,nombre,ciudad)").eq("id", id).maybeSingle(), [id]);
  const o = op.data as Oportunidad | null;
  useRegistrarConsulta("oportunidad", id, o ? `${o.titulo}${o.entidades?.nombre ? ` · ${o.entidades.nombre}` : ""}` : undefined);
  const props = useQuery(() => supabase.from("propuestas").select("*").eq("oportunidad_id", id).order("creado_en", { ascending: false }), [id]);
  const tareas = useQuery(() => supabase.from("tareas").select("*").eq("oportunidad_id", id).order("hecha").order("vence"), [id]);
  const eventos = useQuery(() => supabase.from("eventos").select("*, contactos(nombre,cargo)").eq("oportunidad_id", id).order("creado_en", { ascending: false }).limit(50), [id]);
  // El semáforo se recalcula cuando cambian las tareas o el historial.
  const salud = useQuery(() => supabase.from("salud_oportunidades").select("*").eq("oportunidad_id", id).maybeSingle(), [id, tareas.data, eventos.data, op.data]);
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
    if (!o || !(await confirmar({ titulo: "Eliminar oportunidad", mensaje: `¿Eliminar la oportunidad «${o.titulo}» con sus tareas e historial?`, textoAceptar: "Eliminar", peligro: true }))) return;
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
  const ts = (tareas.data as Tarea[] | null) ?? [];
  const sinProximoPaso = !etapaFinal(o.etapa) && !!tareas.data && !ts.some((t) => !t.hecha);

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
          <button type="button" className="navy" onClick={() => { setInicialActividad(null); setActividad(true); }}>Registrar actividad</button>
          <button type="button" className="btn" onClick={() => { setBorradorIA(null); setCorreo(true); }}>Escribir correo</button>
          {puede("whatsapp") && <button type="button" className="btn" onClick={() => setWhatsapp(true)}>WhatsApp</button>}
          <button type="button" onClick={() => setEditar(true)}>Editar</button>
          {o.etapa === "perdida" && (
            <button
              type="button"
              title="Abre una oportunidad nueva en Prospecto con un primer paso para hoy; esta queda como historia"
              onClick={async () => {
                if (!(await confirmar({ titulo: "Reactivar oportunidad", mensaje: `¿Reactivar «${o.titulo}»? Se crea una oportunidad nueva en Prospecto con la tarea de retomar contacto hoy.`, textoAceptar: "Reactivar" }))) return;
                setError("");
                const { data, error } = await supabase.rpc("reactivar_oportunidad", { p_oportunidad: o.id });
                if (error) return setError(errorText(error));
                nav(`/oportunidades/${data as string}`);
              }}
            >
              Reactivar
            </button>
          )}
          {o.etapa === "ganada" && (
            <button
              type="button"
              title="Abre una oportunidad para ofrecer a este cliente los módulos en «Opción de compra»"
              onClick={async () => {
                if (!(await confirmar({ titulo: "Ofrecer ampliación", mensaje: "¿Abrir una oportunidad para ofrecer los módulos opcionales a este cliente?", textoAceptar: "Abrir oportunidad" }))) return;
                setError("");
                const { data, error } = await supabase.rpc("ofrecer_ampliacion", { p_oportunidad: o.id });
                if (error) return setError(errorText(error));
                nav(`/oportunidades/${data as string}`);
              }}
            >
              Ofrecer módulos
            </button>
          )}
          {puedeAprobar && (
            <button type="button" onClick={() => setCorregir(true)} title="Devolver o reabrir la oportunidad, con motivo">
              {o.etapa === "ganada" || o.etapa === "perdida" ? "Reabrir" : "Corregir etapa"}
            </button>
          )}
          <Link className="btn primary" to={`/oportunidades/${o.id}/cotizar`}>Nueva propuesta en el cotizador</Link>
        </div>
      </div>
      <ErrorBox error={error} />
      {sinProximoPaso && (
        <div className="warnbox" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, marginBottom: 12 }}>
          <span style={{ flex: 1 }}>Esta oportunidad no tiene próximo paso. Agende una tarea para que no se enfríe.</span>
          <button type="button" onClick={() => { setTareaSugerida(null); setNuevaTarea(true); }}>Agendar próximo paso</button>
        </div>
      )}

      <div className="grid2">
        <div className="stack">
          <Panel titulo={`Propuestas (${lp.length})`} color="fact">
            <ErrorBox error={props.error} reintentar={props.reload} />
            {hayPendiente && <div className="warnbox">Hay una propuesta esperando la aprobación del gerente comercial.</div>}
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

          <Panel titulo="Tareas de seguimiento" color="teal" accion={<button type="button" onClick={() => { setTareaSugerida(null); setNuevaTarea(true); }}>Nueva tarea</button>}>
            <TaskList tareas={ts} onCambio={() => { tareas.reload(); eventos.reload(); }} mostrarContexto={false} vacio="Sin tareas. Agende la próxima acción para no perder el hilo." />
          </Panel>
        </div>

        <div className="stack">
          <SemaforoSalud s={salud.data as FilaSalud | null} />
          <CalificacionPanel key={o.id} oportunidad={o} />
          <AsistentePanel
            key={o.id}
            oportunidadId={o.id}
            onCrearTarea={(p) => { setTareaSugerida({ titulo: p.titulo.slice(0, 200), tipo: p.tipo, vence: p.vence }); setNuevaTarea(true); }}
            onUsarCorreo={(c) => { setBorradorIA(c); setCorreo(true); }}
          />
          <GuiaPanel oportunidad={o} onCambio={(criterios_ok) => (op.setData as (v: unknown) => void)({ ...o, criterios_ok })} />
          <ComitePanel key={o.id + (eventos.data ? String((eventos.data as Evento[]).length) : "")} oportunidad={o} />
          <Panel titulo="Datos">
            <dl className="facts">
              <dt>Entidad</dt>
              <dd><Link to={`/entidades/${o.entidad_id}`}>{o.entidades?.nombre}</Link>{o.entidades?.ciudad ? ` · ${o.entidades.ciudad}` : ""}</dd>
              <dt>Gerente</dt>
              <dd>{gerente ? `${nombreConTratamiento(gerente.nombre, buscarTratamiento(gerente.tratamiento, tratamientos))}${gerente.cargo ? ", " + gerente.cargo : ""}` : <Link to={`/entidades/${o.entidad_id}`}>Agregar gerente</Link>}</dd>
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
                  {o.competidor && (
                    <>
                      <dt>Competidor</dt>
                      <dd>{o.competidor}</dd>
                    </>
                  )}
                  {o.comentario_perdida && (
                    <>
                      <dt>Qué pasó</dt>
                      <dd>{o.comentario_perdida}</dd>
                    </>
                  )}
                  <dt>Volver a intentar</dt>
                  <dd>{o.reactivar_en ? fecha(o.reactivar_en) : "No agendado"}</dd>
                </>
              )}
              {o.reactivada_desde && (
                <>
                  <dt>Origen</dt>
                  <dd>
                    <Link to={`/oportunidades/${o.reactivada_desde}`}>Reactivada de una oportunidad perdida</Link>
                  </dd>
                </>
              )}
              {o.etapa === "ganada" && o.inicio_servicio && (
                <>
                  <dt>Inicio del servicio</dt>
                  <dd>{fecha(o.inicio_servicio)}</dd>
                  <dt>Renovación anual</dt>
                  <dd>
                    {fecha(o.renovacion)}
                    {o.renovacion && <span className="note"> · {diasHasta(o.renovacion)}</span>}
                  </dd>
                  <dt>Pago del cliente</dt>
                  <dd>
                    {o.pago_recibido ? fecha(o.pago_recibido) : <span className="note">{verComisiones ? "Sin marcar · la comisión espera el pago" : "Sin marcar"}</span>}
                    {verComisiones && !o.pago_recibido && (
                      <div style={{ marginTop: 4 }}>
                        <MarcarPago entidad={o.entidades?.nombre ?? o.titulo} onMarcar={async (dia) => {
                          const { error } = await supabase.from("oportunidades").update({ pago_recibido: dia }).eq("id", o.id);
                          if (error) await avisar("No se marcó el pago: " + errorText(error), "Pago");
                          op.reload();
                        }} />
                      </div>
                    )}
                  </dd>
                </>
              )}
              {o.tipo && o.tipo !== "nueva" && (
                <>
                  <dt>Tipo</dt>
                  <dd>
                    {o.tipo === "renovacion" ? "Renovación anual" : "Módulos opcionales"}
                    {o.origen_id && <> · <Link to={`/oportunidades/${o.origen_id}`}>ver el contrato original</Link></>}
                  </dd>
                </>
              )}
              <dt>Creada</dt>
              <dd>{fecha(o.creado_en)}</dd>
            </dl>
          </Panel>

          <Panel titulo="Historial y notas" color="adm" accion={<button type="button" onClick={() => { setInicialActividad(null); setActividad(true); }}>Registrar actividad</button>}>
            <div className="row">
              <label className="grow">
                Nueva nota
                <textarea value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Qué se habló, acuerdos, objeciones…" style={{ minHeight: 56 }} />
              </label>
              <button type="button" onClick={agregarNota} disabled={!nota.trim()}>Agregar nota</button>
            </div>
            <Paginada filas={((eventos.data as Evento[] | null) ?? [])}>
              {(visibles) => (
                <>
                <ul className="timeline">
                  {visibles.map((e) => (
                    <li key={e.id} className={e.tipo} style={e.tipo === "actividad" && e.resultado ? { ["--c" as string]: RESULTADOS[e.resultado].color } : undefined}>
                      {e.tipo === "actividad" && (
                        <span className="act">
                          {e.canal ? CANALES[e.canal] : "Actividad"}
                          {e.contactos ? " con " + e.contactos.nombre : ""}
                          {e.resultado && <span> · {RESULTADOS[e.resultado].nombre}</span>}
                        </span>
                      )}
                      {e.detalle}
                      <small>
                        {fechaHora(e.creado_en)} · {nombre(e.autor_id)}
                      </small>
                    </li>
                  ))}
                </ul>
                </>
              )}
            </Paginada>
          </Panel>
          {puede("eliminar") && (
            <button type="button" className="ghost danger" style={{ alignSelf: "flex-start" }} onClick={eliminar}>Eliminar oportunidad</button>
          )}
        </div>
      </div>

      <CorregirEtapaForm abierto={corregir} oportunidad={o} onCerrar={() => setCorregir(false)} onGuardado={() => { setCorregir(false); recargarTodo(); }} />
      <OportunidadForm abierto={editar} oportunidad={o} onCerrar={() => setEditar(false)} onGuardado={() => { setEditar(false); recargarTodo(); }} />
      <CorreoForm
        abierto={correo}
        oportunidad={o}
        borrador={borradorIA}
        onCerrar={() => setCorreo(false)}
        onEnviado={(r) => {
          setCorreo(false);
          setInicialActividad({ canal: "correo", detalle: `Correo «${r.asunto}»${r.para ? " a " + r.para : ""}.`, contactoId: r.contactoId });
          setActividad(true);
        }}
      />
      <WhatsAppForm
        abierto={whatsapp}
        entidadId={o.entidad_id}
        oportunidadId={o.id}
        oportunidadValor={o.valor_mensual}
        onCerrar={() => setWhatsapp(false)}
        onEnviado={(r) => {
          setWhatsapp(false);
          setInicialActividad({ canal: "whatsapp", detalle: `WhatsApp «${r.plantilla}»: ${r.texto}`, contactoId: r.contactoId });
          setActividad(true);
        }}
      />
      <ActividadForm abierto={actividad} oportunidadId={o.id} inicial={inicialActividad} onCerrar={() => setActividad(false)} onGuardado={() => { setActividad(false); tareas.reload(); eventos.reload(); }} />
      <TareaForm abierto={nuevaTarea} sugerida={tareaSugerida} oportunidadId={o.id} entidadId={o.entidad_id} onCerrar={() => setNuevaTarea(false)} onGuardado={() => { setNuevaTarea(false); tareas.reload(); }} />
    </>
  );
}

/** «en 45 días», «hoy» o «hace 3 días». */
function diasHasta(iso: string) {
  const d = Math.round((new Date(iso + "T12:00:00").getTime() - new Date(hoy() + "T12:00:00").getTime()) / 86400000);
  return d === 0 ? "hoy" : d > 0 ? `en ${d} días` : `hace ${-d} días`;
}
