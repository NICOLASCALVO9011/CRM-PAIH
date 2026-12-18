import { useState } from "react";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { ErrorBox, Panel } from "./ui";
import { Paginador, useTamanoPagina } from "./Paginacion";

type Fila = {
  id: number;
  creado_en: string;
  usuario_id: string | null;
  usuario_nombre: string;
  tipo: "exportar" | "consultar";
  objeto: string;
  registro_id: string;
  etiqueta: string;
  filas: number;
};
type Alerta = { id: number; creado_en: string; objetivo: string; detalle: { tipo?: string; total?: number; umbral?: number; minutos?: number } };

const fechaHora = (s: string) =>
  new Date(s).toLocaleString("es-CO", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Bogota" });

const QUE: Record<string, string> = { entidad: "Ficha de entidad", oportunidad: "Ficha de oportunidad" };

/** Seguridad › Auditoría › Descargas y consultas: quién descargó archivos o abrió fichas, y las alertas. */
export function RegistroAccesos() {
  const { perfiles, nombre } = useSession();
  const [tamano, setTamano] = useTamanoPagina();
  const [pagina, setPagina] = useState(0);
  const [tipo, setTipo] = useState<"" | "exportar" | "consultar">("");
  const [persona, setPersona] = useState("");
  const q = useQuery(() => {
    let c = supabase.from("registro_accesos").select("*", { count: "exact" });
    if (tipo) c = c.eq("tipo", tipo);
    if (persona) c = c.eq("usuario_id", persona);
    return c.order("creado_en", { ascending: false }).range(pagina * tamano, pagina * tamano + tamano - 1);
  }, [pagina, tamano, tipo, persona]);
  const alertas = useQuery(
    () => supabase.from("bitacora_seguridad").select("id, creado_en, objetivo, detalle").eq("accion", "alerta_descarga").order("creado_en", { ascending: false }).limit(5),
    [],
  );
  const filas = (q.data as Fila[] | null) ?? [];
  const avisos = (alertas.data as Alerta[] | null) ?? [];
  const filtrar = (f: () => void) => {
    f();
    setPagina(0);
  };
  return (
    <div className="stack">
      {avisos.length > 0 && (
        <Panel titulo="Últimas alertas por descargas o consultas masivas" color="fact">
          <ul className="bitacora">
            {avisos.map((a) => (
              <li key={a.id}>
                <span className="icono" style={{ ["--c" as string]: "var(--m-glo)" }} aria-hidden="true">!</span>
                <div>
                  {a.objetivo} {a.detalle.tipo === "exportar" ? `descargó ${a.detalle.total} filas` : `abrió ${a.detalle.total} fichas`} en {a.detalle.minutos} minutos
                  <div className="note">Umbral: {a.detalle.umbral}</div>
                </div>
                <time dateTime={a.creado_en}>{fechaHora(a.creado_en)}</time>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <Panel titulo="Descargas y consultas">
        <div className="toolbar" style={{ marginBottom: 10, alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div className="segmento" role="group" aria-label="Tipo">
            {([["", "Todo"], ["exportar", "Descargas"], ["consultar", "Fichas abiertas"]] as const).map(([id, t]) => (
              <button key={id} type="button" className={tipo === id ? "activo" : ""} onClick={() => filtrar(() => setTipo(id))}>{t}</button>
            ))}
          </div>
          <select value={persona} onChange={(e) => filtrar(() => setPersona(e.target.value))} aria-label="Persona" style={{ width: "auto" }}>
            <option value="">Todas las personas</option>
            {perfiles.map((p) => <option key={p.id} value={p.id}>{p.nombre || p.correo}</option>)}
          </select>
        </div>
        <ErrorBox error={q.error} reintentar={q.reload} />
        {q.error.includes("registro_accesos") && (
          <p className="note">Falta aplicar en la base la actualización <code>20270515000000_registro_descargas.sql</code>.</p>
        )}
        {!q.error && !filas.length && !q.loading && <div className="empty">Aún no hay descargas ni consultas registradas.</div>}
        {filas.length > 0 && (
          <div className="tablebox">
            <table>
              <thead>
                <tr><th>Fecha</th><th>Persona</th><th>Qué hizo</th><th>Detalle</th><th style={{ textAlign: "right" }}>Filas</th></tr>
              </thead>
              <tbody>
                {filas.map((f) => (
                  <tr key={f.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{fechaHora(f.creado_en)}</td>
                    <td>{f.usuario_id ? nombre(f.usuario_id) : `${f.usuario_nombre} (cuenta eliminada)`}</td>
                    <td>{f.tipo === "exportar" ? "Descargó un archivo" : QUE[f.objeto] ?? "Abrió una ficha"}</td>
                    <td>{f.etiqueta || f.objeto}</td>
                    <td style={{ textAlign: "right" }}>{f.tipo === "exportar" ? f.filas.toLocaleString("es-CO") : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Paginador pagina={pagina} tamano={tamano} total={q.count} enPagina={filas.length} onPagina={setPagina} onTamano={(n) => { setTamano(n); setPagina(0); }} />
        <p className="note" style={{ marginTop: 10 }}>
          Se registra cada archivo descargado desde las listas e informes (con cuántas filas tenía) y cada ficha de entidad u oportunidad que se
          abre (la misma ficha cuenta una vez cada 10 minutos). Nadie puede editar ni borrar este registro desde el CRM. Las opciones y los
          umbrales de alerta están en Seguridad › Acceso › Descargas y consultas.
        </p>
      </Panel>
    </div>
  );
}
