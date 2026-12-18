import { useEffect, useMemo, useState } from "react";
import { Paginada, usePaginacion } from "../components/Paginacion";
import { Link, Navigate, useParams } from "react-router-dom";
import { errorText, supabase } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { useSession } from "../lib/session";
import { fecha, fechaHora } from "../lib/format";
import { DEPARTAMENTOS } from "../lib/divipola";
import {
  CLASES,
  DIAS,
  ESTADOS,
  ESTADO_CORRIDA,
  MODELOS_AGENTE,
  NATURALEZAS_AGENTE,
  USA_SISTEMA,
  enlaceCorreo,
  horaTexto,
  nombraSistema,
  pedirAgente,
  usd,
  type Clase,
  type ConfigAgente,
  type Corrida,
  type EstadoAgente,
  type Prospecto,
} from "../lib/agente";
import { Cargando, ErrorBox, Interruptor, Modal, Panel, Pill } from "../components/ui";
import { Ayuda } from "../components/Ayuda";
import { NumeroInput } from "../components/NumeroInput";
import { reconocerTratamiento, useTratamientos } from "../lib/tratamientos";

type Seccion = "prospectos" | "corridas" | "configuracion";

/**
 * Módulo «Agente»: el agente comercial con IA. Cada sección es una opción del menú del módulo (src/lib/modulos.ts):
 * /agente/prospectos (bandeja de aprobación), /agente/corridas (historial y costo) y /agente/configuracion (gerencia).
 */
export default function Agente() {
  const { puede, puedeAprobar } = useSession();
  const { seccion } = useParams();
  const disponibles: { id: Seccion; titulo: string }[] = [
    ...(puede("agente") ? [{ id: "prospectos" as const, titulo: "Prospectos" }, { id: "corridas" as const, titulo: "Corridas" }] : []),
    ...(puedeAprobar ? [{ id: "configuracion" as const, titulo: "Configuración del agente" }] : []),
  ];
  const estado = useQuery(() => (disponibles.length ? supabase.rpc("agente_estado") : Promise.resolve({ data: null, error: null })), [disponibles.length]);
  if (!disponibles.length)
    return (
      <Panel titulo="Sin acceso">
        <p>Su rol no tiene el agente comercial. Si lo necesita, pídale al administrador que lo active en Seguridad › Roles y permisos.</p>
      </Panel>
    );
  const activa = disponibles.find((p) => p.id === seccion);
  if (!activa) return <Navigate to={`/agente/${disponibles[0].id}`} replace />;
  const e = estado.data as EstadoAgente | null;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs">Agente comercial</div>
          <h1>{activa.titulo}</h1>
        </div>
      </div>
      {estado.error && <ErrorBox error={/agente_estado|function/.test(estado.error) ? "Falta aplicar la migración 20270420000000_agente_comercial.sql." : estado.error} reintentar={estado.reload} />}
      {e && puede("agente") && <Resumen e={e} recargar={estado.reload} />}
      {activa.id === "prospectos" && <Bandeja recargarEstado={estado.reload} />}
      {activa.id === "corridas" && <Corridas />}
      {activa.id === "configuracion" && <ConfigAgentePanel recargarEstado={estado.reload} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Resumen y botones «Ejecutar ahora» / «Revisar resultados»
// ---------------------------------------------------------------------------
function Resumen({ e, recargar }: { e: EstadoAgente; recargar: () => void }) {
  const [ocupado, setOcupado] = useState<"" | "iniciar" | "revisar">("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const correr = async (accion: "iniciar" | "revisar") => {
    setOcupado(accion);
    setMsg("");
    setError("");
    try {
      const r = await pedirAgente(accion);
      const partes = [
        r.recogidos ? `${r.recogidos} prospectos investigados llegaron a la bandeja.` : "",
        r.enviados ? `Se enviaron ${r.enviados} prospectos a investigar. Los resultados suelen llegar en menos de una hora.` : "",
        r.mensaje ?? "",
        accion === "revisar" && !r.recogidos ? (r.en_proceso ? "La IA todavía está investigando. Revise más tarde." : "No hay resultados nuevos.") : "",
      ].filter(Boolean);
      setMsg(partes.join(" "));
      recargar();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setOcupado("");
    }
  };
  return (
    <section className="panel">
      <div className="body">
        <div className="kpis">
          <div className="kpi"><span>Por revisar</span><b>{e.por_revisar}</b><small>prospectos con investigación</small></div>
          <div className="kpi"><span>Investigados este mes</span><b>{e.usados_mes}</b><small>cuenta para el tope mensual</small></div>
          <div className="kpi"><span>Costo de IA del mes</span><b>{usd(e.costo_mes)}</b><small>real, según lo que cobró la IA</small></div>
          <div className="kpi">
            <span>Próxima corrida</span>
            <b>{e.proxima ? fechaHora(e.proxima) : "—"}</b>
            <small>{e.proxima ? "programada" : "apagado o sin días elegidos"}</small>
          </div>
        </div>
        {e.en_curso && (
          <p className="okbox" style={{ marginTop: 10 }}>
            Hay una corrida en curso desde {fechaHora(e.en_curso.creado_en)}: la IA investiga {e.en_curso.candidatos} prospectos. Los resultados llegan solos; también puede pulsar «Revisar resultados».
          </p>
        )}
        {e.reps === 0 && (
          <p className="warnbox" style={{ marginTop: 10 }}>
            El agente busca en el REPS y todavía no hay prestadores cargados. Cárguelos en <Link to="/entidades/reps">Entidades › REPS</Link>.
          </p>
        )}
        <div className="toolbar" style={{ marginTop: 10 }}>
          <button type="button" className="primary" disabled={!!ocupado || !!e.en_curso} onClick={() => correr("iniciar")}>
            {ocupado === "iniciar" ? "Enviando…" : "Ejecutar ahora"}
          </button>
          <button type="button" disabled={!!ocupado} onClick={() => correr("revisar")}>
            {ocupado === "revisar" ? "Revisando…" : "Revisar resultados"}
          </button>
          <Ayuda id="agente.ejecutar" />
        </div>
        {msg && <p className="okbox" role="status" style={{ marginTop: 8 }}>{msg}</p>}
        {error && <div className="error" role="alert" style={{ marginTop: 8 }}>{error}</div>}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Bandeja de prospectos
// ---------------------------------------------------------------------------
type Filtro = "investigado" | "aprobado" | "descartado" | "error";
const FILTROS: { id: Filtro; titulo: string; estados: Prospecto["estado"][] }[] = [
  { id: "investigado", titulo: "Por revisar", estados: ["investigado"] },
  { id: "aprobado", titulo: "Aprobados", estados: ["aprobado"] },
  { id: "descartado", titulo: "Descartados", estados: ["descartado"] },
  { id: "error", titulo: "Con error o en cola", estados: ["error", "reintentar", "en_cola"] },
];

function Bandeja({ recargarEstado }: { recargarEstado: () => void }) {
  const [filtro, setFiltro] = useState<Filtro>("investigado");
  const [clase, setClase] = useState<"" | Clase>("");
  const [elegido, setElegido] = useState<string | null>(null);
  const q = useQuery(
    () =>
      supabase
        .from("agente_prospectos")
        .select("*")
        .in("estado", FILTROS.find((f) => f.id === filtro)!.estados)
        .order("puntaje", { ascending: false, nullsFirst: false })
        .order("creado_en", { ascending: false })
        .limit(300),
    [filtro],
  );
  const config = useQuery(() => supabase.from("agente_config").select("sistema_objetivo,responsable_id").eq("id", 1).maybeSingle(), []);
  const lista = useMemo(() => ((q.data ?? []) as Prospecto[]).filter((p) => !clase || p.clasificacion === clase), [q.data, clase]);
  const actual = lista.find((p) => p.id === elegido) ?? null;
  useEffect(() => {
    if (lista.length && !lista.some((p) => p.id === elegido)) setElegido(lista[0].id);
  }, [lista, elegido]);
  const recargar = () => {
    q.reload();
    recargarEstado();
  };

  return (
    <div className="grid2 agente">
      <Panel
        titulo="Prospectos"
        color="teal"
        accion={
          <select value={clase} onChange={(e) => setClase(e.target.value as "" | Clase)} aria-label="Clasificación" style={{ width: "auto" }}>
            <option value="">Todas las clases</option>
            {(Object.keys(CLASES) as Clase[]).map((c) => <option key={c} value={c}>{CLASES[c].nombre}</option>)}
          </select>
        }
      >
        <div className="subtabs" role="tablist" aria-label="Estado">
          {FILTROS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={f.id === filtro} className={f.id === filtro ? "activa" : ""} onClick={() => setFiltro(f.id)}>
              {f.titulo}
            </button>
          ))}
        </div>
        <ErrorBox error={q.error} reintentar={q.reload} />
        {q.loading && !q.data ? <Cargando /> : !lista.length ? (
          <p className="empty">
            {filtro === "investigado" ? "No hay prospectos por revisar. Pulse «Ejecutar ahora» o espere la próxima corrida." : "No hay prospectos en esta lista."}
          </p>
        ) : (
          <Paginada filas={lista}>
            {(visibles) => (
              <>
              <ul className="agente-lista">
                {visibles.map((p) => (
                  <li key={p.id}>
                    <button type="button" className={p.id === elegido ? "activa" : ""} onClick={() => setElegido(p.id)} aria-pressed={p.id === elegido}>
                      <span className={"agente-clase clase-" + (p.clasificacion ?? "x")} aria-label={p.clasificacion ? `Clase ${p.clasificacion}` : "Sin clase"}>
                        {p.clasificacion ?? "·"}
                      </span>
                      <span className="agente-item">
                        <b>{p.nombre}</b>
                        <small>
                          {p.municipio}, {p.departamento}
                          {p.camas ? ` · ${p.camas} camas` : ""}
                          {p.complejidad ? ` · ${p.complejidad.toLowerCase()}` : ""}
                        </small>
                      </span>
                      <span className="num">{p.puntaje ?? p.puntaje_reglas}</span>
                    </button>
                  </li>
                ))}
              </ul>
              </>
            )}
          </Paginada>
        )}
      </Panel>
      {actual ? (
        <Detalle
          key={actual.id}
          p={actual}
          sistema={(config.data as { sistema_objetivo?: string } | null)?.sistema_objetivo ?? ""}
          alCambiar={recargar}
        />
      ) : (
        <Panel titulo="Detalle"><p className="empty">Elija un prospecto para ver su investigación.</p></Panel>
      )}
    </div>
  );
}

function Lista({ titulo, items }: { titulo: string; items: string[] }) {
  if (!items?.length) return null;
  return (
    <>
      <h4 className="agente-sub">{titulo}</h4>
      <ul className="agente-puntos">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </>
  );
}

function Detalle({ p, sistema, alCambiar }: { p: Prospecto; sistema: string; alCambiar: () => void }) {
  const inv = p.investigacion;
  const [asunto, setAsunto] = useState(p.correo?.asunto ?? "");
  const [cuerpo, setCuerpo] = useState(p.correo?.cuerpo ?? "");
  const [nombre, setNombre] = useState(p.correo?.destinatario || inv?.contacto?.nombre || String(p.datos_reps?.gerente ?? ""));
  const [cargo, setCargo] = useState(p.correo?.cargo || inv?.contacto?.cargo || (p.datos_reps?.gerente ? "Gerente" : ""));
  const [correo, setCorreo] = useState(p.correo?.correo || inv?.contacto?.correo || String(p.datos_reps?.correo ?? ""));
  const tratamientos = useTratamientos();
  const tratamientoIA = p.correo?.tratamiento ?? inv?.contacto?.tratamiento ?? "";
  const [tratamiento, setTratamiento] = useState(tratamientoIA);
  // La IA escribe el título completo («Doctora»); si coincide con la lista de Configuración se usa ese, tal cual.
  useEffect(() => {
    if (tratamientoIA && tratamientos.length) setTratamiento((t) => (t === tratamientoIA ? reconocerTratamiento(t, tratamientos) ?? "" : t));
  }, [tratamientoIA, tratamientos]);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [descartando, setDescartando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const nombra = nombraSistema(`${asunto} ${cuerpo}`, sistema);

  const accion = async (fn: () => PromiseLike<{ error: unknown }>, exito: string) => {
    setOcupado(true);
    setError("");
    setMsg("");
    const { error } = await fn();
    setOcupado(false);
    if (error) return setError(errorText(error));
    setMsg(exito);
    alCambiar();
  };
  const aprobar = () =>
    accion(
      () => supabase.rpc("agente_aprobar", {
        p_prospecto: p.id, p_asunto: asunto, p_cuerpo: cuerpo, p_contacto_nombre: nombre, p_contacto_cargo: cargo, p_contacto_correo: correo,
        p_contacto_tratamiento: tratamiento,
      }),
      "Aprobado: se crearon la entidad, el contacto, la oportunidad y la tarea de enviar el correo.",
    );
  const descartar = async () => {
    await accion(() => supabase.rpc("agente_descartar", { p_prospecto: p.id, p_motivo: motivo }), "Descartado. No se volverá a proponer.");
    setDescartando(false);
  };

  return (
    <Panel
      titulo={
        <>
          {p.nombre}{" "}
          {p.clasificacion && <Pill estado={CLASES[p.clasificacion].pill}>{CLASES[p.clasificacion].nombre}</Pill>}
        </>
      }
      color="adm"
    >
      <dl className="facts">
        <dt>Estado</dt><dd>{ESTADOS[p.estado]}{p.revisado_en ? ` · ${fecha(p.revisado_en)}` : ""}</dd>
        <dt>Ubicación</dt><dd>{p.municipio}, {p.departamento}</dd>
        <dt>Tamaño</dt><dd>{[p.camas ? `${p.camas} camas` : "", p.complejidad && `complejidad ${p.complejidad.toLowerCase()}`, NATURALEZAS_AGENTE[p.naturaleza] ?? ""].filter(Boolean).join(" · ") || "—"}</dd>
        <dt>Puntaje <Ayuda id="agente.puntaje" /></dt>
        <dd>
          {p.puntaje ?? "—"} de 100 · reglas {p.puntaje_reglas}{p.puntaje_ia !== null ? ` · IA ${p.puntaje_ia}` : ""}
          {p.razones_reglas?.length ? <small className="note"> ({p.razones_reglas.join(", ")})</small> : null}
        </dd>
        {inv?.sitio_web && <><dt>Sitio web</dt><dd><a href={inv.sitio_web} target="_blank" rel="noopener noreferrer">{inv.sitio_web}</a></dd></>}
        {inv && sistema && <><dt>Usa {sistema}</dt><dd>{USA_SISTEMA[inv.usa_sistema_objetivo]} <small className="note">(uso interno)</small></dd></>}
        {inv?.sistema_actual && <><dt>Sistema actual</dt><dd>{inv.sistema_actual} <small className="note">(uso interno)</small></dd></>}
        <dt>Costo de IA</dt><dd>{usd(p.costo_usd)} · {p.busquedas} búsquedas</dd>
      </dl>

      {p.estado === "error" && <p className="warnbox">No se pudo investigar: {p.error || "error"}. Entra de nuevo en la próxima corrida (hasta 3 intentos).</p>}
      {p.estado === "descartado" && <p className="note">Motivo del descarte: {p.motivo_descarte}</p>}

      {inv && (
        <>
          <h4 className="agente-sub">Resumen</h4>
          <p>{inv.resumen}</p>
          <Lista titulo="Necesidades probables" items={inv.necesidades} />
          <Lista titulo="Señales a favor" items={inv.senales_a_favor} />
          <Lista titulo="Señales en contra o dudas" items={inv.senales_en_contra} />
          {inv.siguiente_paso && <p className="okbox"><b>Siguiente paso sugerido:</b> {inv.siguiente_paso}</p>}
          {!!inv.fuentes?.length && (
            <>
              <h4 className="agente-sub">Fuentes</h4>
              <ul className="agente-puntos">
                {inv.fuentes.map((f, i) => (
                  <li key={i}><a href={f.url} target="_blank" rel="noopener noreferrer">{f.titulo || f.url}</a></li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      {p.estado === "investigado" && (
        <div className="stack agente-correo">
          <h4 className="agente-sub">Correo para aprobar <Ayuda id="agente.correo" /></h4>
          <div className="row">
            <label>Tratamiento
              <select value={tratamiento} onChange={(e) => setTratamiento(e.target.value)}>
                <option value="">Ninguno</option>
                {tratamientos.map((t) => <option key={t.titulo} value={t.titulo}>{t.titulo} ({t.abrev})</option>)}
                {tratamiento && !tratamientos.some((t) => t.titulo === tratamiento) && <option value={tratamiento}>{tratamiento}</option>}
              </select>
            </label>
            <label>Para (nombre)<input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={150} /></label>
            <label>Cargo<input value={cargo} onChange={(e) => setCargo(e.target.value)} maxLength={150} /></label>
            <label>Correo<input type="email" value={correo} onChange={(e) => setCorreo(e.target.value)} maxLength={254} /></label>
          </div>
          <label>Asunto<input value={asunto} onChange={(e) => setAsunto(e.target.value)} maxLength={200} /></label>
          <label>Texto<textarea rows={10} value={cuerpo} onChange={(e) => setCuerpo(e.target.value)} maxLength={4000} /></label>
          {(nombra || p.alerta) && (
            <p className="warnbox" role="alert">
              {nombra ? "El correo nombra el software de gestión de la entidad. Quítelo antes de aprobar: a los clientes nunca se les nombra." : p.alerta}
            </p>
          )}
          <div className="toolbar">
            <button type="button" className="primary" disabled={ocupado || nombra} onClick={aprobar}>Aprobar y registrar en el CRM</button>
            <button type="button" disabled={ocupado} onClick={() => setDescartando(true)}>Descartar</button>
          </div>
        </div>
      )}

      {p.estado === "aprobado" && p.correo && (
        <div className="stack agente-correo">
          <h4 className="agente-sub">Correo aprobado</h4>
          <p className="note">Para: {p.correo.destinatario || "—"}{p.correo.correo ? ` <${p.correo.correo}>` : ""}</p>
          <p><b>{p.correo.asunto}</b></p>
          <p style={{ whiteSpace: "pre-wrap" }}>{p.correo.cuerpo}</p>
          <div className="toolbar">
            <a className="btn primary" href={enlaceCorreo(p.correo)}>Abrir en mi correo</a>
            {p.correo_enviado_en ? (
              <span className="note">Enviado el {fechaHora(p.correo_enviado_en)}</span>
            ) : (
              <button type="button" disabled={ocupado} onClick={() => accion(() => supabase.rpc("agente_marcar_enviado", { p_prospecto: p.id }), "Listo: quedó en el historial y se cerró la tarea.")}>
                Ya lo envié
              </button>
            )}
            {p.oportunidad_id && <Link to={`/oportunidades/${p.oportunidad_id}`}>Ver la oportunidad</Link>}
          </div>
        </div>
      )}

      {(p.estado === "error" || p.estado === "descartado") && (
        <div className="toolbar">
          <button type="button" disabled={ocupado} onClick={() => accion(() => supabase.rpc("agente_reintentar", { p_prospecto: p.id }), "Entrará en la próxima corrida.")}>
            Investigar de nuevo
          </button>
          {p.estado === "error" && <button type="button" disabled={ocupado} onClick={() => setDescartando(true)}>Descartar</button>}
        </div>
      )}

      {msg && <p className="okbox" role="status">{msg}</p>}
      {error && <div className="error" role="alert">{error}</div>}

      <Modal titulo="Descartar prospecto" abierto={descartando} onCerrar={() => setDescartando(false)} onEnviar={descartar} textoEnviar="Descartar" ocupado={ocupado}>
        <p className="note">No se volverá a proponer, salvo que alguien pulse «Investigar de nuevo».</p>
        <label>
          Motivo
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={300} placeholder="Ej. es un centro de salud sin facturación propia" required minLength={3} />
        </label>
      </Modal>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Corridas
// ---------------------------------------------------------------------------
function Corridas() {
  const q = useQuery(() => supabase.from("agente_corridas").select("*").order("creado_en", { ascending: false }).limit(100), []);
  const lista = (q.data ?? []) as Corrida[];
  const pagK = usePaginacion(lista);
  return (
    <Panel titulo="Historial de corridas" color="teal">
      <ErrorBox error={q.error} reintentar={q.reload} />
      {q.loading && !q.data ? <Cargando /> : !lista.length ? <p className="empty">Todavía no hay corridas.</p> : (
        <div className="tablebox">
          <table>
            <thead>
              <tr><th>Fecha</th><th>Origen</th><th>Estado</th><th className="r">Prospectos</th><th className="r">Investigados</th><th className="r">Errores</th><th className="r">Costo</th><th>Detalle</th></tr>
            </thead>
            <tbody>
              {pagK.filas.map((k) => (
                <tr key={k.id}>
                  <td className="cap">{fechaHora(k.creado_en)}</td>
                  <td>{k.origen === "programada" ? "Programada" : "Manual"}</td>
                  <td><Pill estado={ESTADO_CORRIDA[k.estado].pill}>{ESTADO_CORRIDA[k.estado].nombre}</Pill></td>
                  <td className="r">{k.candidatos}</td>
                  <td className="r">{k.investigados}</td>
                  <td className="r">{k.errores}</td>
                  <td className="r" style={{ whiteSpace: "nowrap" }}>{usd(k.costo_usd)}</td>
                  <td><small>{k.error || (k.modelo ? MODELOS_AGENTE[k.modelo]?.nombre ?? k.modelo : "")}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
          {pagK.control}
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Configuración (gerencia)
// ---------------------------------------------------------------------------
interface Candidato { codigo: string; nombre: string; municipio: string; departamento: string; camas: number | null; complejidad: string; puntaje: number; razones: string[] }

function alternar<T>(lista: T[], v: T): T[] {
  return lista.includes(v) ? lista.filter((x) => x !== v) : [...lista, v];
}

function ConfigAgentePanel({ recargarEstado }: { recargarEstado: () => void }) {
  const { esAdmin } = useSession();
  const q = useQuery(() => supabase.from("agente_config").select("*").eq("id", 1).maybeSingle(), []);
  const perfiles = useQuery(() => supabase.from("perfiles").select("id,nombre,correo").eq("activo", true).order("nombre"), []);
  const estado = useQuery(() => supabase.rpc("agente_estado"), []);
  const [c, setC] = useState<ConfigAgente | null>(null);
  const [vista, setVista] = useState<{ total: number; lista: Candidato[] } | null>(null);
  const [servidor, setServidor] = useState<{ configurado?: boolean; programado?: boolean } | "local" | null>(null);
  const [clave, setClave] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (q.data) setC(q.data as ConfigAgente);
  }, [q.data]);
  useEffect(() => {
    let vivo = true;
    fetch("/api/agente")
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d) => vivo && setServidor(d))
      .catch(() => vivo && setServidor("local"));
    return () => {
      vivo = false;
    };
  }, []);

  const cargarVista = async () => {
    const { data, error } = await supabase.rpc("agente_vista_previa", { p_limite: 15 });
    if (error) return setError(errorText(error));
    setVista(data as { total: number; lista: Candidato[] });
  };
  useEffect(() => {
    cargarVista();
  }, []);

  if (!c) return <Panel titulo="Configuración">{q.error ? <ErrorBox error={q.error} reintentar={q.reload} /> : <Cargando />}</Panel>;
  const cambiar = (p: Partial<ConfigAgente>) => setC({ ...c, ...p });
  const e = estado.data as EstadoAgente | null;
  const sinServidor = servidor === "local" || (servidor !== null && !servidor.configurado);

  const guardar = async () => {
    setMsg("");
    setError("");
    if (c.activo && !c.dias.length) return setError("Elija al menos un día para que corra solo.");
    setOcupado(true);
    const { activo, modelo, dias, hora, por_corrida, tope_mes, busquedas, departamentos, min_camas, naturalezas, complejidades, perfil_ideal, sistema_objetivo, responsable_id } = c;
    const { error } = await supabase
      .from("agente_config")
      .update({ activo, modelo, dias, hora, por_corrida, tope_mes, busquedas, departamentos, min_camas, naturalezas, complejidades, perfil_ideal, sistema_objetivo, responsable_id })
      .eq("id", 1);
    setOcupado(false);
    if (error) return setError(errorText(error));
    setMsg("Guardado. Los cambios quedan en Seguridad › Auditoría.");
    q.reload();
    recargarEstado();
    cargarVista();
  };
  const generarClave = async () => {
    setError("");
    const { data, error } = await supabase.rpc("agente_generar_clave");
    if (error) return setError(errorText(error));
    setClave(String(data));
    estado.reload();
  };
  const porProspecto = MODELOS_AGENTE[c.modelo]?.porProspecto ?? 0.1;

  return (
    <div className="grid2">
      <div className="stack">
        <Panel titulo="Cuándo y cuánto" color="teal">
          <div className="stack">
            <label className="check con-ayuda">
              <Interruptor checked={c.activo} onChange={(v) => cambiar({ activo: v })} etiqueta="Agente encendido" />
              <span>Agente encendido <Ayuda id="agente.activo" /></span>
            </label>
            {sinServidor && c.activo && (
              <p className="warnbox">El servidor todavía no tiene la clave de la IA. Siga los pasos de «Conexión» antes de encenderlo.</p>
            )}
            <fieldset className="agente-dias">
              <legend>Días en que corre solo <Ayuda id="agente.dias" /></legend>
              {DIAS.map((d, i) => (
                <label key={d} className="check">
                  <input type="checkbox" checked={c.dias.includes(i + 1)} onChange={() => cambiar({ dias: alternar(c.dias, i + 1).sort() })} /> {d}
                </label>
              ))}
            </fieldset>
            <div className="row">
              <label>
                <span>Hora (Colombia) <Ayuda id="agente.hora" /></span>
                <select value={c.hora} onChange={(ev) => cambiar({ hora: Number(ev.target.value) })}>
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{horaTexto(h)}</option>)}
                </select>
              </label>
              <label>
                <span>Prospectos por corrida <Ayuda id="agente.por_corrida" /></span>
                <NumeroInput tipo="entero" value={c.por_corrida} min={1} max={50} onChange={(v) => cambiar({ por_corrida: v ?? 1 })} />
              </label>
              <label>
                <span>Tope del mes <Ayuda id="agente.tope_mes" /></span>
                <NumeroInput tipo="entero" value={c.tope_mes} min={0} max={2000} onChange={(v) => cambiar({ tope_mes: v ?? 0 })} />
              </label>
            </div>
            <div className="row">
              <label>
                <span>Modelo de IA <Ayuda id="agente.modelo" /></span>
                <select value={c.modelo} onChange={(ev) => cambiar({ modelo: ev.target.value })}>
                  {Object.entries(MODELOS_AGENTE).map(([k, v]) => <option key={k} value={k}>{v.nombre}</option>)}
                </select>
              </label>
              <label>
                <span>Búsquedas por prospecto <Ayuda id="agente.busquedas" /></span>
                <NumeroInput tipo="entero" value={c.busquedas} min={1} max={8} onChange={(v) => cambiar({ busquedas: v ?? 1 })} />
              </label>
            </div>
            <p className="note">
              Costo estimado: cerca de {usd(porProspecto)} por prospecto; con el tope de {c.tope_mes} al mes, hasta {usd(porProspecto * c.tope_mes)}.
              {e ? ` Este mes van ${e.usados_mes} prospectos y ${usd(e.costo_mes)}.` : ""}
            </p>
          </div>
        </Panel>

        <Panel titulo="Qué prospectos buscar" color="teal">
          <div className="stack">
            <label>
              <span>Departamentos <Ayuda id="agente.departamentos" /></span>
              <select multiple size={6} value={c.departamentos} onChange={(ev) => cambiar({ departamentos: Array.from(ev.target.selectedOptions, (o) => o.value) })}>
                {DEPARTAMENTOS.map((d) => <option key={d.codigo} value={d.codigo}>{d.nombre}</option>)}
              </select>
              <small className="note">{c.departamentos.length ? `${c.departamentos.length} elegidos. Ctrl o Cmd + clic para elegir varios.` : "Todos. Ctrl o Cmd + clic para elegir varios."}</small>
            </label>
            <div className="row">
              <label>
                <span>Mínimo de camas <Ayuda id="agente.min_camas" /></span>
                <NumeroInput tipo="entero" value={c.min_camas} min={0} max={5000} onChange={(v) => cambiar({ min_camas: v ?? 0 })} />
              </label>
            </div>
            <fieldset className="agente-dias">
              <legend>Naturaleza <Ayuda id="agente.naturalezas" /></legend>
              {Object.entries(NATURALEZAS_AGENTE).map(([k, v]) => (
                <label key={k} className="check">
                  <input type="checkbox" checked={c.naturalezas.includes(k)} onChange={() => cambiar({ naturalezas: alternar(c.naturalezas, k) })} /> {v}
                </label>
              ))}
            </fieldset>
            <fieldset className="agente-dias">
              <legend>Complejidad <Ayuda id="agente.complejidades" /></legend>
              {["Baja", "Mediana", "Alta"].map((k) => (
                <label key={k} className="check">
                  <input type="checkbox" checked={c.complejidades.includes(k)} onChange={() => cambiar({ complejidades: alternar(c.complejidades, k) })} /> {k}
                </label>
              ))}
            </fieldset>
            <label>
              <span>Perfil del cliente ideal <Ayuda id="agente.perfil_ideal" /></span>
              <textarea rows={6} value={c.perfil_ideal} onChange={(ev) => cambiar({ perfil_ideal: ev.target.value })} maxLength={3000} />
            </label>
            <label>
              <span>Software hospitalario de su cliente ideal <Ayuda id="agente.sistema_objetivo" /></span>
              <input value={c.sistema_objetivo} onChange={(ev) => cambiar({ sistema_objetivo: ev.target.value })} maxLength={100} placeholder="Solo para investigar; nunca sale en los correos" />
            </label>
            <label>
              <span>Responsable de lo aprobado <Ayuda id="agente.responsable" /></span>
              <select value={c.responsable_id ?? ""} onChange={(ev) => cambiar({ responsable_id: ev.target.value || null })}>
                <option value="">Quien aprueba</option>
                {((perfiles.data ?? []) as { id: string; nombre: string; correo: string }[]).map((p) => (
                  <option key={p.id} value={p.id}>{p.nombre || p.correo}</option>
                ))}
              </select>
            </label>
            <div className="toolbar">
              <button type="button" className="primary" disabled={ocupado} onClick={guardar}>{ocupado ? "Guardando…" : "Guardar"}</button>
            </div>
            {msg && <p className="okbox" role="status">{msg}</p>}
            {error && <div className="error" role="alert">{error}</div>}
          </div>
        </Panel>
      </div>

      <div className="stack">
        <Panel titulo="Así quedaría la próxima corrida" color="adm">
          {!vista ? <Cargando /> : !vista.lista.length ? (
            <p className="empty">Ningún prestador del REPS cumple los criterios (o ya están todos en el CRM o revisados).</p>
          ) : (
            <>
              <p className="note">{vista.total >= 200 ? "Más de 200" : vista.total} prestadores cumplen los criterios. Entran primero los de mayor puntaje (guarde para actualizar):</p>
              <ol className="agente-puntos">
                {vista.lista.slice(0, c.por_corrida).map((x) => (
                  <li key={x.codigo}>
                    <b>{x.nombre}</b> <span className="note">· {x.municipio} · {x.puntaje} puntos{x.razones.length ? ` (${x.razones.join(", ")})` : ""}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
        </Panel>

        <Panel titulo="Conexión" color="adm">
          <ul className="agente-puntos">
            <li>{servidor === null ? "Revisando el servidor…" : servidor === "local" ? "Está en modo local: el agente solo funciona en el sitio publicado." : servidor.configurado ? "✓ La clave de la IA está en Cloudflare." : "✗ Falta ANTHROPIC_API_KEY en Cloudflare."}</li>
            <li>{e?.url_crm ? "✓ La dirección del sistema está en Configuración › Avisos." : "✗ Falta la dirección del sistema (URL) en Configuración › Avisos: sin ella no corre solo."}</li>
            <li>{e?.clave ? "✓ La clave del agente está creada en la base de datos." : "✗ Falta crear la clave del agente."}</li>
            <li>{servidor && servidor !== "local" && servidor.programado ? "✓ La clave del agente está en Cloudflare (AGENTE_CLAVE)." : "✗ Falta poner la clave del agente en Cloudflare como AGENTE_CLAVE."}</li>
          </ul>
          {esAdmin ? (
            <>
              <button type="button" onClick={generarClave}>{e?.clave ? "Cambiar la clave del agente" : "Crear la clave del agente"}</button> <Ayuda id="agente.clave" />
              {clave && (
                <div className="okbox" style={{ marginTop: 8 }}>
                  Cópiela ahora y péguela en Cloudflare › Settings › Variables and secrets como secreto <b>AGENTE_CLAVE</b>. No se vuelve a mostrar.
                  <input readOnly value={clave} onFocus={(ev) => ev.target.select()} aria-label="Clave del agente" style={{ marginTop: 6, fontFamily: "monospace" }} />
                </div>
              )}
            </>
          ) : (
            <p className="note">El administrador crea la clave del agente.</p>
          )}
          <p className="note">Pasos completos en docs/agente.md.</p>
        </Panel>
      </div>
    </div>
  );
}
