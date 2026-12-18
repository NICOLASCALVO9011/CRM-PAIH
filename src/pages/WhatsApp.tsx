import { useEffect, useRef, useState, type ReactNode } from "react";
import { Paginada, usePaginacion } from "../components/Paginacion";
import { Link, useSearchParams } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { fechaHora } from "../lib/format";
import { ErrorBox, Interruptor, Modal, Panel, Pestanas, Pill } from "../components/ui";
import { WhatsAppForm } from "../components/WhatsAppForm";
import {
  CATEGORIAS,
  ESTADOS_MENSAJE,
  VARIABLES_WHATSAPP,
  cuentaVariables,
  formatoNumero,
  horasVentana,
  nombreVariable,
  type Conversacion,
  type EstadoWhatsApp,
  type MensajeWhatsApp,
  type PlantillaWhatsApp,
} from "../lib/whatsapp";
import type { Configuracion } from "../lib/types";
import { useConfirmar } from "../components/Confirmar";
import { useNombreEmpresa } from "../lib/nombreSistema";

type Pestana = "conversaciones" | "plantillas" | "avisos" | "conexion";

// ---------------------------------------------------------------------------
// Conversaciones
// ---------------------------------------------------------------------------
function Conversaciones({ onLeidos }: { onLeidos: () => void }) {
  const { nombre, perfiles, puede } = useSession();
  const [params, setParams] = useSearchParams();
  const [filtro, setFiltro] = useState("");
  const lista = useQuery(() => supabase.from("whatsapp_conversaciones").select("*").order("ultimo_en", { ascending: false }).limit(300), []);
  const convs = (lista.data as Conversacion[] | null) ?? [];
  const tel = params.get("tel") ?? "";
  const actual = convs.find((c) => c.telefono === tel) ?? null;

  // Se actualiza sola cada 20 segundos mientras la página está abierta.
  useEffect(() => {
    const t = setInterval(() => lista.reload(), 20000);
    return () => clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const visibles = convs.filter((c) => {
    const q = filtro.trim().toLowerCase();
    if (!q) return true;
    return [c.contacto, c.entidad, c.nombre_remitente, c.telefono, c.ultimo_texto].some((x) => (x ?? "").toLowerCase().includes(q));
  });
  const pagCv = usePaginacion(visibles);

  return (
    <div className="wa-layout">
      <Panel titulo={`Conversaciones (${convs.length})`} color="teal">
        <input type="search" placeholder="Buscar por nombre, entidad o número" value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Buscar conversación" />
        <ErrorBox error={lista.error} reintentar={lista.reload} />
        {convs.length === 0 && !lista.loading && (
          <p className="empty">Aún no hay conversaciones. Envíe una plantilla desde una oportunidad («WhatsApp») o espere a que un cliente escriba.</p>
        )}
        <ul className="wa-lista">
          {pagCv.filas.map((c) => (
            <li key={c.telefono}>
              <button type="button" className={c.telefono === tel ? "activa" : ""} onClick={() => setParams({ pestana: "conversaciones", tel: c.telefono }, { replace: true })}>
                <span className="wa-quien">
                  <b>{c.contacto ?? c.nombre_remitente ?? formatoNumero(c.telefono)}</b>
                  {c.sin_leer > 0 && <span className="count" aria-label={`${c.sin_leer} sin leer`}>{c.sin_leer}</span>}
                </span>
                <small>{c.entidad ?? (c.contacto ? "" : "Número sin contacto en el CRM")}</small>
                <span className="wa-ultimo">
                  {c.ultima_direccion === "saliente" ? "Usted: " : ""}
                  {c.ultimo_texto}
                </span>
                <small>
                  {fechaHora(c.ultimo_en)}
                  {puede("ver_todo") && c.responsable_id ? ` · ${nombre(c.responsable_id)}` : ""}
                </small>
              </button>
            </li>
          ))}
        </ul>
        {pagCv.control}
      </Panel>
      {actual ? (
        <Chat key={actual.telefono} conv={actual} perfiles={perfiles.filter((p) => p.activo)} onCambio={() => { lista.reload(); onLeidos(); }} />
      ) : (
        <Panel titulo="Conversación">
          <p className="empty">Elija una conversación de la lista.</p>
        </Panel>
      )}
    </div>
  );
}

function Chat({ conv, perfiles, onCambio }: { conv: Conversacion; perfiles: { id: string; nombre: string }[]; onCambio: () => void }) {
  const { nombre, puede } = useSession();
  const [texto, setTexto] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [plantilla, setPlantilla] = useState(false);
  const fin = useRef<HTMLDivElement>(null);
  const msgs = useQuery(
    () => supabase.from("whatsapp_mensajes").select("*").eq("telefono", conv.telefono).neq("tipo", "aviso").order("creado_en", { ascending: false }).limit(200),
    [conv.telefono, conv.ultimo_en],
  );
  const lista = [...((msgs.data as MensajeWhatsApp[] | null) ?? [])].reverse();
  const horas = horasVentana(conv.ultima_entrante);

  useEffect(() => {
    fin.current?.scrollIntoView({ block: "end" });
  }, [msgs.data]);
  useEffect(() => {
    if (conv.sin_leer > 0) supabase.rpc("whatsapp_marcar_leido", { p_telefono: conv.telefono }).then(() => onCambio());
  }, [conv.telefono, conv.sin_leer]); // eslint-disable-line react-hooks/exhaustive-deps

  const responder = async () => {
    if (!texto.trim()) return;
    setError("");
    setOcupado(true);
    const { error } = await supabase.rpc("whatsapp_responder", { p_telefono: conv.telefono, p_texto: texto });
    setOcupado(false);
    if (error) return setError(errorText(error));
    setTexto("");
    msgs.reload();
    onCambio();
  };
  const asignar = async (id: string) => {
    const { error } = await supabase.rpc("whatsapp_asignar", { p_telefono: conv.telefono, p_perfil: id });
    if (error) return setError(errorText(error));
    onCambio();
  };

  return (
    <Panel
      titulo={
        <>
          {conv.contacto ?? conv.nombre_remitente ?? formatoNumero(conv.telefono)}
          <small className="wa-sub"> {formatoNumero(conv.telefono)}</small>
        </>
      }
      accion={<button type="button" onClick={() => setPlantilla(true)}>Enviar plantilla</button>}
    >
      <p className="note">
        {conv.entidad_id ? <Link to={`/entidades/${conv.entidad_id}`}>{conv.entidad}</Link> : "Este número no está en el CRM: créelo en Entidades con su celular y quedará ligado."}
        {conv.oportunidad_id && <> · <Link to={`/oportunidades/${conv.oportunidad_id}`}>Ver oportunidad</Link></>}
        {" · Atiende: "}
        {puede("reasignar") ? (
          <select value={conv.responsable_id ?? ""} onChange={(e) => asignar(e.target.value)} aria-label="Quién atiende" style={{ width: "auto", display: "inline-block" }}>
            <option value="" disabled>Sin asignar</option>
            {perfiles.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select>
        ) : (
          nombre(conv.responsable_id) || "Sin asignar"
        )}
      </p>
      <div className="wa-chat" aria-live="polite">
        <ErrorBox error={msgs.error} reintentar={msgs.reload} />
        {lista.map((m) => (
          <div key={m.id} className={"wa-burbuja " + m.direccion}>
            {m.tipo === "plantilla" && <small className="wa-etq">Plantilla {m.plantilla}</small>}
            {m.texto}
            <small className="wa-meta">
              {fechaHora(m.creado_en)}
              {m.direccion === "saliente" && <> · {nombre(m.autor_id) || "CRM"} · {ESTADOS_MENSAJE[m.estado].texto}</>}
            </small>
            {m.estado === "error" && m.error && <small className="wa-error">{m.error}</small>}
          </div>
        ))}
        <div ref={fin} />
      </div>
      {horas > 0 ? (
        <>
          <div className="row">
            <label className="grow">
              Responder
              <textarea value={texto} maxLength={4096} onChange={(e) => setTexto(e.target.value)} placeholder="Escriba su respuesta…" style={{ minHeight: 60 }}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) responder(); }} />
            </label>
            <button type="button" className="primary" onClick={responder} disabled={ocupado || !texto.trim()}>{ocupado ? "Enviando…" : "Enviar"}</button>
          </div>
          <p className="note">Puede responder con texto libre durante {horas >= 1 ? `${Math.floor(horas)} h más` : "menos de una hora"} (Meta da 24 horas desde el último mensaje del cliente).</p>
        </>
      ) : (
        <div className="warnbox">
          {conv.ultima_entrante
            ? "Pasaron más de 24 horas desde el último mensaje del cliente. Meta solo deja escribirle con una plantilla aprobada."
            : "El cliente aún no ha respondido. Mientras tanto solo se le pueden enviar plantillas aprobadas."}{" "}
          <button type="button" className="small" onClick={() => setPlantilla(true)}>Enviar plantilla</button>
        </div>
      )}
      <ErrorBox error={error} />
      <WhatsAppForm
        abierto={plantilla}
        entidadId={conv.entidad_id}
        oportunidadId={conv.oportunidad_id}
        telefono={conv.telefono}
        onCerrar={() => setPlantilla(false)}
        onEnviado={() => { setPlantilla(false); msgs.reload(); onCambio(); }}
      />
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Plantillas
// ---------------------------------------------------------------------------
const VACIA: Omit<PlantillaWhatsApp, "id"> = { nombre: "", titulo: "", idioma: "es", categoria: "utility", uso: "clientes", cuerpo: "", variables: [], activa: false };

function Plantillas() {
  const { confirmar } = useConfirmar();
  const { puedeAprobar } = useSession();
  const q = useQuery(() => supabase.from("whatsapp_plantillas").select("*").order("uso").order("titulo"), []);
  const [editar, setEditar] = useState<(Omit<PlantillaWhatsApp, "id"> & { id?: string }) | null>(null);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const lista = (q.data as PlantillaWhatsApp[] | null) ?? [];
  const pagPl = usePaginacion(lista);

  const activar = async (p: PlantillaWhatsApp, activa: boolean) => {
    setError("");
    const { error } = await supabase.from("whatsapp_plantillas").update({ activa }).eq("id", p.id);
    if (error) setError(/whatsapp_plantilla_avisos/.test(error.message) ? "Solo puede haber una plantilla de avisos activa." : errorText(error));
    q.reload();
  };
  const guardar = async () => {
    if (!editar) return;
    setError("");
    const n = cuentaVariables(editar.cuerpo);
    const variables = Array.from({ length: n }, (_, i) => editar.variables[i] ?? "libre");
    const fila = { ...editar, nombre: editar.nombre.trim(), titulo: editar.titulo.trim(), variables };
    setOcupado(true);
    const { error } = editar.id
      ? await supabase.from("whatsapp_plantillas").update(fila).eq("id", editar.id)
      : await supabase.from("whatsapp_plantillas").insert(fila);
    setOcupado(false);
    if (error) return setError(/duplicate key/.test(error.message) ? "Ya hay una plantilla con ese nombre." : /nombre_check|whatsapp_plantillas_nombre/.test(error.message) ? "El nombre de Meta va en minúsculas, sin tildes ni espacios (use _)." : errorText(error));
    setEditar(null);
    q.reload();
  };
  const borrar = async (p: PlantillaWhatsApp) => {
    if (!(await confirmar({ titulo: "Borrar plantilla", mensaje: `¿Borrar la plantilla «${p.titulo}» del CRM? En Meta sigue existiendo.`, textoAceptar: "Borrar", peligro: true }))) return;
    const { error } = await supabase.from("whatsapp_plantillas").delete().eq("id", p.id);
    if (error) setError(errorText(error));
    q.reload();
  };
  const nVars = editar ? cuentaVariables(editar.cuerpo) : 0;

  return (
    <div className="grid2">
      <Panel titulo="Plantillas aprobadas por Meta" color="teal" accion={puedeAprobar ? <button type="button" onClick={() => setEditar({ ...VACIA })}>Nueva plantilla</button> : undefined}>
        <p className="note">
          Para escribirle primero a un cliente, o después de 24 horas sin que responda, Meta exige una plantilla aprobada. Cree cada plantilla en Meta con el
          <b> mismo nombre y texto</b> y, cuando Meta la apruebe, actívela aquí.
        </p>
        <ErrorBox error={error || q.error} />
        <table>
          <thead>
            <tr><th>Plantilla</th><th>Para</th><th>Activa</th><th /></tr>
          </thead>
          <tbody>
            {pagPl.filas.map((p) => (
              <tr key={p.id}>
                <td>
                  <b>{p.titulo}</b>
                  <div className="note"><code>{p.nombre}</code> · {p.idioma} · {CATEGORIAS[p.categoria]}</div>
                  <div className="note">{p.cuerpo}</div>
                  {p.variables.length > 0 && <div className="note">{p.variables.map((v, i) => `{{${i + 1}}} = ${nombreVariable(v)}`).join(" · ")}</div>}
                </td>
                <td>{p.uso === "avisos" ? "Avisos al equipo" : "Clientes"}</td>
                <td><Interruptor checked={p.activa} disabled={!puedeAprobar} etiqueta={`Activar ${p.titulo}`} onChange={(v) => activar(p, v)} /></td>
                <td>
                  {puedeAprobar && (
                    <>
                      <button type="button" className="small" onClick={() => setEditar({ ...p })}>Editar</button>{" "}
                      <button type="button" className="ghost danger small" onClick={() => borrar(p)}>Borrar</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {pagPl.control}
      </Panel>
      <Panel titulo="Cómo crear una plantilla en Meta">
        <ol className="pasos">
          <li>Entre a <a href="https://business.facebook.com/wa/manage/message-templates/" target="_blank" rel="noreferrer">WhatsApp Manager › Plantillas de mensajes</a> y pulse «Crear plantilla».</li>
          <li>Categoría: <b>Utilidad</b> para seguimientos y confirmaciones (más barata) o <b>Marketing</b> para presentaciones y ofertas.</li>
          <li>Nombre: el mismo de la columna <code>nombre</code> (por ejemplo <code>confirmar_reunion</code>). Idioma: Español (es).</li>
          <li>Cuerpo: copie el texto tal cual, con sus {"{{1}}"}, {"{{2}}"}… Meta pide un ejemplo para cada variable.</li>
          <li>Envíela a revisión. Suele aprobarse en minutos o pocas horas. Luego actívela aquí.</li>
        </ol>
        <p className="note">Si Meta cambia la categoría (por ejemplo de Utilidad a Marketing), cámbiela aquí también: así el costo estimado coincide.</p>
      </Panel>
      <Modal titulo={editar?.id ? "Editar plantilla" : "Nueva plantilla"} abierto={!!editar} onCerrar={() => setEditar(null)} onEnviar={guardar} ocupado={ocupado} error={error}>
        {editar && (
          <>
            <div className="row">
              <label className="grow">Nombre visible<input value={editar.titulo} maxLength={100} onChange={(e) => setEditar({ ...editar, titulo: e.target.value })} placeholder="Seguimiento de la propuesta" /></label>
              <label className="grow">Nombre en Meta<input value={editar.nombre} maxLength={512} onChange={(e) => setEditar({ ...editar, nombre: e.target.value.toLowerCase().replace(/\s+/g, "_") })} placeholder="seguimiento_propuesta" /></label>
            </div>
            <div className="row">
              <label>Idioma<input value={editar.idioma} maxLength={5} onChange={(e) => setEditar({ ...editar, idioma: e.target.value })} style={{ width: 80 }} /></label>
              <label className="grow">Categoría
                <select value={editar.categoria} onChange={(e) => setEditar({ ...editar, categoria: e.target.value as PlantillaWhatsApp["categoria"] })}>
                  <option value="utility">{CATEGORIAS.utility}</option>
                  <option value="marketing">{CATEGORIAS.marketing}</option>
                </select>
              </label>
              <label className="grow">Para
                <select value={editar.uso} onChange={(e) => setEditar({ ...editar, uso: e.target.value as PlantillaWhatsApp["uso"] })}>
                  <option value="clientes">Clientes</option>
                  <option value="avisos">Avisos al equipo</option>
                </select>
              </label>
            </div>
            <label>Texto (igual al de Meta; variables {"{{1}}"}, {"{{2}}"}…)
              <textarea value={editar.cuerpo} maxLength={1024} onChange={(e) => setEditar({ ...editar, cuerpo: e.target.value })} style={{ minHeight: 90 }} />
            </label>
            {Array.from({ length: nVars }, (_, i) => (
              <label key={i}>Dato para {`{{${i + 1}}}`}
                <select value={editar.variables[i] ?? "libre"} onChange={(e) => {
                  const vs = Array.from({ length: nVars }, (_, j) => editar.variables[j] ?? "libre");
                  vs[i] = e.target.value;
                  setEditar({ ...editar, variables: vs });
                }}>
                  {VARIABLES_WHATSAPP.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                </select>
              </label>
            ))}
            <p className="note">Meta no acepta un texto que empiece o termine con una variable.</p>
          </>
        )}
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Avisos al equipo por WhatsApp
// ---------------------------------------------------------------------------
function AvisosEquipo() {
  const { nombre } = useSession();
  const q = useQuery(() => supabase.from("whatsapp_mensajes").select("*").eq("tipo", "aviso").order("creado_en", { ascending: false }).limit(100), []);
  const lista = (q.data as MensajeWhatsApp[] | null) ?? [];
  return (
    <Panel titulo="Avisos enviados al equipo por WhatsApp" color="adm">
      <p className="note">
        Cada aviso del CRM (solicitud nueva, propuesta por aprobar, WhatsApp de un cliente…) que llega por correo también llega por WhatsApp a quien lo activó en
        Configuración › Mi perfil.
      </p>
      <ErrorBox error={q.error} reintentar={q.reload} />
      {lista.length === 0 ? <p className="empty">Aún no hay avisos por WhatsApp.</p> : (
          <Paginada filas={lista}>
            {(visibles) => (
              <table>
              <thead><tr><th>Fecha</th><th>Para</th><th>Aviso</th><th>Estado</th></tr></thead>
              <tbody>
                {visibles.map((m) => (
                  <tr key={m.id}>
                    <td>{fechaHora(m.creado_en)}</td>
                    <td>{nombre(m.responsable_id)}</td>
                    <td>{m.texto}</td>
                    <td><Pill estado={ESTADOS_MENSAJE[m.estado].clase}>{ESTADOS_MENSAJE[m.estado].texto}</Pill>{m.error && <div className="note">{m.error}</div>}</td>
                  </tr>
                ))}
              </tbody>
              </table>
            )}
          </Paginada>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Conexión con Meta
// ---------------------------------------------------------------------------
function Conexion() {
  const { confirmar } = useConfirmar();
  const { esAdmin } = useSession();
  const est = useQuery(() => supabase.rpc("estado_whatsapp"), []);
  const conf = useQuery(() => supabase.from("configuracion").select("*").eq("id", 1).single(), []);
  const [c, setC] = useState<Configuracion | null>(null);
  const [claves, setClaves] = useState<Record<string, string>>({});
  const [verificacion, setVerificacion] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const e = est.data as EstadoWhatsApp | null;
  const zernio = (c?.whatsapp_proveedor ?? "meta") === "zernio";
  const webhook = `${window.location.origin}/api/${zernio ? "zernio" : "whatsapp"}`;

  useEffect(() => {
    if (conf.data) setC(conf.data as Configuracion);
  }, [conf.data]);

  const recargar = () => { est.reload(); conf.reload(); };
  const guardarConf = async (cambios: Partial<Configuracion>) => {
    setMsg(""); setError("");
    const { error } = await supabase.from("configuracion").update(cambios).eq("id", 1);
    if (error) return setError(/configuracion_whatsapp/.test(error.message) ? "Revise los identificadores: los de Meta son solo números y el de Zernio, letras y números." : errorText(error));
    setMsg("Guardado.");
    recargar();
  };
  const guardarClave = async (nombreClave: string) => {
    setMsg(""); setError("");
    const { error } = await supabase.rpc("whatsapp_guardar_clave", { p_nombre: nombreClave, p_valor: claves[nombreClave] ?? "" });
    if (error) return setError(errorText(error));
    setClaves((x) => ({ ...x, [nombreClave]: "" }));
    setMsg("Clave guardada en el Vault de Supabase. No se vuelve a mostrar.");
    est.reload();
  };
  const verSecreto = async (nuevo: boolean) => {
    if (nuevo && !(await confirmar({ titulo: "Cambiar clave del webhook", mensaje: `Si lo cambia, debe pegar el nuevo en ${zernio ? "Zernio" : "Meta"}. ¿Continuar?`, textoAceptar: "Cambiar" }))) return;
    const { data, error } = await supabase.rpc(zernio ? "zernio_secreto_webhook" : "whatsapp_token_verificacion", { p_nuevo: nuevo });
    if (error) return setError(errorText(error));
    setVerificacion(String(data));
    est.reload();
  };
  const prueba = async () => {
    setMsg(""); setError("");
    const { error } = await supabase.rpc("whatsapp_prueba");
    if (error) return setError(errorText(error));
    setMsg("Mensaje de prueba en camino a su WhatsApp. Revise el estado en «Avisos al equipo».");
    est.reload();
  };
  const enviarAhora = async () => {
    const { data, error } = await supabase.rpc("procesar_whatsapp_ahora");
    if (error) return setError(errorText(error));
    setMsg(`${data ?? 0} mensajes enviados.`);
    est.reload();
  };
  const copiar = (t: string) => navigator.clipboard.writeText(t).then(() => setMsg("Copiado."), () => setMsg(t));

  const Paso = ({ ok, children }: { ok: boolean; children: ReactNode }) => <li className={ok ? "hecho" : ""}>{ok ? "✓ " : "○ "}{children}</li>;
  // Se llama como función (no como <Clave />) para que el campo no pierda el foco al escribir.
  const clave = (id: string, titulo: string, guardada: boolean, ph: string) => (
    <label key={id}>{titulo}
      <div className="row">
        <input type="password" autoComplete="off" value={claves[id] ?? ""} onChange={(ev) => setClaves((x) => ({ ...x, [id]: ev.target.value }))}
          placeholder={guardada ? "Guardada · pegue una nueva para cambiarla" : ph} className="grow" />
        <button type="button" onClick={() => guardarClave(id)} disabled={!claves[id]}>Guardar</button>
      </div>
    </label>
  );

  return (
    <div className="grid2">
      <div className="stack">
        <Panel titulo="Estado de la conexión" color="teal" accion={<button type="button" onClick={recargar}>Actualizar</button>}>
          <ErrorBox error={est.error} reintentar={est.reload} />
          {e && (
            <ul className="wa-checklist">
              {zernio ? (
                <>
                  <Paso ok={!!e.zernio_cuenta}>Identificador de la cuenta de WhatsApp en Zernio</Paso>
                  <Paso ok={!!e.zernio_api_key}>Clave de API de Zernio (en el Vault)</Paso>
                  <Paso ok={!!e.zernio_secreto}>Secreto de firma del webhook</Paso>
                  <Paso ok={!!e.ultimo_webhook}>Zernio ya entregó eventos al CRM{e.ultimo_webhook ? ` (último: ${fechaHora(e.ultimo_webhook)})` : ""}</Paso>
                </>
              ) : (
                <>
                  <Paso ok={e.numero_id}>Identificador del número de WhatsApp</Paso>
                  <Paso ok={e.token}>Token de acceso de Meta (en el Vault)</Paso>
                  <Paso ok={e.app_secret}>Secreto de la app (en el Vault, para comprobar la firma de Meta)</Paso>
                  <Paso ok={e.verify_token}>Token de verificación del webhook</Paso>
                  <Paso ok={!!e.ultimo_webhook}>Meta ya entregó mensajes al CRM{e.ultimo_webhook ? ` (último: ${fechaHora(e.ultimo_webhook)})` : ""}</Paso>
                </>
              )}
              <Paso ok={e.tarea_programada}>Envío automático cada minuto (pg_cron)</Paso>
              <Paso ok={e.plantilla_avisos}>Plantilla de avisos al equipo activa</Paso>
              <Paso ok={e.plantillas_clientes > 0}>{e.plantillas_clientes} plantillas para clientes activas</Paso>
              <Paso ok={e.activo}>WhatsApp encendido</Paso>
            </ul>
          )}
          {e && e.webhooks_rechazados > 0 && (
            <p className="warnbox">Se rechazaron {e.webhooks_rechazados} entregas con firma no válida (última: {fechaHora(e.ultimo_rechazo)}). Revise que el secreto pegado en {zernio ? "Zernio" : "Meta"} sea el correcto.</p>
          )}
          {e?.ultimo_error && <p className="warnbox">Último error ({fechaHora(e.ultimo_error.en)}): {e.ultimo_error.error}</p>}
          {e && <p className="note">En cola: {e.pendientes} · Errores en 7 días: {e.errores_7d} · Personas con avisos por WhatsApp: {e.equipo_con_avisos}</p>}
          {c && (
            <div className="row" style={{ marginTop: 8 }}>
              <label className="check">
                <Interruptor checked={c.whatsapp_activo ?? false} etiqueta="Encender WhatsApp" onChange={(v) => guardarConf({ whatsapp_activo: v })} />
                {c.whatsapp_activo ? "WhatsApp encendido" : "WhatsApp apagado"}
              </label>
              <button type="button" onClick={prueba}>Enviarme un mensaje de prueba</button>
              <button type="button" onClick={enviarAhora}>Enviar ahora lo que está en cola</button>
            </div>
          )}
          <ErrorBox error={error} />
          {msg && <div className="okbox">{msg}</div>}
        </Panel>
        {c && (
          <Panel titulo="Cómo se conecta">
            <label>Proveedor
              <select value={c.whatsapp_proveedor ?? "meta"} onChange={(ev) => { setVerificacion(""); guardarConf({ whatsapp_proveedor: ev.target.value as "meta" | "zernio" }); }}>
                <option value="zernio">Zernio (zernio.com)</option>
                <option value="meta">Meta directo (WhatsApp Cloud API)</option>
              </select>
            </label>
            {zernio ? (
              <>
                <label>Identificador de la cuenta de WhatsApp en Zernio (accountId)
                  <input value={c.zernio_cuenta_id ?? ""} maxLength={64} onChange={(ev) => setC({ ...c, zernio_cuenta_id: ev.target.value.trim() })} placeholder="66b2e19d8c3f5a7e9d0b1c2d" />
                </label>
                <label>Número visible (para mostrar)
                  <input value={c.whatsapp_numero_visible ?? ""} maxLength={30} onChange={(ev) => setC({ ...c, whatsapp_numero_visible: ev.target.value })} placeholder="+57 300 000 0000" />
                </label>
                <p className="note">El accountId aparece en Zernio en la cuenta de WhatsApp conectada (o en la respuesta de <code>GET /v1/accounts</code>).</p>
                <div className="actions">
                  <button type="button" className="primary" onClick={() => guardarConf({ zernio_cuenta_id: c.zernio_cuenta_id, whatsapp_numero_visible: c.whatsapp_numero_visible })}>Guardar</button>
                </div>
              </>
            ) : (
              <>
                <div className="row">
                  <label className="grow">Identificador del número de teléfono
                    <input inputMode="numeric" value={c.whatsapp_numero_id ?? ""} onChange={(ev) => setC({ ...c, whatsapp_numero_id: ev.target.value.replace(/\D/g, "") })} placeholder="Phone number ID" />
                  </label>
                  <label className="grow">Identificador de la cuenta de WhatsApp Business
                    <input inputMode="numeric" value={c.whatsapp_cuenta_id ?? ""} onChange={(ev) => setC({ ...c, whatsapp_cuenta_id: ev.target.value.replace(/\D/g, "") })} placeholder="WhatsApp Business Account ID" />
                  </label>
                </div>
                <div className="row">
                  <label className="grow">Número visible (para mostrar)
                    <input value={c.whatsapp_numero_visible ?? ""} maxLength={30} onChange={(ev) => setC({ ...c, whatsapp_numero_visible: ev.target.value })} placeholder="+57 300 000 0000" />
                  </label>
                  <label>Versión de la API
                    <input value={c.whatsapp_version ?? "v26.0"} maxLength={6} onChange={(ev) => setC({ ...c, whatsapp_version: ev.target.value })} style={{ width: 90 }} />
                  </label>
                </div>
                <div className="actions">
                  <button type="button" className="primary" onClick={() => guardarConf({
                    whatsapp_numero_id: c.whatsapp_numero_id, whatsapp_cuenta_id: c.whatsapp_cuenta_id,
                    whatsapp_numero_visible: c.whatsapp_numero_visible, whatsapp_version: c.whatsapp_version,
                  })}>Guardar</button>
                </div>
              </>
            )}
          </Panel>
        )}
      </div>
      <div className="stack">
        <Panel titulo="Claves (solo el administrador)" color="adm">
          {!esAdmin ? (
            <p className="note">Las claves las guarda el administrador. Quedan cifradas en el Vault de Supabase y nadie las puede leer desde el CRM.</p>
          ) : (
            <>
              <p className="note">Se guardan cifradas en el Vault de Supabase. Nunca se vuelven a mostrar ni quedan en el código. Para cambiarlas, pegue una nueva.</p>
              {zernio ? (
                clave("zernio_api_key", "Clave de API de Zernio (Settings › API Keys)", !!e?.zernio_api_key, "sk_…")
              ) : (
                <>
                  {clave("whatsapp_token", "Token de acceso permanente (usuario del sistema)", !!e?.token, "EAA…")}
                  {clave("whatsapp_app_secret", "Secreto de la app (Configuración de la app › Básica)", !!e?.app_secret, "App secret")}
                </>
              )}
            </>
          )}
        </Panel>
        <Panel titulo="Webhook (para recibir mensajes)">
          <p className="note">
            {zernio
              ? <>En Zernio › Webhooks cree uno con esta URL, los eventos <code>message.received</code>, <code>message.delivered</code>, <code>message.read</code> y <code>message.failed</code>, y como secreto el que aparece abajo.</>
              : <>En la app de Meta › WhatsApp › Configuración › Webhook, pegue estos dos datos y suscríbase al campo <code>messages</code>.</>}
          </p>
          <label>URL
            <div className="row"><input readOnly value={webhook} className="grow" /><button type="button" onClick={() => copiar(webhook)}>Copiar</button></div>
          </label>
          {esAdmin && (
            <label>{zernio ? "Secreto de firma (secret)" : "Token de verificación"}
              {verificacion ? (
                <div className="row">
                  <input readOnly value={verificacion} className="grow" />
                  <button type="button" onClick={() => copiar(verificacion)}>Copiar</button>
                  <button type="button" className="ghost" onClick={() => verSecreto(true)}>Cambiar</button>
                </div>
              ) : (
                <div className="row"><button type="button" onClick={() => verSecreto(false)}>{zernio ? "Mostrar secreto de firma" : "Mostrar token de verificación"}</button></div>
              )}
            </label>
          )}
        </Panel>
        <Panel titulo="Guía paso a paso">
          <p className="note">
            La guía completa está en el README del proyecto, sección «WhatsApp» (con Zernio o con Meta directo). Con un número de prueba, Meta solo deja
            escribir a los números agregados como destinatarios de prueba y solo con plantillas aprobadas.
          </p>
        </Panel>
      </div>
    </div>
  );
}

export default function WhatsApp() {
  const empresa = useNombreEmpresa();
  const { puedeAprobar } = useSession();
  const [params, setParams] = useSearchParams();
  const sinLeer = useQuery(
    () =>
      supabase.from("whatsapp_mensajes").select("id", { count: "exact", head: true }).eq("direccion", "entrante").is("leido_en", null)
        .then((r) => ({ data: r.count ?? 0, error: r.error })),
    [],
  );
  const pestanas: { id: Pestana; titulo: string; aviso?: number }[] = [
    { id: "conversaciones", titulo: "Conversaciones", aviso: sinLeer.data ?? 0 },
    { id: "plantillas", titulo: "Plantillas" },
    ...(puedeAprobar ? ([{ id: "avisos", titulo: "Avisos al equipo" }, { id: "conexion", titulo: "Conexión" }] as const) : []),
  ];
  const pedida = params.get("pestana") as Pestana | null;
  const activa = pestanas.some((p) => p.id === pedida) ? pedida! : "conversaciones";
  return (
    <>
      <div className="page-head">
        <div>
          <h1>WhatsApp</h1>
          <p className="sub">Conversaciones con los clientes por el número de WhatsApp de {empresa}.</p>
        </div>
      </div>
      <Pestanas<Pestana> etiqueta="Secciones de WhatsApp" activa={activa} pestanas={pestanas} onCambio={(id) => setParams({ pestana: id }, { replace: true })} />
      <div role="tabpanel">
        {activa === "conversaciones" && <Conversaciones onLeidos={sinLeer.reload} />}
        {activa === "plantillas" && <Plantillas />}
        {activa === "avisos" && <AvisosEquipo />}
        {activa === "conexion" && <Conexion />}
      </div>
    </>
  );
}
