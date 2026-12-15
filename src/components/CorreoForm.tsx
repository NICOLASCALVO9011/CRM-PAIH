import { useEffect, useMemo, useState } from "react";
import { Modal } from "./ui";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { cop, etapa as etapaDe, fecha } from "../lib/format";
import { enlaceCorreo, llenar, type PlantillaCorreo } from "../lib/plantillas";
import { useTratamientos, variablesTratamiento } from "../lib/tratamientos";
import type { Contacto, Entidad, Oportunidad, Propuesta } from "../lib/types";

/**
 * Escribir un correo al cliente con una plantilla: el CRM llena los datos y lo abre en el correo
 * del comercial. Al confirmar que lo envió, se pasa a registrar la actividad.
 */
export function CorreoForm({
  abierto,
  oportunidad,
  onCerrar,
  onEnviado,
  borrador,
}: {
  abierto: boolean;
  oportunidad: Oportunidad;
  onCerrar: () => void;
  onEnviado: (r: { contactoId: string | null; asunto: string; para: string }) => void;
  /** Texto ya redactado (por el asistente con IA): se usa en lugar de la plantilla hasta que se elija una. */
  borrador?: { destinatario: string; asunto: string; cuerpo: string } | null;
}) {
  const { perfil } = useSession();
  const tratamientos = useTratamientos();
  const [plantillas, setPlantillas] = useState<PlantillaCorreo[]>([]);
  const [enlace, setEnlace] = useState("");
  const [contactos, setContactos] = useState<Contacto[]>([]);
  const [entidad, setEntidad] = useState<Pick<Entidad, "nombre" | "ciudad"> | null>(null);
  const [propuesta, setPropuesta] = useState<Propuesta | null>(null);
  const [plantillaId, setPlantillaId] = useState("");
  const [contactoId, setContactoId] = useState("");
  const [asunto, setAsunto] = useState("");
  const [cuerpo, setCuerpo] = useState("");
  const [abiertoEnCorreo, setAbiertoEnCorreo] = useState(false);
  const [conBorrador, setConBorrador] = useState(false);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!abierto) return;
    setAbiertoEnCorreo(false);
    setConBorrador(!!borrador);
    if (borrador) {
      setAsunto(borrador.asunto);
      setCuerpo(borrador.cuerpo);
    }
    setAviso("");
    setError("");
    let vivo = true;
    (async () => {
      const [pl, cs, en, pr] = await Promise.all([
        supabase.from("plantillas_correo").select("*").eq("activa", true).order("orden").order("nombre"),
        supabase.from("contactos").select("*").eq("entidad_id", oportunidad.entidad_id).order("es_gerente", { ascending: false }).order("nombre"),
        supabase.from("entidades").select("nombre,ciudad").eq("id", oportunidad.entidad_id).maybeSingle(),
        supabase
          .from("propuestas")
          .select("*")
          .eq("oportunidad_id", oportunidad.id)
          .in("estado", ["aprobada"])
          .order("creado_en", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
      if (!vivo) return;
      const lista = (pl.data as PlantillaCorreo[] | null) ?? [];
      setPlantillas(lista);
      const cl = (cs.data as Contacto[] | null) ?? [];
      setContactos(cl);
      setEntidad((en.data as Pick<Entidad, "nombre" | "ciudad"> | null) ?? null);
      setPropuesta((pr.data as Propuesta | null) ?? null);
      if (pr.data) {
        const { data: en } = await supabase.from("propuesta_enlaces").select("token").eq("propuesta_id", (pr.data as Propuesta).id).eq("activo", true).maybeSingle();
        if (vivo) setEnlace(en ? `${window.location.origin}/propuesta/${(en as { token: string }).token}` : "");
      } else setEnlace("");
      const nombreBorrador = borrador?.destinatario.trim().toLowerCase() ?? "";
      const delBorrador = nombreBorrador ? cl.find((c) => nombreBorrador.includes(c.nombre.trim().toLowerCase()) || c.nombre.trim().toLowerCase().includes(nombreBorrador)) : undefined;
      const conCorreo = delBorrador ?? cl.find((c) => c.es_gerente && c.correo) ?? cl.find((c) => c.correo) ?? cl[0];
      setContactoId(conCorreo?.id ?? "");
      // Primero la plantilla de la etapa actual; si no hay, la primera.
      setPlantillaId((lista.find((p) => p.etapa === oportunidad.etapa) ?? lista[0])?.id ?? "");
      if (pl.error) setError("No pude cargar las plantillas.");
    })();
    return () => {
      vivo = false;
    };
  }, [abierto, oportunidad.id, oportunidad.entidad_id, oportunidad.etapa]); // eslint-disable-line react-hooks/exhaustive-deps

  const contacto = contactos.find((c) => c.id === contactoId) ?? null;
  const datos = useMemo<Record<string, string>>(
    () => ({
      ...variablesTratamiento(contacto, tratamientos),
      gerente: contacto?.nombre ?? "",
      gerente_cargo: contacto?.cargo ?? "",
      entidad: entidad?.nombre ?? "",
      ciudad: entidad?.ciudad ?? "",
      comercial: perfil?.nombre ?? "",
      comercial_cargo: perfil?.cargo ?? "",
      propuesta: propuesta ? propuesta.numero + (propuesta.version > 1 ? " v" + propuesta.version : "") : "",
      valor_mensual: propuesta ? cop(propuesta.valor_mensual) : oportunidad.valor_mensual ? cop(oportunidad.valor_mensual) : "",
      vigencia: propuesta?.vigente_hasta ? fecha(propuesta.vigente_hasta) : "",
      enlace_propuesta: enlace,
    }),
    [contacto, tratamientos, entidad, perfil, propuesta, oportunidad.valor_mensual, enlace],
  );

  // Al cambiar de plantilla o de destinatario se vuelve a llenar el texto.
  useEffect(() => {
    const p = plantillas.find((x) => x.id === plantillaId);
    if (!p || conBorrador) return;
    setAsunto(llenar(p.asunto, datos));
    setCuerpo(llenar(p.cuerpo, datos));
  }, [plantillaId, plantillas, datos, conBorrador]);

  const faltan = [...new Set([...(asunto + cuerpo).matchAll(/\[([a-z_]+)\]/g)].map((m) => m[1]))];
  const para = contacto?.correo ?? "";

  const abrir = () => {
    if (!asunto.trim() || !cuerpo.trim()) return setError("Escriba el asunto y el texto.");
    setError("");
    window.location.href = enlaceCorreo(para, asunto, cuerpo);
    setAbiertoEnCorreo(true);
  };
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(`Asunto: ${asunto}\n\n${cuerpo}`);
      setAviso("Texto copiado. Péguelo en su correo.");
      setAbiertoEnCorreo(true);
    } catch {
      setAviso("No se pudo copiar: seleccione el texto y cópielo a mano.");
    }
  };

  return (
    <Modal
      titulo="Escribir correo al cliente"
      abierto={abierto}
      onCerrar={onCerrar}
      onEnviar={() => (abiertoEnCorreo ? onEnviado({ contactoId: contactoId || null, asunto, para }) : abrir())}
      textoEnviar={abiertoEnCorreo ? "Ya lo envié: registrar actividad" : "Abrir en mi correo"}
      error={error}
      extra={
        <button type="button" onClick={copiar}>
          Copiar texto
        </button>
      }
    >
      {!plantillas.length && !conBorrador && !borrador ? (
        <p className="note">No hay plantillas activas. El gerente comercial las crea en Configuración.</p>
      ) : (
        <>
          {conBorrador && <div className="okbox">Texto redactado por el asistente con IA. Revíselo y ajústelo antes de enviarlo.</div>}
          <div className="row">
            <label className="grow">
              Plantilla
              <select
                value={conBorrador ? "" : plantillaId}
                onChange={(e) => {
                  setConBorrador(false);
                  setPlantillaId(e.target.value);
                }}
              >
                {conBorrador && <option value="">Borrador del asistente IA</option>}
                {plantillas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                    {p.etapa ? ` · ${etapaDe(p.etapa).nombre}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="grow">
              Para
              <select value={contactoId} onChange={(e) => setContactoId(e.target.value)}>
                {!contactos.length && <option value="">Sin contactos registrados</option>}
                {contactos.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                    {c.correo ? ` · ${c.correo}` : " · sin correo"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {contacto && !contacto.correo && <div className="warnbox">Este contacto no tiene correo: escríbalo en su correo antes de enviar, o regístrelo en la entidad.</div>}
          <label>
            Asunto
            <input value={asunto} onChange={(e) => setAsunto(e.target.value)} maxLength={200} />
          </label>
          <label>
            Texto
            <textarea value={cuerpo} onChange={(e) => setCuerpo(e.target.value)} rows={12} maxLength={5000} />
          </label>
          {faltan.length > 0 && <div className="warnbox">Complete a mano lo que está entre corchetes: {faltan.map((f) => `[${f}]`).join(", ")}.</div>}
          {propuesta && <p className="note">Recuerde adjuntar el Word de la propuesta {datos.propuesta} (se descarga desde el cotizador).</p>}
          {abiertoEnCorreo && (
            <div className="okbox" role="status">
              {aviso || "Se abrió su programa de correo con el texto listo."} Cuando lo envíe, registre la actividad para dejarla en el historial y agendar el próximo paso.
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
