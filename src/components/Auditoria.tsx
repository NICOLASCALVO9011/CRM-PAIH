import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { descargarCSV } from "../lib/format";
import { ErrorBox, Panel } from "./ui";

type Cambios = Record<string, [unknown, unknown]>;
type Fila = {
  id: number;
  creado_en: string;
  actor_id: string | null;
  actor_nombre?: string;
  tabla: string;
  registro_id: string;
  etiqueta: string;
  operacion: "crear" | "cambiar" | "eliminar";
  cambios: Cambios;
};

/** Nombre visible de cada área auditada. */
export const AREAS: Record<string, string> = {
  configuracion: "Configuración",
  permisos_rol: "Permisos",
  perfiles: "Usuarios",
  guia_etapas: "Guía de venta",
  plantillas_correo: "Plantillas de correo",
  reparto_departamentos: "Reparto por departamento",
  metas: "Metas",
  entidades: "Entidades",
  contactos: "Contactos",
  oportunidades: "Oportunidades",
  oportunidad_contactos: "Comité de compra",
  propuestas: "Propuestas",
  propuesta_enlaces: "Enlaces de aceptación",
  tareas: "Tareas",
  solicitudes_contacto: "Solicitudes web",
  liquidaciones: "Liquidaciones de comisiones",
  asistente_uso: "Asistente IA",
  agente_config: "Agente comercial",
  reps_excluidos: "Excluidos del REPS",
  agente_prospectos: "Prospectos del agente",
  whatsapp_plantillas: "Plantillas de WhatsApp",
  vault: "Claves de conexión",
};
const OPERACION = { crear: "Creó", cambiar: "Cambió", eliminar: "Eliminó" } as const;
const CLASE = { crear: "st-ok", cambiar: "st-enviada", eliminar: "st-bad" } as const;

const PAGINA = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const etiquetaDe = (f: Fila) =>
  f.tabla === "configuracion" ? "Configuración general" : f.etiqueta || (UUID.test(f.registro_id) ? "" : f.registro_id);

function campoBonito(c: string) {
  const t = c.replace(/_id$/, "").replace(/_/g, " ").replace(/\./g, " › ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}
function valorBonito(v: unknown, nombre?: (id: string) => string): string {
  if (typeof v === "string" && nombre && UUID.test(v)) {
    const n = nombre(v);
    if (n !== "—") return n;
  }
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Sí" : "No";
  if (typeof v === "number") return v.toLocaleString("es-CO");
  if (typeof v === "string") return v.length > 300 ? v.slice(0, 300) + "…" : v;
  const s = JSON.stringify(v);
  return s.length > 300 ? s.slice(0, 300) + "…" : s;
}
const fechaHora = (s: string) =>
  new Date(s).toLocaleString("es-CO", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Bogota" });
const hoyIso = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const haceDias = (n: number) => new Date(Date.now() - 5 * 3600e3 - n * 864e5).toISOString().slice(0, 10);
// Medianoche de Bogotá (UTC-5) del día dado.
const inicioDia = (d: string) => `${d}T05:00:00Z`;
const finDia = (d: string) => new Date(Date.parse(`${d}T05:00:00Z`) + 864e5).toISOString();

/** Enlace al registro, cuando todavía existe una pantalla para verlo. */
function enlace(f: Fila): string | null {
  if (f.operacion === "eliminar") return null;
  if (f.tabla === "oportunidades") return `/oportunidades/${f.registro_id}`;
  if (f.tabla === "asistente_uso") {
    const op = f.cambios.oportunidad_id?.[1];
    return typeof op === "string" ? `/oportunidades/${op}` : null;
  }
  if (f.tabla === "entidades") return `/entidades/${f.registro_id}`;
  if (f.tabla === "configuracion") return "/configuracion";
  if (f.tabla === "permisos_rol" || f.tabla === "perfiles") return "/seguridad?pestana=roles";
  return null;
}

export function Auditoria() {
  const { perfiles, nombre } = useSession();
  const [area, setArea] = useState("");
  const [persona, setPersona] = useState("");
  const [operacion, setOperacion] = useState("");
  const [desde, setDesde] = useState(haceDias(30));
  const [hasta, setHasta] = useState(hoyIso());
  const [buscar, setBuscar] = useState("");
  const [pagina, setPagina] = useState(0);
  const [abierto, setAbierto] = useState<number | null>(null);
  const [exportando, setExportando] = useState(false);

  const consulta = (desdeFila: number, hastaFila: number) => {
    let q = supabase
      .from("auditoria")
      .select("*", { count: "exact" })
      .gte("creado_en", inicioDia(desde))
      .lt("creado_en", finDia(hasta))
      .order("creado_en", { ascending: false })
      .range(desdeFila, hastaFila);
    if (area) q = q.eq("tabla", area);
    if (operacion) q = q.eq("operacion", operacion);
    if (persona === "sistema") q = q.is("actor_id", null);
    else if (persona) q = q.eq("actor_id", persona);
    const b = buscar.trim().replace(/[%,()]/g, " ");
    if (b) q = q.ilike("etiqueta", `%${b}%`);
    return q;
  };
  const q = useQuery(() => consulta(pagina * PAGINA, pagina * PAGINA + PAGINA - 1), [area, persona, operacion, desde, hasta, buscar, pagina]);
  const filas = (q.data as Fila[] | null) ?? [];

  const exportar = async () => {
    setExportando(true);
    const { data, error } = await consulta(0, 4999);
    setExportando(false);
    if (error || !data) return;
    const out: (string | number)[][] = [["Fecha", "Quién", "Acción", "Área", "Registro", "Campo", "Antes", "Después"]];
    for (const f of data as Fila[]) {
      const quien = f.actor_id ? nombre(f.actor_id) : f.actor_nombre ? `${f.actor_nombre} (cuenta eliminada)` : "Automático";
      const campos = Object.entries(f.cambios ?? {});
      if (!campos.length) out.push([fechaHora(f.creado_en), quien, OPERACION[f.operacion], AREAS[f.tabla] ?? f.tabla, etiquetaDe(f), "", "", ""]);
      for (const [c, [a, d]] of campos)
        out.push([fechaHora(f.creado_en), quien, OPERACION[f.operacion], AREAS[f.tabla] ?? f.tabla, etiquetaDe(f), campoBonito(c), valorBonito(a, nombre), valorBonito(d, nombre)]);
    }
    descargarCSV(`auditoria-paih-${desde}-a-${hasta}.csv`, out);
  };

  const cambiarFiltro = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPagina(0);
    setAbierto(null);
  };

  return (
    <Panel titulo="Auditoría y control de cambios" accion={<button type="button" onClick={exportar} disabled={exportando || !filas.length}>{exportando ? "Exportando…" : "Exportar a Excel (CSV)"}</button>}>
      <div className="toolbar filtros-auditoria">
        <label>Área
          <select value={area} onChange={(e) => cambiarFiltro(setArea)(e.target.value)}>
            <option value="">Todas</option>
            {Object.entries(AREAS).sort((a, b) => a[1].localeCompare(b[1])).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
        <label>Persona
          <select value={persona} onChange={(e) => cambiarFiltro(setPersona)(e.target.value)}>
            <option value="">Todas</option>
            {perfiles.map((p) => <option key={p.id} value={p.id}>{p.nombre || p.correo}</option>)}
            <option value="sistema">Automático (sistema o Supabase)</option>
          </select>
        </label>
        <label>Acción
          <select value={operacion} onChange={(e) => cambiarFiltro(setOperacion)(e.target.value)}>
            <option value="">Todas</option>
            <option value="crear">Creó</option>
            <option value="cambiar">Cambió</option>
            <option value="eliminar">Eliminó</option>
          </select>
        </label>
        <label>Desde<input type="date" value={desde} max={hasta} onChange={(e) => cambiarFiltro(setDesde)(e.target.value)} /></label>
        <label>Hasta<input type="date" value={hasta} min={desde} onChange={(e) => cambiarFiltro(setHasta)(e.target.value)} /></label>
        <label className="grow">Registro<input value={buscar} onChange={(e) => cambiarFiltro(setBuscar)(e.target.value)} placeholder="Nombre de la entidad, oportunidad, propuesta…" /></label>
      </div>

      <ErrorBox error={q.error} reintentar={q.reload} />
      {q.error.includes("auditoria") && <p className="note">Falta ejecutar en Supabase la migración <code>20270205000000_auditoria.sql</code>.</p>}

      <div className="tablebox" style={{ marginTop: 10 }}>
        <table style={{ minWidth: 760 }}>
          <thead><tr><th>Fecha</th><th>Quién</th><th>Acción</th><th>Área</th><th>Registro</th><th>Qué cambió</th></tr></thead>
          <tbody>
            {filas.map((f) => {
              const campos = Object.entries(f.cambios ?? {});
              const ab = abierto === f.id;
              const link = enlace(f);
              return (
                <Fragment key={f.id}>
                  <tr className={"audit-fila" + (ab ? " abierta" : "")} onClick={() => setAbierto(ab ? null : f.id)}>
                    <td style={{ whiteSpace: "nowrap" }}>{fechaHora(f.creado_en)}</td>
                    <td>{f.actor_id ? nombre(f.actor_id) : f.actor_nombre ? <span className="note">{f.actor_nombre} (cuenta eliminada)</span> : <span className="note">Automático</span>}</td>
                    <td><span className={"pill " + CLASE[f.operacion]}>{OPERACION[f.operacion]}</span></td>
                    <td>{AREAS[f.tabla] ?? f.tabla}</td>
                    <td>{link ? <Link to={link} onClick={(e) => e.stopPropagation()}>{etiquetaDe(f) || "ver"}</Link> : etiquetaDe(f) || <span className="note">—</span>}</td>
                    <td>
                      <button type="button" className="linklike" aria-expanded={ab} onClick={(e) => { e.stopPropagation(); setAbierto(ab ? null : f.id); }}>
                        {f.operacion === "cambiar"
                          ? campos.length === 1 ? campoBonito(campos[0][0]) : `${campos.length} campos`
                          : ab ? "Ocultar datos" : "Ver datos"}
                      </button>
                    </td>
                  </tr>
                  {ab && (
                    <tr className="audit-detalle">
                      <td colSpan={6}>
                        <table>
                          <thead><tr><th>Campo</th>{f.operacion !== "crear" && <th>Antes</th>}{f.operacion !== "eliminar" && <th>Después</th>}</tr></thead>
                          <tbody>
                            {campos.map(([c, [a, d]]) => (
                              <tr key={c}>
                                <td><b>{campoBonito(c)}</b></td>
                                {f.operacion !== "crear" && <td className="antes">{valorBonito(a, nombre)}</td>}
                                {f.operacion !== "eliminar" && <td className="despues">{valorBonito(d, nombre)}</td>}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {!filas.length && !q.loading && !q.error && <tr><td colSpan={6} className="empty">No hay cambios con estos filtros.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="actions" style={{ justifyContent: "space-between", marginTop: 10 }}>
        <span className="note">{filas.length ? `Mostrando ${pagina * PAGINA + 1}–${pagina * PAGINA + filas.length}` : ""}</span>
        <div className="actions">
          <button type="button" className="small" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}>Anteriores</button>
          <button type="button" className="small" disabled={filas.length < PAGINA} onClick={() => setPagina(pagina + 1)}>Siguientes</button>
        </div>
      </div>
      <p className="note" style={{ marginTop: 10 }}>
        Registra quién creó, cambió o eliminó opciones de configuración, permisos, usuarios, metas, plantillas, reparto, entidades,
        contactos, oportunidades, propuestas, tareas y liquidaciones, con el valor anterior y el nuevo. «Automático» son procesos del
        CRM o cambios hechos directo en Supabase. Nadie puede editar ni borrar este registro desde el CRM.
      </p>
    </Panel>
  );
}
