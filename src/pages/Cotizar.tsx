import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import type { Configuracion, Contacto, Entidad, Oportunidad, Propuesta } from "../lib/types";
import { Cargando, ErrorBox, Pill } from "../components/ui";
import { ESTADO_PROPUESTA } from "../lib/format";
import { nitLegible } from "../lib/nit";
import { useLogoEmbebido, useMarca } from "../lib/marca";
import { useNombreEmpresa } from "../lib/nombreSistema";
import { buscarTratamiento, useTratamientos } from "../lib/tratamientos";

interface Datos {
  op: (Oportunidad & { entidades: Entidad | null }) | null;
  gerente: Contacto | null;
  config: Configuracion;
  propuesta: Propuesta | null;
}

/**
 * Abre el cotizador dentro del CRM. El cotizador conserva su lógica y su propuesta en Word;
 * el CRM le entrega la entidad, el gerente y las tarifas, y guarda la propuesta con su consecutivo.
 * Con modo="tarifas" solo muestra paquetes y tarifas (las edita el gerente comercial).
 */
export default function Cotizar({ modo = "propuesta" }: { modo?: "propuesta" | "tarifas" }) {
  const { id = "" } = useParams();
  const [sp, setSp] = useSearchParams();
  const empresa = useNombreEmpresa();
  const logoEmbebido = useLogoEmbebido(useMarca().logo);
  const tratamientos = useTratamientos();
  const propuestaId = sp.get("propuesta");
  const { perfil, perfiles, puedeAprobar, nombre } = useSession();
  const frame = useRef<HTMLIFrameElement>(null);
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [alto, setAlto] = useState(900);
  const [faltan, setFaltan] = useState<string[]>([]);
  const listo = useRef(false);

  // Cargar oportunidad, gerente, configuración y propuesta.
  useEffect(() => {
    let vivo = true;
    (async () => {
      setError("");
      const conf = await supabase.from("configuracion").select("*").eq("id", 1).single();
      if (conf.error) return vivo && setError(errorText(conf.error));
      if (modo === "tarifas") return vivo && setDatos({ op: null, gerente: null, config: conf.data as Configuracion, propuesta: null });
      const op = await supabase.from("oportunidades").select("*, entidades(*)").eq("id", id).maybeSingle();
      if (op.error || !op.data) return vivo && setError(op.error ? errorText(op.error) : "No encontré la oportunidad.");
      const o = op.data as Datos["op"];
      const g = await supabase.from("contactos").select("*").eq("entidad_id", o!.entidad_id).eq("es_gerente", true).maybeSingle();
      const f = await supabase.rpc("faltantes_para_proponer", { p_entidad: o!.entidad_id });
      if (vivo) setFaltan(((f.data as string[] | null) ?? []).filter(Boolean));
      let propuesta: Propuesta | null = null;
      if (propuestaId) {
        const p = await supabase.from("propuestas").select("*").eq("id", propuestaId).eq("oportunidad_id", id).maybeSingle();
        if (p.error || !p.data) return vivo && setError(p.error ? errorText(p.error) : "No encontré la propuesta.");
        propuesta = p.data as Propuesta;
      }
      if (vivo) setDatos({ op: o, gerente: (g.data as Contacto) ?? null, config: conf.data as Configuracion, propuesta });
    })();
    return () => {
      vivo = false;
    };
  }, [id, propuestaId, modo]);

  const aPropuestaCotizador = useCallback(
    (p: Propuesta) => ({
      id: p.id,
      num: p.numero,
      version: p.version,
      status: p.estado,
      snap: p.cotizacion,
      approvedBy: p.revisada_por ? nombre(p.revisada_por) : "",
      approvedAt: p.estado === "aprobada" ? p.revisada_en : null,
      comment: p.comentario,
      updated: p.actualizado_en,
    }),
    [nombre],
  );

  const quienAprobo = datos?.propuesta?.revisada_por ? perfiles.find((p) => p.id === datos.propuesta?.revisada_por) : undefined;
  const firmante =
    quienAprobo ??
    perfiles.find((p) => p.activo && p.rol === "director") ??
    perfiles.find((p) => p.activo && p.rol === "admin");
  const firmanteNombre = firmante ? firmante.nombre.trim() || firmante.correo : "";
  const firmanteCargo = firmante?.cargo.trim() ?? "";
  // Quien elabora: el que envió la propuesta (si ya existe) o quien la está haciendo ahora.
  const autor = (datos?.propuesta?.enviada_por && perfiles.find((p) => p.id === datos.propuesta?.enviada_por)) || perfil;
  const elaboradaPor = autor ? [autor.nombre.trim() || autor.correo, autor.cargo.trim()].filter(Boolean).join(" · ") : `Equipo comercial ${empresa}`;

  const enviarCarga = useCallback(() => {
    const w = frame.current?.contentWindow;
    if (!w || !datos || !listo.current) return;
    const e = datos.op?.entidades;
    const trat = buscarTratamiento(datos.gerente?.tratamiento, tratamientos);
    w.postMessage(
      {
        type: "paih:load",
        // Quien aprobó la propuesta o, si aún no se aprueba, el gerente comercial del equipo.
        brand: { empresa, logo: logoEmbebido },
        director: firmanteNombre || `Director comercial ${empresa}`,
        directorRole: firmanteCargo || datos.config.cargo_director,
        rates: datos.config.tarifas,
        tratamientos,
        canEditRates: modo === "tarifas" && puedeAprobar,
        entity: e
          ? {
              "ent-name": e.nombre,
              "ent-nit": nitLegible(e.nit),
              "ent-city": e.ciudad,
              "ent-type": e.tipo,
              "ent-level": e.complejidad,
              "ent-sites": String(e.sedes || 1),
              "ent-manager-trat": trat?.titulo ?? "",
              "ent-manager-trat-abrev": trat?.abrev ?? "",
              "ent-manager-genero": trat?.genero ?? "",
              "ent-manager": datos.gerente?.nombre ?? "",
              "ent-manager-role": datos.gerente?.cargo || "Gerente general",
              seller: elaboradaPor,
            }
          : {},
        proposal: datos.propuesta ? aPropuestaCotizador(datos.propuesta) : null,
      },
      window.location.origin,
    );
  }, [datos, tratamientos, modo, puedeAprobar, aPropuestaCotizador, firmanteNombre, firmanteCargo, elaboradaPor, empresa, logoEmbebido]);

  useEffect(() => {
    enviarCarga();
  }, [enviarCarga]);

  // Mensajes del cotizador.
  useEffect(() => {
    let tarifasTimer: number | undefined;
    const onMsg = async (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin || ev.source !== frame.current?.contentWindow) return;
      const m = ev.data ?? {};
      const responder = (x: object) => frame.current?.contentWindow?.postMessage(x, window.location.origin);
      if (m.type === "paih:ready") {
        listo.current = true;
        enviarCarga();
      } else if (m.type === "paih:height") {
        setAlto(Math.max(600, Math.min(20000, Number(m.height) || 900)) + 4);
      } else if (m.type === "paih:submit" && datos?.op) {
        const { data, error } = await supabase.rpc("enviar_propuesta", {
          p_oportunidad: datos.op.id,
          p_propuesta: m.proposalId || null,
          p_cotizacion: m.snap,
          p_resumen: m.summary,
        });
        if (error) return responder({ type: "paih:state", error: "No se pudo enviar: " + errorText(error) });
        // La base de datos puede haberla aprobado sola al guardar la versión: se lee de nuevo.
        const fresca = await supabase.from("propuestas").select("*").eq("id", (data as Propuesta).id).maybeSingle();
        const p = (fresca.data as Propuesta | null) ?? (data as Propuesta);
        if (p.auto_aprobada && p.estado === "aprobada") setAviso(`Propuesta ${p.numero} aprobada automáticamente: usa las tarifas vigentes y su descuento está dentro del límite. Ya puede descargarla y enviarla al gerente.`);
        setDatos((d) => (d ? { ...d, propuesta: p } : d));
        responder({ type: "paih:state", proposal: aPropuestaCotizador(p) });
        if (!propuestaId || propuestaId !== p.id) setSp({ propuesta: p.id }, { replace: true });
      } else if (m.type === "paih:rates" && modo === "tarifas" && puedeAprobar) {
        window.clearTimeout(tarifasTimer);
        tarifasTimer = window.setTimeout(async () => {
          const { error } = await supabase.from("configuracion").update({ tarifas: m.rates, actualizado_en: new Date().toISOString() }).eq("id", 1);
          setAviso(error ? "No se guardaron las tarifas: " + errorText(error) : "Tarifas guardadas para todo el equipo.");
        }, 300);
      }
    };
    window.addEventListener("message", onMsg);
    return () => {
      window.removeEventListener("message", onMsg);
      window.clearTimeout(tarifasTimer);
    };
  }, [datos, enviarCarga, aPropuestaCotizador, modo, puedeAprobar, propuestaId, setSp]);

  if (error) return <ErrorBox error={error} />;
  if (!datos) return <Cargando texto="Abriendo el cotizador…" />;
  const p = datos.propuesta;

  return (
    <>
      <div className="page-head">
        <div>
          {modo === "tarifas" ? (
            <>
              <div className="crumbs"><Link to="/configuracion">Configuración</Link></div>
              <h1>Paquetes y tarifas</h1>
              <p className="sub">{puedeAprobar ? "Los cambios se guardan solos y aplican a las propuestas nuevas de todo el equipo." : "Solo el gerente comercial puede cambiarlas."}</p>
            </>
          ) : (
            <>
              <div className="crumbs">
                <Link to="/embudo">Embudo</Link> › <Link to={`/oportunidades/${id}`}>{datos.op?.entidades?.nombre} · {datos.op?.titulo}</Link>
              </div>
              <h1>{p ? `Propuesta ${p.numero}${p.version > 1 ? " v" + p.version : ""}` : "Nueva propuesta"}</h1>
              <p className="sub">
                {p ? <Pill estado={p.estado}>{ESTADO_PROPUESTA[p.estado]}</Pill> : "Al enviarla a aprobación recibe su consecutivo."}
              </p>
            </>
          )}
        </div>
        {modo === "propuesta" && (
          <div className="actions">
            <Link className="btn" to={`/oportunidades/${id}`}>Volver a la oportunidad</Link>
          </div>
        )}
      </div>
      {modo === "propuesta" && !p && faltan.length > 0 && ["prospecto", "contacto", "demo"].includes(datos.op?.etapa ?? "") && (
        <div className="warnbox">
          Para enviar la propuesta a aprobación falta registrar {faltan.join(" y ")}. <Link to={`/entidades/${datos.op?.entidad_id}`}>Complételo en la entidad</Link> antes de enviarla.
        </div>
      )}
      {modo === "propuesta" && !datos.gerente && !p && faltan.length === 0 && (
        <div className="warnbox">
          Esta entidad no tiene gerente registrado. <Link to={`/entidades/${datos.op?.entidad_id}`}>Agréguelo</Link> para que la propuesta salga a su nombre, o escríbalo en el cotizador.
        </div>
      )}
      {aviso && <div className="okbox" role="status">{aviso}</div>}
      <iframe
        ref={frame}
        title={`Cotizador ${empresa}`}
        className="cotizador-frame"
        src={`/cotizador/index.html?crm=${modo === "tarifas" ? "tarifas" : "1"}`}
        style={{ height: alto }}
        onLoad={() => {
          listo.current = true;
          enviarCarga();
        }}
      />
    </>
  );
}
