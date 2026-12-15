import { useEffect, useState } from "react";
import migraciones from "virtual:migraciones";
import { supabase, errorText } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { aplicarNombreSistema, NOMBRE_POR_DEFECTO } from "../lib/nombreSistema";
import { ErrorBox, Panel } from "./ui";

const NOMBRE_VALIDO = /^[^<>"\r\n]{2,60}$/;

/** Nombre del sistema: solo el administrador. El cambio queda en Seguridad › Auditoría. */
function NombreSistema() {
  const q = useQuery(() => supabase.from("configuracion").select("nombre_sistema").eq("id", 1).maybeSingle(), []);
  const actual = (q.data as { nombre_sistema?: string } | null)?.nombre_sistema;
  const [nombre, setNombre] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (actual) setNombre(actual);
  }, [actual]);
  if (q.error || (q.data && actual === undefined)) {
    return (
      <Panel titulo="Nombre del sistema" color="adm">
        <p className="note">Para cambiar el nombre, primero se debe aplicar en la base la actualización 20270225000000_nombre_sistema (vea «Actualizaciones de la base» aquí al lado).</p>
      </Panel>
    );
  }
  const limpio = nombre.trim().replace(/\s+/g, " ");
  const guardar = async () => {
    setMsg("");
    setError("");
    if (!NOMBRE_VALIDO.test(limpio)) return setError("Escriba un nombre de 2 a 60 caracteres, sin < > ni comillas.");
    const { error } = await supabase.from("configuracion").update({ nombre_sistema: limpio, actualizado_en: new Date().toISOString() }).eq("id", 1);
    if (error) return setError(errorText(error));
    aplicarNombreSistema(limpio);
    setMsg("Guardado. Ya se ve en el menú, en la pestaña del navegador y en los próximos correos de aviso.");
    q.reload();
  };
  return (
    <Panel titulo="Nombre del sistema" color="adm">
      <label>
        Nombre
        <input value={nombre} maxLength={60} placeholder={NOMBRE_POR_DEFECTO} onChange={(e) => setNombre(e.target.value)} />
      </label>
      <p className="note">
        Aparece en el menú, en la pantalla de ingreso, en la pestaña del navegador y en los correos de aviso del equipo (asunto, firma y
        remitente, si el remitente usaba el nombre anterior). Lo que ven los clientes (propuestas, formulario de contacto) sigue diciendo PAIH.
        Solo el administrador lo cambia y el cambio queda en Seguridad › Auditoría.
      </p>
      <ErrorBox error={error} />
      {msg && <div className="okbox">{msg}</div>}
      <div className="actions">
        <button type="button" className="primary" disabled={!limpio || limpio === actual} onClick={guardar}>Guardar nombre</button>
        {actual !== NOMBRE_POR_DEFECTO && (
          <button type="button" onClick={() => setNombre(NOMBRE_POR_DEFECTO)}>Volver a «{NOMBRE_POR_DEFECTO}»</button>
        )}
      </div>
    </Panel>
  );
}

interface Estado {
  registro: boolean;
  versiones: string[];
}

/** Qué actualizaciones de la base trae esta versión del CRM y cuáles ya están aplicadas. Solo lectura. */
function Actualizaciones() {
  const q = useQuery(() => supabase.rpc("estado_migraciones"), []);
  const estado = q.data as Estado | null;
  const version = (f: string) => f.slice(0, 14);
  const ultima = migraciones[migraciones.length - 1] ?? "";
  let cuerpo;
  if (q.loading && !estado) cuerpo = <p className="note">Revisando…</p>;
  else if (!estado) {
    cuerpo = (
      <div className="warnbox">
        Su base aún no tiene la actualización <b>{ultima.replace(/\.sql$/, "")}</b> (o una anterior). Ejecútela según el README, sección
        «Actualizaciones automáticas de la base», y vuelva a abrir esta pestaña.
      </div>
    );
  } else if (!estado.registro) {
    cuerpo = (
      <div className="warnbox">
        Las actualizaciones automáticas aún no están activadas: hoy se ejecutan a mano en Supabase. Para activarlas siga el README, sección
        «Actualizaciones automáticas de la base» (una sola vez, unos 10 minutos).
      </div>
    );
  } else {
    const hechas = new Set(estado.versiones);
    const faltan = migraciones.filter((f) => !hechas.has(version(f)));
    cuerpo = faltan.length ? (
      <>
        <div className="warnbox">
          {faltan.length === 1 ? "Falta 1 actualización" : `Faltan ${faltan.length} actualizaciones`} en la base. Se aplican solas unos minutos
          después de unir el cambio en GitHub; si no, revise en GitHub la pestaña Actions › «Base de datos».
        </div>
        <ul className="note">{faltan.map((f) => <li key={f}>{f.replace(/\.sql$/, "")}</li>)}</ul>
      </>
    ) : (
      <div className="okbox">Al día: la base tiene las {migraciones.length} actualizaciones de esta versión del CRM.</div>
    );
  }
  return (
    <Panel titulo="Actualizaciones de la base" color="adm" accion={<button type="button" onClick={q.reload}>Revisar de nuevo</button>}>
      {cuerpo}
      <p className="note">
        Cada mejora del CRM que cambia la base trae un archivo SQL. Con las actualizaciones automáticas, GitHub los aplica en orden al unir el
        cambio y deja el registro aquí. Esta pantalla solo consulta: el CRM no ejecuta SQL escrito a mano, para que nadie pueda dañar o
        extraer datos desde la aplicación.
      </p>
    </Panel>
  );
}

export function SistemaConfig() {
  return (
    <div className="grid2">
      <div className="stack"><NombreSistema /></div>
      <div className="stack"><Actualizaciones /></div>
    </div>
  );
}
