import { useEffect, useMemo, useState } from "react";
import { Modal } from "./ui";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { cop, fecha } from "../lib/format";
import { CATEGORIAS, formatoNumero, nombreVariable, numeroWhatsApp, vistaPrevia, type PlantillaWhatsApp } from "../lib/whatsapp";
import { useTratamientos, variablesTratamiento } from "../lib/tratamientos";
import type { Contacto, Entidad, Propuesta } from "../lib/types";
import { useNombreEmpresa } from "../lib/nombreSistema";

type ContactoWA = Contacto & { whatsapp_autoriza?: boolean };

/**
 * Enviar una plantilla aprobada por Meta a un contacto de la entidad (o a un número que ya escribió).
 * El CRM llena los datos de cada {{n}}; el comercial los revisa antes de enviar.
 */
export function WhatsAppForm({
  abierto,
  entidadId,
  oportunidadId,
  oportunidadValor,
  telefono,
  onCerrar,
  onEnviado,
}: {
  abierto: boolean;
  entidadId: string | null;
  oportunidadId?: string | null;
  oportunidadValor?: number;
  /** Para una conversación sin contacto: el número que escribió. */
  telefono?: string | null;
  onCerrar: () => void;
  onEnviado: (r: { contactoId: string | null; plantilla: string; texto: string }) => void;
}) {
  const empresa = useNombreEmpresa();
  const { perfil } = useSession();
  const tratamientos = useTratamientos();
  const [plantillas, setPlantillas] = useState<PlantillaWhatsApp[]>([]);
  const [contactos, setContactos] = useState<ContactoWA[]>([]);
  const [entidad, setEntidad] = useState<Pick<Entidad, "nombre" | "ciudad"> | null>(null);
  const [propuesta, setPropuesta] = useState<Propuesta | null>(null);
  const [enlace, setEnlace] = useState("");
  const [plantillaId, setPlantillaId] = useState("");
  const [contactoId, setContactoId] = useState("");
  const [valores, setValores] = useState<string[]>([]);
  const [autoriza, setAutoriza] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!abierto) return;
    setError("");
    setAutoriza(false);
    let vivo = true;
    (async () => {
      const [pl, cs, en, pr] = await Promise.all([
        supabase.from("whatsapp_plantillas").select("*").eq("uso", "clientes").eq("activa", true).order("titulo"),
        entidadId
          ? supabase.from("contactos").select("*").eq("entidad_id", entidadId).order("es_gerente", { ascending: false }).order("nombre")
          : Promise.resolve({ data: [] as ContactoWA[], error: null }),
        entidadId ? supabase.from("entidades").select("nombre,ciudad").eq("id", entidadId).maybeSingle() : Promise.resolve({ data: null, error: null }),
        oportunidadId
          ? supabase.from("propuestas").select("*").eq("oportunidad_id", oportunidadId).eq("estado", "aprobada").order("creado_en", { ascending: false }).limit(1).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);
      if (!vivo) return;
      const lista = (pl.data as PlantillaWhatsApp[] | null) ?? [];
      setPlantillas(lista);
      setPlantillaId((p) => (lista.some((x) => x.id === p) ? p : lista[0]?.id ?? ""));
      const cl = ((cs.data as ContactoWA[] | null) ?? []).filter((c) => numeroWhatsApp(c.telefono));
      setContactos(cl);
      const deTel = telefono ? cl.find((c) => numeroWhatsApp(c.telefono) === telefono) : null;
      setContactoId(deTel?.id ?? (telefono ? "" : (cl.find((c) => c.es_gerente) ?? cl[0])?.id ?? ""));
      setEntidad((en.data as Pick<Entidad, "nombre" | "ciudad"> | null) ?? null);
      setPropuesta((pr.data as Propuesta | null) ?? null);
      if (pr.data) {
        const { data } = await supabase.from("propuesta_enlaces").select("token").eq("propuesta_id", (pr.data as Propuesta).id).eq("activo", true).maybeSingle();
        if (vivo) setEnlace(data ? `${window.location.origin}/propuesta/${(data as { token: string }).token}` : "");
      } else setEnlace("");
      if (pl.error) setError(errorText(pl.error));
    })();
    return () => {
      vivo = false;
    };
  }, [abierto, entidadId, oportunidadId, telefono]);

  const plantilla = plantillas.find((p) => p.id === plantillaId) ?? null;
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
      valor_mensual: propuesta ? cop(propuesta.valor_mensual) : oportunidadValor ? cop(oportunidadValor) : "",
      vigencia: propuesta?.vigente_hasta ? fecha(propuesta.vigente_hasta) : "",
      enlace_propuesta: enlace,
    }),
    [contacto, tratamientos, entidad, perfil, propuesta, oportunidadValor, enlace],
  );

  // Al cambiar de plantilla o de contacto se vuelven a llenar los datos.
  useEffect(() => {
    if (plantilla) setValores(plantilla.variables.map((v) => datos[v] ?? ""));
  }, [plantilla, datos]);

  const destino = contacto ? numeroWhatsApp(contacto.telefono) : telefono ?? null;
  const pideAutorizacion = !!contacto && !contacto.whatsapp_autoriza;

  const enviar = async () => {
    setError("");
    if (!plantilla) return setError("No hay plantillas activas. El gerente comercial las activa en WhatsApp › Plantillas cuando Meta las aprueba.");
    if (!destino) return setError("Elija un contacto con celular.");
    if (valores.some((v) => !v.trim())) return setError("Llene todos los datos de la plantilla.");
    if (pideAutorizacion && !autoriza) return setError(`Confirme que ${contacto!.nombre} aceptó recibir mensajes por WhatsApp.`);
    setOcupado(true);
    const { error } = await supabase.rpc("whatsapp_enviar_plantilla", {
      p_plantilla: plantilla.id,
      p_parametros: valores,
      p_contacto: contacto?.id ?? null,
      p_oportunidad: oportunidadId ?? null,
      p_telefono: contacto ? null : telefono ?? null,
      p_autoriza: autoriza,
    });
    setOcupado(false);
    if (error) return setError(errorText(error));
    onEnviado({ contactoId: contacto?.id ?? null, plantilla: plantilla.titulo, texto: vistaPrevia(plantilla.cuerpo, valores) });
  };

  return (
    <Modal titulo="Enviar WhatsApp" abierto={abierto} onCerrar={onCerrar} onEnviar={enviar} textoEnviar="Enviar por WhatsApp" ocupado={ocupado} error={error}>
      {plantillas.length === 0 ? (
        <p className="note">
          Aún no hay plantillas activas. Meta solo deja escribir primero a un cliente con una plantilla aprobada; el gerente comercial las activa en
          WhatsApp › Plantillas.
        </p>
      ) : (
        <>
          <div className="row">
            <label className="grow">
              Para
              <select value={contactoId} onChange={(e) => setContactoId(e.target.value)}>
                {telefono && !contactos.some((c) => numeroWhatsApp(c.telefono) === telefono) && <option value="">{formatoNumero(telefono)}</option>}
                {contactos.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                    {c.cargo ? ` · ${c.cargo}` : ""} · {formatoNumero(numeroWhatsApp(c.telefono)!)}
                  </option>
                ))}
              </select>
            </label>
            <label className="grow">
              Plantilla
              <select value={plantillaId} onChange={(e) => setPlantillaId(e.target.value)}>
                {plantillas.map((p) => (
                  <option key={p.id} value={p.id}>{p.titulo}</option>
                ))}
              </select>
            </label>
          </div>
          {!destino && <p className="note">Ningún contacto de esta entidad tiene celular. Agréguelo en la entidad (por ejemplo 300 123 4567).</p>}
          {plantilla && (
            <>
              <p className="note">{CATEGORIAS[plantilla.categoria]}</p>
              {plantilla.variables.map((v, i) => (
                <label key={i}>
                  {`{{${i + 1}}}`} · {nombreVariable(v)}
                  <input value={valores[i] ?? ""} maxLength={300} onChange={(e) => setValores((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))} />
                </label>
              ))}
              <div className="wa-burbuja saliente" aria-label="Vista previa">{vistaPrevia(plantilla.cuerpo, valores)}</div>
            </>
          )}
          {pideAutorizacion && (
            <label className="check">
              <input type="checkbox" checked={autoriza} onChange={(e) => setAutoriza(e.target.checked)} />
              {contacto!.nombre} aceptó recibir mensajes de {empresa} por WhatsApp (queda registrado con su nombre y la fecha).
            </label>
          )}
        </>
      )}
    </Modal>
  );
}
