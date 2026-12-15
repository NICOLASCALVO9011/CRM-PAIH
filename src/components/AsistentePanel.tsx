import { useState } from "react";
import { Link } from "react-router-dom";
import { Panel } from "./ui";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { TIPOS_TAREA, fecha, fechaHora } from "../lib/format";
import { enDias, pedirAsistente, type AnalisisIA, type CorreoIA, type EstadoIA, type PasoIA, type UsoIA } from "../lib/asistente";

/**
 * Asistente con IA dentro de la oportunidad: resumen, riesgos, siguiente paso (se vuelve tarea en un clic)
 * y borrador de correo (se abre en «Escribir correo» para revisarlo y enviarlo).
 */
export function AsistentePanel({
  oportunidadId,
  onCrearTarea,
  onUsarCorreo,
}: {
  oportunidadId: string;
  onCrearTarea: (paso: PasoIA & { vence: string }) => void;
  onUsarCorreo: (correo: CorreoIA) => void;
}) {
  const { nombre, puedeAprobar } = useSession();
  const estado = useQuery(() => supabase.rpc("asistente_estado"), []);
  const usos = useQuery(
    () =>
      supabase
        .from("asistente_uso")
        .select("id,creado_en,perfil_id,oportunidad_id,tipo,indicacion,estado,modelo,resultado")
        .eq("oportunidad_id", oportunidadId)
        .eq("estado", "listo")
        .order("creado_en", { ascending: false })
        .limit(10),
    [oportunidadId],
  );
  const [pidiendo, setPidiendo] = useState<"" | "analisis" | "correo">("");
  const [escribir, setEscribir] = useState(false);
  const [indicacion, setIndicacion] = useState("");
  const [error, setError] = useState("");

  const e = estado.data as EstadoIA | null;
  // Sin la migración, sin permiso o con el asistente apagado no se muestra (salvo el aviso a la gerencia).
  if (!e || !e.permiso) return null;
  if (!e.activo) {
    if (!puedeAprobar) return null;
    return (
      <Panel titulo="Asistente IA" color="teal">
        <p className="note">
          Está apagado. Enciéndalo en <Link to="/configuracion?pestana=asistente">Configuración › Asistente IA</Link> después de poner la clave de Anthropic en Cloudflare.
        </p>
      </Panel>
    );
  }

  const lista = (usos.data as UsoIA[] | null) ?? [];
  const analisis = lista.find((u) => u.tipo === "analisis");
  const correo = lista.find((u) => u.tipo === "correo");
  const quedanHoy = Math.max(0, e.tope_dia - e.usadas_hoy);
  const sinCupo = quedanHoy === 0 || e.usadas_mes >= e.tope_mes;

  const pedir = async (tipo: "analisis" | "correo") => {
    setError("");
    setPidiendo(tipo);
    try {
      await pedirAsistente(oportunidadId, tipo, tipo === "correo" ? indicacion.trim() : "");
      if (tipo === "correo") {
        setEscribir(false);
        setIndicacion("");
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPidiendo("");
      usos.reload();
      estado.reload();
    }
  };

  const a = analisis?.resultado as AnalisisIA | undefined;
  const c = correo?.resultado as CorreoIA | undefined;
  // Si el correo suelto es más reciente que el análisis, se muestra ese; si no, el del análisis.
  const correoMostrar = c && (!analisis || correo!.creado_en > analisis.creado_en) ? { c, u: correo! } : a ? { c: a.correo, u: analisis! } : null;

  return (
    <Panel titulo="Asistente IA" color="teal">
      <div className="asistente">
        <div className="actions">
          <button type="button" className="navy" disabled={!!pidiendo || sinCupo} onClick={() => pedir("analisis")}>
            {pidiendo === "analisis" ? "Analizando…" : a ? "Volver a analizar" : "Analizar oportunidad"}
          </button>
          <button type="button" disabled={!!pidiendo || sinCupo} onClick={() => setEscribir((v) => !v)}>
            Redactar correo
          </button>
        </div>
        {escribir && (
          <div className="row">
            <label className="grow">
              ¿Para qué es el correo? (opcional)
              <input
                value={indicacion}
                maxLength={500}
                onChange={(ev) => setIndicacion(ev.target.value)}
                placeholder="Ej.: agradecer la demo y proponer reunión con el comité"
                onKeyDown={(ev) => ev.key === "Enter" && (ev.preventDefault(), pedir("correo"))}
              />
            </label>
            <button type="button" className="primary" disabled={!!pidiendo} onClick={() => pedir("correo")}>
              {pidiendo === "correo" ? "Redactando…" : "Redactar"}
            </button>
          </div>
        )}
        {pidiendo && <p className="note" role="status">La IA está leyendo el historial de la oportunidad. Tarda entre 15 y 40 segundos.</p>}
        {error && <div className="error" role="alert">{error}</div>}
        {sinCupo && !pidiendo && (
          <div className="warnbox">
            {quedanHoy === 0 ? `Ya usó sus ${e.tope_dia} consultas de hoy.` : `El equipo llegó al tope de ${e.tope_mes} consultas del mes.`}
          </div>
        )}

        {a ? (
          <>
            <p className="asistente-resumen">{a.resumen}</p>
            {a.senales_a_favor.length > 0 && (
              <>
                <p className="facts-titulo">A favor</p>
                <ul className="asistente-lista ok">{a.senales_a_favor.map((s, i) => <li key={i}>{s}</li>)}</ul>
              </>
            )}
            {a.riesgos.length > 0 && (
              <>
                <p className="facts-titulo">Riesgos</p>
                <ul className="asistente-lista riesgo">{a.riesgos.map((s, i) => <li key={i}>{s}</li>)}</ul>
              </>
            )}
            <div className="asistente-paso">
              <p className="facts-titulo">Siguiente paso sugerido</p>
              <b>{a.siguiente_paso.titulo}</b>
              <div className="note">
                {TIPOS_TAREA[a.siguiente_paso.tipo] ?? a.siguiente_paso.tipo} · {a.siguiente_paso.en_dias <= 0 ? "hoy" : fecha(enDias(a.siguiente_paso.en_dias))}
              </div>
              <div className="note">{a.siguiente_paso.por_que}</div>
              <button type="button" className="small" onClick={() => onCrearTarea({ ...a.siguiente_paso, vence: enDias(a.siguiente_paso.en_dias) })}>
                Crear tarea con este paso
              </button>
            </div>
          </>
        ) : (
          !pidiendo && <p className="note">Pídale a la IA un resumen de la oportunidad, sus riesgos, el siguiente paso y un correo listo para revisar.</p>
        )}

        {correoMostrar && (
          <div className="asistente-correo">
            <p className="facts-titulo">Correo sugerido{correoMostrar.c.destinatario ? ` para ${correoMostrar.c.destinatario}` : ""}</p>
            <b>{correoMostrar.c.asunto}</b>
            <p className="note asistente-cuerpo">{correoMostrar.c.cuerpo}</p>
            <button type="button" className="small" onClick={() => onUsarCorreo(correoMostrar.c)}>
              Revisar y enviar
            </button>
          </div>
        )}

        {(analisis || correo) && (
          <p className="note">
            {analisis && <>Análisis del {fechaHora(analisis.creado_en)} por {nombre(analisis.perfil_id)}. </>}
            Hoy le quedan {quedanHoy} de {e.tope_dia} consultas. Revise antes de usar: la IA puede equivocarse.
          </p>
        )}
      </div>
    </Panel>
  );
}
