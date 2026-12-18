import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { ESTADO_CLIENTE, ESTADO_PROPUESTA, MOTIVOS_PERDIDA, cop, fecha, fechaHora } from "../lib/format";
import type { EstadoCliente, Propuesta, Version } from "../lib/types";
import { Pill } from "./ui";
import { useConfirmar } from "./Confirmar";

/** Estado, aprobación del gerente comercial y respuesta del cliente de una propuesta. */
export function PropuestaAcciones({ p, onCambio, compacto = false }: { p: Propuesta; onCambio: () => void; compacto?: boolean }) {
  const { confirmar } = useConfirmar();
  const { puedeAprobar, nombre, puede } = useSession();
  const [revisando, setRevisando] = useState(false);
  const [comentario, setComentario] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [versiones, setVersiones] = useState<Version[] | null>(null);
  const [noAcepto, setNoAcepto] = useState(false);
  const [motivo, setMotivo] = useState("precio");
  const [porQue, setPorQue] = useState("");
  const [competidor, setCompetidor] = useState("");

  const revisar = async (aprobar: boolean) => {
    if (!aprobar && !comentario.trim()) return setError("Escriba en el comentario por qué se rechaza.");
    setOcupado(true);
    setError("");
    const { error } = await supabase.rpc("revisar_propuesta", { p_propuesta: p.id, p_aprobar: aprobar, p_comentario: comentario });
    setOcupado(false);
    if (error) return setError(errorText(error));
    setRevisando(false);
    setComentario("");
    onCambio();
  };
  const cliente = async (estado: EstadoCliente) => {
    setOcupado(true);
    setError("");
    const { error } = await supabase.rpc("estado_cliente_propuesta", { p_propuesta: p.id, p_estado: estado });
    setOcupado(false);
    if (error) return setError(errorText(error));
    onCambio();
  };
  const registrarNoAcepto = async () => {
    setOcupado(true);
    setError("");
    const { error } = await supabase.rpc("cliente_no_acepto", { p_propuesta: p.id, p_motivo: motivo, p_comentario: porQue, p_competidor: competidor });
    setOcupado(false);
    if (error) return setError(errorText(error));
    setNoAcepto(false);
    onCambio();
  };
  const verVersiones = async () => {
    if (versiones) return setVersiones(null);
    const { data, error } = await supabase.from("propuesta_versiones").select("*").eq("propuesta_id", p.id).order("version", { ascending: false });
    if (error) return setError(errorText(error));
    setVersiones(data as Version[]);
  };

  const enlace = `/oportunidades/${p.oportunidad_id}/cotizar?propuesta=${p.id}`;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div className="actions">
        <Pill estado={p.estado}>{ESTADO_PROPUESTA[p.estado]}</Pill>
        {p.estado === "aprobada" && <Pill estado={p.estado_cliente}>{ESTADO_CLIENTE[p.estado_cliente]}</Pill>}
        {p.auto_aprobada && p.estado === "aprobada" && <span className="chip" title="Usó las tarifas vigentes y su descuento estaba dentro del límite">Aprobación automática</span>}
        {!!p.descuento_especial && <span className="chip">Descuento especial {p.descuento_especial} %</span>}
      </div>
      {!compacto && (
        <p className="note">
          Envió {nombre(p.enviada_por)} · {fechaHora(p.enviada_en)}
          {p.revisada_en && (
            <>
              <br />
              {p.auto_aprobada ? "Aprobada automáticamente" : `${p.estado === "aprobada" ? "Aprobó" : "Revisó"} ${nombre(p.revisada_por)}`} · {fechaHora(p.revisada_en)}
            </>
          )}
          {p.comentario && (
            <>
              <br />«{p.comentario}»
            </>
          )}
          {p.estado === "aprobada" && p.estado_cliente !== "sin_enviar" && p.enviada_cliente_a && (
            <>
              <br />
              Enviada por correo a {p.enviada_cliente_a}
              {p.enviada_cliente_en ? ` · ${fechaHora(p.enviada_cliente_en)}` : ""}
            </>
          )}
          {p.vigente_hasta && p.estado === "aprobada" && (
            <>
              <br />
              Vigente hasta {fecha(p.vigente_hasta)}
            </>
          )}
        </p>
      )}
      <div className="actions">
        <Link className="btn small" to={enlace}>
          {p.estado === "aprobada" ? "Abrir y descargar" : "Abrir en el cotizador"}
        </Link>
        {p.estado === "pendiente" && puedeAprobar && (
          <button type="button" className="small navy" onClick={() => setRevisando(!revisando)}>
            Revisar y aprobar
          </button>
        )}
        {p.estado === "aprobada" && p.estado_cliente === "sin_enviar" && (
          <button type="button" className="small primary" disabled={ocupado} onClick={() => cliente("enviada")}>
            Marcar enviada al cliente
          </button>
        )}
        {p.estado === "aprobada" && p.estado_cliente === "enviada" && (
          <>
            <button type="button" className="small primary" disabled={ocupado} onClick={async () => (await confirmar({ titulo: "Propuesta aceptada", mensaje: "¿El cliente aceptó? La oportunidad pasa a Ganada.", textoAceptar: "Sí, aceptó" })) && cliente("aceptada")}>
              Aceptada
            </button>
            <button type="button" className="small danger" disabled={ocupado} onClick={() => setNoAcepto(!noAcepto)}>
              No aceptada
            </button>
          </>
        )}
        {p.version > 1 && (
          <button type="button" className="small ghost" onClick={verVersiones}>
            {versiones ? "Ocultar versiones" : `Ver ${p.version} versiones`}
          </button>
        )}
      </div>
      {noAcepto && (
        <div className="warnbox" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span>La oportunidad pasa a <b>Perdida</b> y queda agendado cuándo volver a intentar según el motivo.</span>
          <div className="row">
            <label style={{ width: 220 }}>
              Motivo
              <select value={motivo} onChange={(e) => setMotivo(e.target.value)}>
                {Object.entries(MOTIVOS_PERDIDA).map(([k, t]) => (
                  <option key={k} value={k}>{t}</option>
                ))}
              </select>
            </label>
            {motivo === "otro_proveedor" && (
              <label className="grow">
                ¿Cuál proveedor? (opcional)
                <input maxLength={200} value={competidor} onChange={(e) => setCompetidor(e.target.value)} />
              </label>
            )}
          </div>
          <label>
            Qué dijo el cliente (opcional)
            <input maxLength={2000} value={porQue} onChange={(e) => setPorQue(e.target.value)} />
          </label>
          <div className="actions">
            <button type="button" className="small danger" disabled={ocupado} onClick={registrarNoAcepto}>
              Registrar como no aceptada
            </button>
            <button type="button" className="small ghost" onClick={() => setNoAcepto(false)}>Cancelar</button>
          </div>
        </div>
      )}
      {revisando && (
        <div className="okbox" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span>
            <b>{p.numero} v{p.version}</b> · {p.paquete} · <span className="money">{cop(p.valor_implementacion)}</span> implementación +{" "}
            <span className="money">{cop(p.valor_mensual)}</span>/mes · {p.usuarios} usuarios
          </span>
          <label>
            Comentario
            <input value={comentario} onChange={(e) => setComentario(e.target.value)} placeholder="Opcional al aprobar, obligatorio al rechazar" />
          </label>
          <div className="actions">
            <button type="button" className="primary small" disabled={ocupado} onClick={() => revisar(true)}>
              Aprobar
            </button>
            <button type="button" className="small danger" disabled={ocupado} onClick={() => revisar(false)}>
              Rechazar
            </button>
            <Link className="btn small" to={enlace}>Ver la propuesta completa</Link>
          </div>
        </div>
      )}
      {versiones && (
        <ul className="timeline">
          {versiones.map((v) => (
            <li key={v.id} className="propuesta">
              v{v.version} · {ESTADO_PROPUESTA[v.estado]} · {v.paquete} · <span className="money">{cop(v.valor_mensual)}</span>/mes
              <small>
                Envió {nombre(v.enviada_por)} · {fechaHora(v.enviada_en)}
                {v.revisada_en ? ` · revisó ${nombre(v.revisada_por)} ${fechaHora(v.revisada_en)}` : ""}
                {v.comentario ? ` · «${v.comentario}»` : ""}
              </small>
            </li>
          ))}
        </ul>
      )}
      {p.estado === "aprobada" && puede("propuestas") && <EnlaceCliente p={p} />}
      {error && <div className="error">{error}</div>}
    </div>
  );
}

type Enlace = { token: string; vistas: number; primera_vista: string | null; ultima_vista: string | null; aceptada_en: string | null; aceptada_nombre: string; aceptada_cargo: string };

/** Enlace privado para que el gerente vea, descargue y acepte la propuesta en línea. */
function EnlaceCliente({ p }: { p: Propuesta }) {
  const { confirmar } = useConfirmar();
  const [enlace, setEnlace] = useState<Enlace | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const [copiado, setCopiado] = useState(false);

  const leer = () =>
    supabase
      .from("propuesta_enlaces")
      .select("token,vistas,primera_vista,ultima_vista,aceptada_en,aceptada_nombre,aceptada_cargo")
      .eq("propuesta_id", p.id)
      .eq("activo", true)
      .maybeSingle()
      .then(({ data }) => setEnlace((data as Enlace | null) ?? null));
  useEffect(() => {
    leer();
  }, [p.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const crear = async (nuevo: boolean) => {
    if (nuevo && !(await confirmar({ titulo: "Enlace nuevo", mensaje: "El enlace actual dejará de funcionar. ¿Crear uno nuevo?", textoAceptar: "Crear enlace nuevo" }))) return;
    setOcupado(true);
    setError("");
    const { error } = await supabase.rpc("enlace_propuesta", { p_propuesta: p.id, p_nuevo: nuevo });
    setOcupado(false);
    if (error) return setError(/enlace_propuesta|schema cache/.test(error.message) ? "Falta ejecutar en Supabase la migración 20270120000000_aceptacion_en_linea.sql." : errorText(error));
    setAbierto(true);
    await leer();
  };
  const url = enlace ? `${window.location.origin}/propuesta/${enlace.token}` : "";
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      setError("No se pudo copiar: seleccione el enlace y cópielo.");
    }
  };

  return (
    <div className="enlace-cliente">
      <div className="actions">
        {!enlace ? (
          <button type="button" className="small" disabled={ocupado} onClick={() => crear(false)}>Enlace para que el cliente la acepte en línea</button>
        ) : (
          <button type="button" className="small ghost" onClick={() => setAbierto(!abierto)}>{abierto ? "Ocultar enlace" : "Enlace para el cliente"}</button>
        )}
        {enlace && (
          <span className="note">
            {enlace.aceptada_en
              ? `Aceptada en línea por ${enlace.aceptada_nombre} (${enlace.aceptada_cargo}) · ${fechaHora(enlace.aceptada_en)}`
              : enlace.vistas
                ? `El cliente la abrió ${enlace.vistas} ${enlace.vistas === 1 ? "vez" : "veces"} · última ${fechaHora(enlace.ultima_vista)}`
                : "El cliente aún no la abre"}
          </span>
        )}
      </div>
      {abierto && enlace && (
        <div className="okbox" style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
          <span>Envíele este enlace al gerente. Ahí ve la propuesta, la descarga, la acepta o le deja una pregunta; usted recibe un aviso cuando la abre.</span>
          <div className="actions">
            <input readOnly value={url} onFocus={(e) => e.target.select()} style={{ flex: "1 1 260px", fontSize: ".8rem" }} aria-label="Enlace de la propuesta" />
            <button type="button" className="small primary" onClick={copiar}>{copiado ? "Copiado" : "Copiar"}</button>
            <a className="btn small" href={url} target="_blank" rel="noreferrer">Ver como el cliente</a>
            <button type="button" className="small ghost" disabled={ocupado} onClick={() => crear(true)}>Cambiar enlace</button>
          </div>
          {p.estado_cliente === "sin_enviar" && <span className="note">Cuando se lo envíe, use «Marcar enviada al cliente» para agendar los seguimientos.</span>}
        </div>
      )}
      {error && <div className="error">{error}</div>}
    </div>
  );
}
