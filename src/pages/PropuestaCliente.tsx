import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { configured, supabase } from "../lib/supabase";
import { fecha } from "../lib/format";
import { nitLegible } from "../lib/nit";
import { urlLogo, useLogoEmbebido } from "../lib/marca";
import { useIdentidadPublica } from "../lib/nombreSistema";

// Página pública de una propuesta (no pide inicio de sesión). El gerente la abre con el enlace privado
// que le envía su asesor: la ve como en Word, la descarga, la acepta o deja una pregunta.

interface Publica {
  existe: boolean;
  numero: string;
  version: number;
  estado: "pendiente" | "aprobada" | "rechazada";
  estado_cliente: "sin_enviar" | "enviada" | "aceptada" | "no_aceptada";
  vigente_hasta: string | null;
  vencida: boolean;
  fecha: string;
  cotizacion: unknown;
  entidad: string;
  nit: string;
  ciudad: string;
  tipo: string;
  complejidad: string;
  sedes: number;
  gerente: string;
  /** Título del tratamiento del gerente («Doctora»); llega con la migración 20270416. */
  gerente_tratamiento?: string;
  gerente_cargo: string;
  firma: string;
  firma_cargo: string;
  elaborada_por: string;
  comercial: string;
  comercial_cargo: string;
  comercial_correo: string;
  aceptada_en: string | null;
  aceptada_nombre: string;
  aceptada_cargo: string;
}

const mensajeError = (e: unknown) => {
  const m = typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
  return /Failed to fetch|NetworkError/i.test(m) ? "No hay conexión. Revise internet e intente de nuevo." : m;
};

export default function PropuestaCliente() {
  const { token = "" } = useParams();
  const identidad = useIdentidadPublica();
  const logo = urlLogo(identidad.logo);
  const logoEmbebido = useLogoEmbebido(identidad.logo);
  const [p, setP] = useState<Publica | null>(null);
  const [error, setError] = useState("");
  const [alto, setAlto] = useState(1200);
  const frame = useRef<HTMLIFrameElement>(null);
  const listo = useRef(false);

  const cargar = useCallback(async (registrar: boolean) => {
    const { data, error } = await supabase.rpc("propuesta_publica", { p_token: token, p_registrar: registrar });
    if (error) return setError(mensajeError(error));
    setP(data as Publica);
  }, [token]);

  useEffect(() => {
    if (!configured) return setError("El sitio no está configurado.");
    // Si quien abre es alguien del equipo con sesión iniciada, no cuenta como visita del cliente.
    supabase.auth.getSession().then(({ data }) => cargar(!data.session));
  }, [cargar]);

  const enviarCarga = useCallback(() => {
    const w = frame.current?.contentWindow;
    if (!w || !p?.cotizacion || !listo.current) return;
    w.postMessage(
      {
        type: "paih:load",
        brand: { empresa: identidad.empresa, logo: logoEmbebido },
        director: p.firma,
        directorRole: p.firma_cargo,
        rates: {},
        canEditRates: false,
        docDate: p.fecha,
        validUntil: p.vigente_hasta,
        // Solo se usa si la propuesta se hizo antes de que existiera el tratamiento (y es el mismo gerente).
        entity: { "ent-manager": p.gerente, "ent-manager-trat": p.gerente_tratamiento ?? "" },
        proposal: {
          id: p.numero,
          num: p.numero,
          version: p.version,
          status: "aprobada",
          snap: p.cotizacion,
          approvedBy: p.firma,
          approvedAt: p.fecha,
          comment: "",
          updated: p.fecha,
        },
      },
      window.location.origin,
    );
  }, [p, identidad.empresa, logoEmbebido]);

  useEffect(() => {
    enviarCarga();
  }, [enviarCarga]);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin || ev.source !== frame.current?.contentWindow) return;
      const m = ev.data ?? {};
      if (m.type === "paih:ready") {
        listo.current = true;
        enviarCarga();
      } else if (m.type === "paih:height") setAlto(Math.max(600, Math.min(20000, Number(m.height) || 1200)) + 4);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [enviarCarga]);

  const aceptada = p?.estado_cliente === "aceptada";
  const abierta = !!p && p.estado === "aprobada" && !aceptada && p.estado_cliente !== "no_aceptada" && !p.vencida;

  return (
    <div className="cliente-prop">
      <header className="brand">
        <div className="inner">
          <span className="logo">
            {logo ? (
              <img src={logo} height={38} alt="" style={{ borderRadius: 6, maxWidth: 140, objectFit: "contain" }} />
            ) : (
              <img src="/icono-paih.webp" width={34} height={38} alt="" style={{ borderRadius: 6 }} />
            )}
            <span>
              <b>{identidad.empresa}</b>
              <small>Plataforma de Analítica e Inteligencia Hospitalaria</small>
            </span>
          </span>
        </div>
        <div className="stripe" />
      </header>
      <main className="inner" style={{ paddingTop: 20, paddingBottom: 40 }}>
        {error && <div className="error" role="alert">{error}</div>}
        {!p && !error && <p className="empty">Cargando la propuesta…</p>}
        {p && !p.existe && (
          <section className="panel" style={{ maxWidth: 560, margin: "40px auto" }}>
            <div className="head">Enlace no disponible</div>
            <div className="body">
              <p>Este enlace no es válido o fue reemplazado por uno nuevo. Pídale a su asesor de {identidad.empresa} el enlace actualizado de la propuesta.</p>
            </div>
          </section>
        )}
        {p?.existe && (
          <>
            <div className="page-head">
              <div>
                <h1>Propuesta {p.numero}{p.version > 1 ? ` v${p.version}` : ""} para {p.entidad}</h1>
                <p className="sub">
                  {[p.nit && `NIT ${nitLegible(p.nit)}`, p.ciudad, p.gerente && `A la atención de ${p.gerente}, ${p.gerente_cargo}`].filter(Boolean).join(" · ")}
                </p>
              </div>
            </div>
            {aceptada && (
              <div className="okbox" role="status" style={{ marginBottom: 14 }}>
                <b>Propuesta aceptada{p.aceptada_nombre ? ` por ${p.aceptada_nombre}${p.aceptada_cargo ? ` (${p.aceptada_cargo})` : ""}` : ""}
                {p.aceptada_en ? ` el ${fecha(p.aceptada_en)}` : ""}.</b> {p.comercial} le contactará para coordinar el inicio. ¡Gracias por confiar en {identidad.empresa}!
              </div>
            )}
            {p.estado !== "aprobada" && (
              <div className="warnbox" style={{ marginBottom: 14 }}>Su asesor está actualizando esta propuesta. En cuanto esté lista, este mismo enlace mostrará la versión nueva.</div>
            )}
            {p.estado === "aprobada" && !aceptada && p.vencida && (
              <div className="warnbox" style={{ marginBottom: 14 }}>
                Esta propuesta venció el {fecha(p.vigente_hasta)}. Escríbale a {p.comercial} para recibir una propuesta actualizada.
              </div>
            )}
            {p.estado === "aprobada" && !aceptada && p.estado_cliente === "no_aceptada" && (
              <div className="warnbox" role="status" style={{ marginBottom: 14 }}>
                Esta propuesta quedó cerrada como no aceptada. Gracias por su respuesta. Si más adelante quiere retomarla, escríbale a {p.comercial}.
              </div>
            )}
            {abierta && <Responder p={p} token={token} onAceptada={() => cargar(false)} />}
            {p.cotizacion != null && (
              <iframe
                ref={frame}
                title={`Propuesta ${p.numero}`}
                className="cotizador-frame"
                src="/cotizador/index.html?crm=cliente"
                style={{ height: alto, marginTop: 16 }}
                onLoad={() => {
                  listo.current = true;
                  enviarCarga();
                }}
              />
            )}
            <p className="note" style={{ marginTop: 16, textAlign: "center" }}>
              Su asesor: <b>{p.comercial}</b>
              {p.comercial_cargo ? `, ${p.comercial_cargo}` : ""}
              {p.comercial_correo && <> · <a href={`mailto:${p.comercial_correo}?subject=${encodeURIComponent(`Propuesta ${p.numero}`)}`}>{p.comercial_correo}</a></>}
            </p>
          </>
        )}
      </main>
    </div>
  );
}

/** Aceptar la propuesta o dejar una pregunta. */
function Responder({ p, token, onAceptada }: { p: Publica; token: string; onAceptada: () => void }) {
  const [modo, setModo] = useState<"" | "aceptar" | "preguntar" | "rechazar">("");
  const [motivo, setMotivo] = useState("");
  const [comentario, setComentario] = useState("");
  const [nombre, setNombre] = useState(p.gerente);
  const [cargo, setCargo] = useState(p.gerente ? p.gerente_cargo : "");
  const [acepto, setAcepto] = useState(false);
  const [pregunta, setPregunta] = useState("");
  const [contacto, setContacto] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const [enviada, setEnviada] = useState(false);

  const aceptar = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!acepto) return setError("Marque la casilla para confirmar la aceptación.");
    setOcupado(true);
    const { error } = await supabase.rpc("propuesta_aceptar", { p_token: token, p_nombre: nombre, p_cargo: cargo, p_acepto: acepto });
    setOcupado(false);
    if (error) return setError(mensajeError(error));
    onAceptada();
  };
  const rechazar = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!motivo) return setError("Escoja el motivo.");
    setOcupado(true);
    const { error } = await supabase.rpc("propuesta_rechazar", { p_token: token, p_nombre: nombre, p_cargo: cargo, p_motivo: motivo, p_comentario: comentario });
    setOcupado(false);
    if (error) return setError(mensajeError(error));
    onAceptada();
  };
  const preguntar = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setOcupado(true);
    const { error } = await supabase.rpc("propuesta_preguntar", { p_token: token, p_texto: pregunta, p_contacto: contacto });
    setOcupado(false);
    if (error) return setError(mensajeError(error));
    setEnviada(true);
    setPregunta("");
  };

  return (
    <section className="panel">
      <div className="head teal">¿Qué le parece la propuesta?</div>
      <div className="body">
        {p.vigente_hasta && <p className="note" style={{ marginTop: 0 }}>Vigente hasta el {fecha(p.vigente_hasta)}. Puede descargarla o imprimirla abajo.</p>}
        <div className="actions" style={{ margin: "10px 0" }}>
          <button type="button" className={modo === "aceptar" ? "primary" : ""} onClick={() => { setModo("aceptar"); setError(""); }}>Aceptar la propuesta</button>
          <button type="button" className={modo === "preguntar" ? "navy" : ""} onClick={() => { setModo("preguntar"); setError(""); setEnviada(false); }}>Tengo una pregunta</button>
          <button type="button" className={modo === "rechazar" ? "danger" : "ghost"} onClick={() => { setModo("rechazar"); setError(""); }}>No vamos a continuar</button>
        </div>
        {modo === "aceptar" && (
          <form onSubmit={aceptar} style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 620 }}>
            <div className="row">
              <label className="grow">Su nombre completo<input required minLength={3} maxLength={150} autoComplete="name" value={nombre} onChange={(e) => setNombre(e.target.value)} /></label>
              <label className="grow">Cargo<input required maxLength={150} autoComplete="organization-title" value={cargo} onChange={(e) => setCargo(e.target.value)} /></label>
            </div>
            <label className="check">
              <input type="checkbox" checked={acepto} onChange={(e) => setAcepto(e.target.checked)} />
              <span>Acepto la propuesta {p.numero} y sus condiciones en nombre de {p.entidad}.</span>
            </label>
            {error && <div className="error" role="alert">{error}</div>}
            <div className="actions">
              <button type="submit" className="primary" disabled={ocupado}>{ocupado ? "Enviando…" : "Confirmar aceptación"}</button>
            </div>
            <p className="note">Al confirmar, {p.comercial} recibe el aviso y le contacta para coordinar la firma del contrato y el inicio.</p>
          </form>
        )}
        {modo === "rechazar" && (
          <form onSubmit={rechazar} style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 620 }}>
            <label>
              ¿Por qué no continúan?
              <select required value={motivo} onChange={(e) => setMotivo(e.target.value)}>
                <option value="">Escoja una opción</option>
                <option value="precio">El precio</option>
                <option value="presupuesto">No hay presupuesto por ahora</option>
                <option value="no_prioridad">No es prioridad en este momento</option>
                <option value="otro_proveedor">Escogimos otro proveedor</option>
                <option value="otro">Otro motivo</option>
              </select>
            </label>
            <label>Comentario (opcional)<textarea maxLength={2000} rows={3} value={comentario} onChange={(e) => setComentario(e.target.value)} /></label>
            <div className="row">
              <label className="grow">Su nombre completo<input required minLength={3} maxLength={150} autoComplete="name" value={nombre} onChange={(e) => setNombre(e.target.value)} /></label>
              <label className="grow">Cargo<input required maxLength={150} autoComplete="organization-title" value={cargo} onChange={(e) => setCargo(e.target.value)} /></label>
            </div>
            {error && <div className="error" role="alert">{error}</div>}
            <div className="actions">
              <button type="submit" className="danger" disabled={ocupado}>{ocupado ? "Enviando…" : "Confirmar que no continuamos"}</button>
            </div>
            <p className="note">Su respuesta nos ayuda a mejorar. {p.comercial} queda enterado y la propuesta se cierra.</p>
          </form>
        )}
        {modo === "preguntar" && (enviada ? (
          <div className="okbox" role="status">Recibimos su pregunta. {p.comercial} le responde en el próximo día hábil.</div>
        ) : (
          <form onSubmit={preguntar} style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 620 }}>
            <label>Su pregunta o comentario<textarea required minLength={3} maxLength={2000} rows={4} value={pregunta} onChange={(e) => setPregunta(e.target.value)} /></label>
            <label>Cómo le contactamos (opcional)<input maxLength={200} placeholder="Nombre y celular o correo" value={contacto} onChange={(e) => setContacto(e.target.value)} /></label>
            {error && <div className="error" role="alert">{error}</div>}
            <div className="actions">
              <button type="submit" className="navy" disabled={ocupado}>{ocupado ? "Enviando…" : "Enviar pregunta"}</button>
            </div>
          </form>
        ))}
      </div>
    </section>
  );
}
