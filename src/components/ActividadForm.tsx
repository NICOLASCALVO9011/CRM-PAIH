import { useEffect, useState } from "react";
import { Modal } from "./ui";
import { Ayuda } from "./Ayuda";
import { PerdidaCampos, columnasPerdida, perdidaVacia, type DatosPerdida } from "./forms";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { CANALES, RESULTADOS, TIPOS_TAREA, canalDeTarea, etapaFinal, hoy, sumarDias } from "../lib/format";
import type { Canal, Contacto, Oportunidad, ResultadoActividad, Tarea } from "../lib/types";

/** Atajos para fechar el próximo paso. */
const PLAZOS = [
  { d: 1, t: "Mañana" },
  { d: 3, t: "En 3 días" },
  { d: 7, t: "En una semana" },
  { d: 14, t: "En 2 semanas" },
  { d: 30, t: "En un mes" },
];

/** Título sugerido para el próximo paso según el resultado. */
function sugerencia(r: ResultadoActividad | "", etapa: Oportunidad["etapa"] | undefined) {
  if (r === "sin_respuesta") return "Volver a intentar el contacto";
  if (r === "objecion") return "Responder la objeción con información";
  if (r === "no_interesado") return "Buscar a otra persona de la entidad";
  if (etapa === "prospecto" || etapa === "contacto") return "Agendar la demo del tablero";
  if (etapa === "demo") return "Enviar la propuesta";
  if (etapa === "propuesta") return "Hacer seguimiento a la propuesta";
  if (etapa === "negociacion") return "Cerrar acuerdo con el gerente";
  return "";
}

/**
 * Registra una llamada, visita, correo, reunión o demo con su resultado y agenda el próximo paso.
 * Si viene una tarea, la actividad la cumple (la marca hecha con el resumen como resultado).
 */
export function ActividadForm({
  abierto,
  oportunidadId,
  tarea,
  inicial,
  onCerrar,
  onGuardado,
}: {
  abierto: boolean;
  oportunidadId: string | null;
  tarea?: Tarea | null;
  /** Valores con los que empieza el formulario (por ejemplo, tras escribir un correo). */
  inicial?: { canal: Canal; detalle: string; contactoId: string | null } | null;
  onCerrar: () => void;
  onGuardado: () => void;
}) {
  const { session, perfiles } = useSession();
  const [op, setOp] = useState<Pick<Oportunidad, "id" | "titulo" | "etapa" | "entidad_id" | "responsable_id"> | null>(null);
  const [contactos, setContactos] = useState<Contacto[]>([]);
  const [pendientes, setPendientes] = useState<{ id: string; cadencia_hasta_respuesta: boolean }[]>([]);

  const [canal, setCanal] = useState<Canal>("llamada");
  const [contacto, setContacto] = useState("");
  const [resultado, setResultado] = useState<ResultadoActividad | "">("");
  const [detalle, setDetalle] = useState("");
  const [agendar, setAgendar] = useState(true);
  const [sigTitulo, setSigTitulo] = useState("");
  const [sigTituloTocado, setSigTituloTocado] = useState(false);
  const [sigTipo, setSigTipo] = useState<Tarea["tipo"]>("llamada");
  const [sigVence, setSigVence] = useState(sumarDias(hoy(), 3));
  const [sigResp, setSigResp] = useState<string | null>(null);
  /** Con «No está interesado»: cerrar como perdida (recomendado) o seguir intentando con un próximo paso. */
  const [cierre, setCierre] = useState<"perdida" | "seguir">("perdida");
  const [perdida, setPerdida] = useState<DatosPerdida>(perdidaVacia());
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (!abierto || !oportunidadId) return;
    setCanal(inicial?.canal ?? (tarea ? canalDeTarea(tarea.tipo) : "llamada"));
    setContacto("");
    setResultado(inicial ? "sin_respuesta" : "");
    setDetalle(inicial?.detalle ?? "");
    setAgendar(true);
    setSigTitulo("");
    setSigTituloTocado(false);
    setSigTipo("llamada");
    setSigVence(sumarDias(hoy(), 3));
    setCierre("perdida");
    setPerdida(perdidaVacia());
    setError("");
    setOcupado(false);
    setOp(null);
    setContactos([]);
    let vivo = true;
    (async () => {
      const { data: o } = await supabase.from("oportunidades").select("id,titulo,etapa,entidad_id,responsable_id").eq("id", oportunidadId).maybeSingle();
      if (!vivo || !o) return;
      const opo = o as Pick<Oportunidad, "id" | "titulo" | "etapa" | "entidad_id" | "responsable_id">;
      setOp(opo);
      setSigResp(opo.responsable_id ?? session?.user.id ?? null);
      const [{ data: cs }, { data: pend }] = await Promise.all([
        supabase.from("contactos").select("*").eq("entidad_id", opo.entidad_id).order("es_gerente", { ascending: false }).order("nombre"),
        supabase.from("tareas").select("id,cadencia_hasta_respuesta").eq("oportunidad_id", opo.id).eq("hecha", false).neq("id", tarea?.id ?? "00000000-0000-0000-0000-000000000000"),
      ]);
      if (!vivo) return;
      const lista = (cs as Contacto[] | null) ?? [];
      setContactos(lista);
      setContacto(inicial?.contactoId ?? lista.find((c) => c.es_gerente)?.id ?? lista[0]?.id ?? "");
      setPendientes((pend as { id: string; cadencia_hasta_respuesta: boolean }[] | null) ?? []);
      setAgendar(!etapaFinal(opo.etapa));
    })();
    return () => {
      vivo = false;
    };
  }, [abierto, oportunidadId, tarea?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mientras no lo escriban, el próximo paso se sugiere según el resultado y la etapa.
  useEffect(() => {
    if (!sigTituloTocado) setSigTitulo(sugerencia(resultado, op?.etapa));
  }, [resultado, op?.etapa, sigTituloTocado]);

  const cerrada = op ? etapaFinal(op.etapa) : false;
  // Si el cliente respondió, los recordatorios «hasta que responda» se cancelan y no cuentan como próximo paso.
  const otrasPendientes = pendientes.filter((t) => !(resultado && resultado !== "sin_respuesta" && t.cadencia_hasta_respuesta)).length;
  const seCancelan = resultado && resultado !== "sin_respuesta" ? pendientes.filter((t) => t.cadencia_hasta_respuesta).length : 0;
  // «No está interesado» en una oportunidad abierta: por defecto se cierra como perdida y no se pide próximo paso.
  const cerrarPerdida = !cerrada && resultado === "no_interesado" && cierre === "perdida";
  const pasoObligatorio = !cerrada && otrasPendientes === 0 && !cerrarPerdida;
  const pideAgendar = !cerrarPerdida && (agendar || pasoObligatorio);

  const enviar = async () => {
    if (!op) return;
    if (!resultado) return setError("Elija el resultado.");
    if (detalle.trim().length < 3) return setError("Escriba brevemente qué pasó.");
    if (cerrarPerdida) {
      const r = columnasPerdida(perdida);
      if ("error" in r) return setError(r.error);
      setOcupado(true);
      setError("");
      const { error } = await supabase.rpc("registrar_no_interesado", {
        p_oportunidad: op.id,
        p_canal: canal,
        p_detalle: detalle.trim(),
        p_contacto: contacto || null,
        p_tarea: tarea?.id ?? null,
        p_perdida: { motivo: perdida.motivo, competidor: perdida.competidor.trim(), reactivar_en: perdida.reactivar ? perdida.reactivar_en : null },
      });
      setOcupado(false);
      if (error) return setError(errorText(error));
      onGuardado();
      return;
    }
    if (pideAgendar) {
      if (!sigTitulo.trim()) return setError("Escriba cuál es el próximo paso.");
      if (!sigVence || sigVence < hoy()) return setError("El próximo paso necesita una fecha de hoy en adelante.");
    }
    setOcupado(true);
    setError("");
    const { error } = await supabase.rpc("registrar_actividad", {
      p_oportunidad: op.id,
      p_canal: canal,
      p_resultado: resultado,
      p_detalle: detalle.trim(),
      p_contacto: contacto || null,
      p_tarea: tarea?.id ?? null,
      p_siguiente: pideAgendar ? { titulo: sigTitulo.trim(), tipo: sigTipo, vence: sigVence, responsable_id: sigResp } : null,
    });
    setOcupado(false);
    if (error) return setError(errorText(error));
    onGuardado();
  };

  return (
    <Modal
      titulo={tarea ? "Cumplir tarea: " + tarea.titulo : "Registrar actividad"}
      abierto={abierto}
      onCerrar={onCerrar}
      onEnviar={enviar}
      ocupado={ocupado || !op}
      error={error}
      textoEnviar={
        cerrarPerdida ? (tarea ? "Marcar hecha y cerrar como perdida" : "Guardar y cerrar como perdida") : tarea ? "Marcar hecha y guardar" : "Guardar actividad"
      }
    >
      {op && <p className="note" style={{ marginTop: 0 }}>{op.titulo}</p>}
      <div className="row">
        <label className="grow">
          Cómo fue
          <select value={canal} onChange={(e) => setCanal(e.target.value as Canal)}>
            {Object.entries(CANALES).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="grow">
          Con quién
          <select value={contacto} onChange={(e) => setContacto(e.target.value)}>
            <option value="">Sin contacto específico</option>
            {contactos.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
                {c.cargo ? " · " + c.cargo : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="opciones">
        <legend>Resultado</legend>
        {(Object.keys(RESULTADOS) as ResultadoActividad[]).map((k) => (
          <label key={k} className={"opcion" + (resultado === k ? " activa" : "")} style={{ ["--c" as string]: RESULTADOS[k].color }}>
            <input type="radio" name="resultado" value={k} checked={resultado === k} onChange={() => setResultado(k)} />
            {RESULTADOS[k].nombre}
          </label>
        ))}
      </fieldset>
      <label>
        Qué pasó
        <textarea value={detalle} onChange={(e) => setDetalle(e.target.value)} placeholder="Qué se habló, acuerdos, objeciones, quién más participa…" maxLength={5000} required />
      </label>

      {!cerrada && resultado === "no_interesado" && (
        <fieldset className="opciones">
          <legend>
            ¿Qué hacemos con la oportunidad?
            <Ayuda id="actividad.no_interesado" />
          </legend>
          <label className={"opcion" + (cierre === "perdida" ? " activa" : "")} style={{ ["--c" as string]: "var(--bad)" }}>
            <input type="radio" name="cierre" checked={cierre === "perdida"} onChange={() => setCierre("perdida")} />
            Cerrarla como perdida (recomendado)
          </label>
          <label className={"opcion" + (cierre === "seguir" ? " activa" : "")} style={{ ["--c" as string]: "var(--teal)" }}>
            <input type="radio" name="cierre" checked={cierre === "seguir"} onChange={() => setCierre("seguir")} />
            Seguir intentando (otra persona u otro momento)
          </label>
        </fieldset>
      )}

      {cerrarPerdida ? (
        <div className="proximo">
          <div className="proximo-head">
            <b>Cerrar como perdida</b>
            <span className="note">No se pide próximo paso y se cierran las tareas pendientes de esta oportunidad.</span>
          </div>
          <PerdidaCampos v={perdida} onChange={setPerdida} sinComentario />
        </div>
      ) : (
        <div className="proximo">
          <div className="proximo-head">
            <b>Próximo paso</b>
            {cerrada ? (
              <label className="check">
                <input type="checkbox" checked={agendar} onChange={(e) => setAgendar(e.target.checked)} /> Agendar uno (la oportunidad está cerrada)
              </label>
            ) : otrasPendientes > 0 ? (
              <label className="check">
                <input type="checkbox" checked={agendar} onChange={(e) => setAgendar(e.target.checked)} /> Agendar uno nuevo
                <span className="note"> (ya tiene {otrasPendientes === 1 ? "otra tarea pendiente" : `${otrasPendientes} tareas pendientes`})</span>
              </label>
            ) : (
              <span className="note">Obligatorio: toda oportunidad abierta debe tener una tarea pendiente.</span>
            )}
          </div>
          {seCancelan > 0 && (
            <p className="note" style={{ margin: 0 }}>
              Como el cliente respondió, se cancelan {seCancelan === 1 ? "1 recordatorio automático" : `${seCancelan} recordatorios automáticos`} de la etapa.
            </p>
          )}
          {pideAgendar && (
            <>
              <label>
                Qué sigue
                <input
                  value={sigTitulo}
                  onChange={(e) => {
                    setSigTitulo(e.target.value);
                    setSigTituloTocado(true);
                  }}
                  placeholder="Llamar al gerente para agendar la demo"
                  maxLength={300}
                />
              </label>
              <div className="row">
                <label className="grow">
                  Tipo
                  <select value={sigTipo} onChange={(e) => setSigTipo(e.target.value as Tarea["tipo"])}>
                    {Object.entries(TIPOS_TAREA).map(([k, t]) => (
                      <option key={k} value={k}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grow">
                  Fecha
                  <input type="date" value={sigVence} min={hoy()} onChange={(e) => setSigVence(e.target.value)} />
                </label>
                <label className="grow">
                  Responsable
                  <select value={sigResp ?? ""} onChange={(e) => setSigResp(e.target.value || null)}>
                    {perfiles
                      .filter((p) => p.activo || p.id === sigResp)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nombre || p.correo}
                        </option>
                      ))}
                  </select>
                </label>
              </div>
              <div className="atajos">
                {PLAZOS.map((p) => (
                  <button type="button" key={p.d} className={sigVence === sumarDias(hoy(), p.d) ? "activo" : ""} onClick={() => setSigVence(sumarDias(hoy(), p.d))}>
                    {p.t}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
