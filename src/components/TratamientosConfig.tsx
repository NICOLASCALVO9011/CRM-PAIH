import { useEffect, useState } from "react";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { MAX_TRATAMIENTOS, saludo, tratamientosGuardados, validarTratamientos, type Genero, type Tratamiento } from "../lib/tratamientos";
import { ErrorBox, Panel } from "./ui";
import { Ayuda } from "./Ayuda";

/** Configuración › Reglas › Tratamientos: la lista que se elige en cada contacto (Doctor, Doctora, Señor…). */
export function TratamientosConfig() {
  const { puedeAprobar } = useSession();
  const q = useQuery(() => supabase.from("configuracion").select("tratamientos").eq("id", 1).maybeSingle(), []);
  const [lista, setLista] = useState<Tratamiento[] | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    const d = q.data as { tratamientos?: Tratamiento[] } | null;
    if (d?.tratamientos) setLista(d.tratamientos.map((t) => ({ titulo: t.titulo, abrev: t.abrev, genero: t.genero ?? "" })));
  }, [q.data]);

  if (!lista)
    return (
      <Panel titulo="Tratamientos" color="adm">
        {q.error ? <ErrorBox error={q.error} reintentar={q.reload} /> : <p className="note">Cargando…</p>}
        {!q.error && q.data !== null && !(q.data as { tratamientos?: unknown } | null)?.tratamientos && (
          <div className="warnbox">Falta la migración 20270416000000_tratamiento_contactos.sql (se aplica sola al unir el cambio).</div>
        )}
      </Panel>
    );

  const cambiar = (i: number, c: Partial<Tratamiento>) => setLista(lista.map((t, j) => (j === i ? { ...t, ...c } : t)));
  const guardar = async () => {
    setMsg("");
    const limpia = lista
      .filter((t) => t.titulo.trim() || t.abrev.trim())
      .map((t) => ({ titulo: t.titulo.trim(), abrev: t.abrev.trim(), genero: t.genero }));
    const e = validarTratamientos(limpia);
    if (e) return setError(e);
    setError("");
    setOcupado(true);
    const { error: err } = await supabase.from("configuracion").update({ tratamientos: limpia, actualizado_en: new Date().toISOString() }).eq("id", 1);
    setOcupado(false);
    if (err) return setError("No se guardó: " + errorText(err));
    tratamientosGuardados(limpia);
    setMsg("Tratamientos guardados. Los contactos que ya tienen uno lo conservan.");
    q.reload();
  };

  return (
    <Panel titulo="Tratamientos" color="adm">
      <p className="note" style={{ marginTop: 0 }}>
        Lo que se elige en cada contacto. Va en la carta de la propuesta («Doctora / Ana Pérez»), en el saludo («{saludo("Ana Pérez", { titulo: "Doctora", abrev: "Dra.", genero: "f" })}:»)
        y en los correos y mensajes de WhatsApp.<Ayuda id="reglas.tratamientos" />
      </p>
      <fieldset disabled={!puedeAprobar} style={{ border: 0, padding: 0, margin: 0 }}>
        <table className="tabla-pronostico compacta tabla-tratamientos">
          <thead>
            <tr>
              <th>Título completo</th>
              <th>Abreviatura</th>
              <th>Saludo<Ayuda id="reglas.tratamientos_genero" /></th>
              <th>Así saluda</th>
              <th aria-label="Quitar" />
            </tr>
          </thead>
          <tbody>
            {lista.map((t, i) => (
              <tr key={i}>
                <td><input value={t.titulo} maxLength={30} placeholder="Doctora" aria-label="Título completo" onChange={(e) => cambiar(i, { titulo: e.target.value })} /></td>
                <td style={{ width: 90 }}><input value={t.abrev} maxLength={12} placeholder="Dra." aria-label="Abreviatura" onChange={(e) => cambiar(i, { abrev: e.target.value })} /></td>
                <td style={{ width: 130 }}>
                  <select value={t.genero} aria-label="Saludo" onChange={(e) => cambiar(i, { genero: e.target.value as Genero })}>
                    <option value="f">Estimada</option>
                    <option value="m">Estimado</option>
                    <option value="">Estimado(a)</option>
                  </select>
                </td>
                <td className="note">{t.titulo.trim() && t.abrev.trim() ? saludo("Pérez", t) : ""}</td>
                <td style={{ width: 40 }}>
                  <button type="button" className="quitar" aria-label={`Quitar ${t.titulo || "tratamiento"}`} onClick={() => setLista(lista.filter((_, j) => j !== i))}>×</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {lista.length < MAX_TRATAMIENTOS && (
          <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => setLista([...lista, { titulo: "", abrev: "", genero: "" }])}>Agregar tratamiento</button>
        )}
      </fieldset>
      <ErrorBox error={error} />
      {puedeAprobar ? (
        <div className="actions">
          <button type="button" className="btn primary" onClick={guardar} disabled={ocupado}>{ocupado ? "Guardando…" : "Guardar tratamientos"}</button>
        </div>
      ) : (
        <p className="note">Solo el gerente comercial la cambia.</p>
      )}
      {msg && <div className="okbox" role="status">{msg}</div>}
    </Panel>
  );
}
