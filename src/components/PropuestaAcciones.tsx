import { useState } from "react";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { ESTADO_CLIENTE, ESTADO_PROPUESTA, cop, fecha, fechaHora } from "../lib/format";
import type { EstadoCliente, Propuesta, Version } from "../lib/types";
import { Pill } from "./ui";

/** Estado, aprobación del gerente comercial y respuesta del cliente de una propuesta. */
export function PropuestaAcciones({ p, onCambio, compacto = false }: { p: Propuesta; onCambio: () => void; compacto?: boolean }) {
  const { puedeAprobar, nombre } = useSession();
  const [revisando, setRevisando] = useState(false);
  const [comentario, setComentario] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [versiones, setVersiones] = useState<Version[] | null>(null);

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
            <button type="button" className="small primary" disabled={ocupado} onClick={() => confirm("¿El cliente aceptó? La oportunidad pasa a Ganada.") && cliente("aceptada")}>
              Aceptada
            </button>
            <button type="button" className="small danger" disabled={ocupado} onClick={() => cliente("no_aceptada")}>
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
      {error && <div className="error">{error}</div>}
    </div>
  );
}
