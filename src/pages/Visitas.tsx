import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { ESTADO_ENTIDAD, copCorto, diasDesde, etapa as etapaDe, fecha, hoy, sumarDias } from "../lib/format";
import type { Entidad, Etapa, Tarea } from "../lib/types";
import { Cargando, ErrorBox, Panel, Pill } from "../components/ui";
import { TaskList } from "../components/TaskList";
import { usePaginacion } from "../components/Paginacion";

/** Una fila de la vista visitas_candidatas. */
interface Candidata {
  id: string;
  nombre: string;
  ciudad: string;
  departamento: string;
  tipo: Entidad["tipo"];
  complejidad: Entidad["complejidad"];
  camas: number | null;
  sedes: number;
  estado: Entidad["estado"];
  responsable_id: string | null;
  gerente: string | null;
  gerente_cargo: string | null;
  gerente_telefono: string | null;
  oportunidad_id: string | null;
  oportunidad: string | null;
  etapa: Etapa | null;
  valor_mensual: number | null;
  ultimo_contacto: string | null;
  ultima_visita: string | null;
  proxima_visita: string | null;
}

type Mostrar = "todas" | "abiertas" | "sin_contacto" | "nunca";
const MOSTRAR: Record<Mostrar, string> = {
  todas: "Todas",
  abiertas: "Con oportunidad abierta",
  sin_contacto: "Sin contacto hace 30 días o más",
  nunca: "Nunca visitadas",
};

/**
 * Plan de visitas por municipio: elegir la zona, marcar las entidades y agendar la gira en un paso.
 * Las visitas quedan como tareas; al cumplirlas se registra el resultado y el próximo paso.
 */
export default function Visitas() {
  const { perfil, perfiles, nombre } = useSession();
  const [depto, setDepto] = useState("");
  const [ciudad, setCiudad] = useState("");
  const [mostrar, setMostrar] = useState<Mostrar>("todas");
  const [buscar, setBuscar] = useState("");
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [dia, setDia] = useState(sumarDias(hoy(), 1));
  const [resp, setResp] = useState(perfil?.id ?? "");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const [hecho, setHecho] = useState("");

  const zonas = useQuery(() => supabase.from("entidades").select("departamento,ciudad").limit(10000), []);
  const deptos = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const z of (zonas.data as { departamento: string; ciudad: string }[] | null) ?? []) {
      const d = z.departamento.trim() || "Sin departamento";
      if (!m.has(d)) m.set(d, new Set());
      if (z.ciudad.trim()) m.get(d)!.add(z.ciudad.trim());
    }
    return m;
  }, [zonas.data]);
  const listaDeptos = [...deptos.keys()].sort((a, b) => a.localeCompare(b, "es"));
  const ciudades = depto ? [...(deptos.get(depto) ?? [])].sort((a, b) => a.localeCompare(b, "es")) : [];

  const q = useQuery(() => {
    if (!depto) return Promise.resolve({ data: [] as Candidata[], error: null });
    let x = supabase.from("visitas_candidatas").select("*").eq("departamento", depto === "Sin departamento" ? "" : depto);
    if (ciudad) x = x.eq("ciudad", ciudad);
    return x.order("ciudad").order("nombre").limit(1000);
  }, [depto, ciudad]);
  const todas = useMemo(() => (q.data as Candidata[] | null) ?? [], [q.data]);

  const agenda = useQuery(() => {
    let x = supabase.from("tareas").select("*, entidades(nombre,ciudad), oportunidades(titulo)").eq("tipo", "visita").eq("hecha", false).order("vence").limit(300);
    if (resp) x = x.eq("responsable_id", resp);
    return x;
  }, [resp]);
  const visitas = (agenda.data as (Tarea & { entidades?: { nombre: string; ciudad?: string } | null })[] | null) ?? [];

  const filas = useMemo(() => {
    const b = buscar.trim().toLowerCase();
    return todas
      .filter((c) => {
        if (b && !c.nombre.toLowerCase().includes(b) && !(c.gerente ?? "").toLowerCase().includes(b)) return false;
        if (mostrar === "abiertas") return !!c.oportunidad_id;
        if (mostrar === "sin_contacto") return !c.ultimo_contacto || diasDesde(c.ultimo_contacto) >= 30;
        if (mostrar === "nunca") return !c.ultima_visita;
        return true;
      })
      .sort((a, b) => {
        // Primero las que tienen oportunidad abierta; luego las que llevan más tiempo sin contacto.
        if (!!a.oportunidad_id !== !!b.oportunidad_id) return a.oportunidad_id ? -1 : 1;
        return (a.ultimo_contacto ?? "").localeCompare(b.ultimo_contacto ?? "");
      });
  }, [todas, buscar, mostrar]);
  const pag = usePaginacion(filas);

  const alternar = (id: string) =>
    setMarcadas((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const todasMarcadas = filas.length > 0 && filas.every((c) => marcadas.has(c.id));
  const marcarTodas = () =>
    setMarcadas((s) => {
      const n = new Set(s);
      for (const c of filas) {
        if (todasMarcadas) n.delete(c.id);
        else n.add(c.id);
      }
      return n;
    });

  const agendar = async () => {
    setError("");
    setHecho("");
    if (!marcadas.size) return setError("Marque las entidades que va a visitar.");
    if (!dia || dia < hoy()) return setError("Elija una fecha de hoy en adelante.");
    setOcupado(true);
    const { data, error } = await supabase.rpc("planear_visitas", { p_entidades: [...marcadas], p_fecha: dia, p_responsable: resp || null });
    setOcupado(false);
    if (error) return setError(errorText(error));
    const n = Number(data) || 0;
    const repetidas = marcadas.size - n;
    setHecho(
      `${n === 1 ? "Quedó agendada 1 visita" : `Quedaron agendadas ${n} visitas`} para el ${fecha(dia)}` +
        (repetidas > 0 ? ` (${repetidas} ya ${repetidas === 1 ? "tenía" : "tenían"} visita ese día).` : "."),
    );
    setMarcadas(new Set());
    agenda.reload();
    q.reload();
  };

  const ultimo = (iso: string | null) => {
    if (!iso) return <span className="dias fria">Nunca</span>;
    const d = diasDesde(iso);
    return <span className={"dias " + (d >= 60 ? "fria" : d >= 30 ? "enfriandose" : "al_dia")}>{d === 0 ? "Hoy" : `Hace ${d} d`}</span>;
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Plan de visitas</h1>
          <p className="sub">Elija la zona, marque las entidades y agende la gira. Al cumplir cada visita se registra el resultado y el próximo paso.</p>
        </div>
      </div>
      <div className="toolbar">
        <label style={{ width: 210 }}>
          Departamento
          <select
            value={depto}
            onChange={(e) => {
              setDepto(e.target.value);
              setCiudad("");
              setMarcadas(new Set());
            }}
          >
            <option value="">Elija…</option>
            {listaDeptos.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label style={{ width: 210 }}>
          Municipio
          <select value={ciudad} onChange={(e) => setCiudad(e.target.value)} disabled={!depto}>
            <option value="">Todos</option>
            {ciudades.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label style={{ width: 240 }}>
          Mostrar
          <select value={mostrar} onChange={(e) => setMostrar(e.target.value as Mostrar)}>
            {(Object.keys(MOSTRAR) as Mostrar[]).map((k) => (
              <option key={k} value={k}>
                {MOSTRAR[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="search grow">
          Buscar
          <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Entidad o gerente" />
        </label>
      </div>
      <ErrorBox error={zonas.error || q.error} reintentar={q.reload} />
      <div className="grid2 visitas">
        <Panel titulo={depto ? `Entidades en ${ciudad || depto} (${filas.length})` : "Entidades de la zona"}>
          {!depto ? (
            <p className="empty">Elija un departamento para ver las entidades que puede visitar.</p>
          ) : q.loading && !q.data ? (
            <Cargando />
          ) : !filas.length ? (
            <p className="empty">No hay entidades con estos filtros.</p>
          ) : (
            <>
              <div className="gira">
                <label>
                  Fecha de la gira
                  <input type="date" value={dia} min={hoy()} onChange={(e) => setDia(e.target.value)} />
                </label>
                <label>
                  Quién visita
                  <select value={resp} onChange={(e) => setResp(e.target.value)}>
                    {perfiles
                      .filter((p) => p.activo)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nombre || p.correo}
                        </option>
                      ))}
                  </select>
                </label>
                <button type="button" className="primary" onClick={agendar} disabled={ocupado || !marcadas.size}>
                  {marcadas.size ? `Agendar ${marcadas.size} ${marcadas.size === 1 ? "visita" : "visitas"}` : "Marque entidades"}
                </button>
              </div>
              {error && <div className="error">{error}</div>}
              {hecho && <div className="okbox">{hecho}</div>}
              <div className="tablebox">
                <table className="tabla-visitas">
                  <thead>
                    <tr>
                      <th>
                        <input type="checkbox" checked={todasMarcadas} onChange={marcarTodas} aria-label="Marcar todas" />
                      </th>
                      <th>Entidad</th>
                      <th>Gerente</th>
                      <th>Oportunidad</th>
                      <th>Último contacto</th>
                      <th>Visita</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pag.filas.map((c) => (
                      <tr key={c.id} className={marcadas.has(c.id) ? "marcada" : ""} onClick={(e) => !(e.target as HTMLElement).closest("a,input") && alternar(c.id)}>
                        <td>
                          <input type="checkbox" checked={marcadas.has(c.id)} onChange={() => alternar(c.id)} aria-label={"Visitar " + c.nombre} />
                        </td>
                        <td>
                          <Link to={`/entidades/${c.id}`}>
                            <b>{c.nombre}</b>
                          </Link>
                          <div className="note">
                            {[c.ciudad, c.tipo === "ese" ? "ESE" : "Privada", c.complejidad, c.camas ? `${c.camas} camas` : ""].filter(Boolean).join(" · ")}
                          </div>
                        </td>
                        <td>
                          {c.gerente ?? <span className="note">Sin contactos</span>}
                          {c.gerente_telefono && (
                            <div className="note">
                              <a className="tel" href={"tel:" + c.gerente_telefono}>{c.gerente_telefono}</a>
                            </div>
                          )}
                        </td>
                        <td>
                          {c.oportunidad_id ? (
                            <>
                              <Link to={`/oportunidades/${c.oportunidad_id}`}>{c.oportunidad}</Link>
                              <div className="note">
                                {etapaDe(c.etapa ?? "prospecto").nombre}
                                {c.valor_mensual ? ` · ${copCorto(c.valor_mensual)}/mes` : ""}
                              </div>
                            </>
                          ) : (
                            <Pill estado={c.estado}>{ESTADO_ENTIDAD[c.estado]}</Pill>
                          )}
                        </td>
                        <td>{ultimo(c.ultimo_contacto)}</td>
                        <td>
                          {c.proxima_visita ? (
                            <span className="chip">Agendada {c.proxima_visita === hoy() ? "hoy" : fecha(c.proxima_visita)}</span>
                          ) : c.ultima_visita ? (
                            <span className="note">Última {fecha(c.ultima_visita)}</span>
                          ) : (
                            <span className="note">Nunca</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {pag.control}
              </div>
            </>
          )}
        </Panel>
        <Panel titulo={`Agenda de visitas${resp ? " de " + nombre(resp) : ""}`} color="teal">
          <ErrorBox error={agenda.error} reintentar={agenda.reload} />
          {agenda.loading && !agenda.data ? (
            <Cargando />
          ) : (
            <AgendaPorDia visitas={visitas} onCambio={() => (agenda.reload(), q.reload())} />
          )}
        </Panel>
      </div>
    </>
  );
}

/** Visitas pendientes agrupadas por día; la casilla abre el registro de la visita con su resultado. */
function AgendaPorDia({ visitas, onCambio }: { visitas: Tarea[]; onCambio: () => void }) {
  if (!visitas.length) return <p className="empty">No hay visitas agendadas.</p>;
  const h = hoy();
  const dias = [...new Set(visitas.map((v) => (v.vence < h ? "vencidas" : v.vence)))].sort((a, b) => (a === "vencidas" ? -1 : b === "vencidas" ? 1 : a.localeCompare(b)));
  return (
    <>
      {dias.map((d) => {
        const l = visitas.filter((v) => (d === "vencidas" ? v.vence < h : v.vence === d));
        return (
          <div key={d} className="agenda-dia">
            <h3 className={d === "vencidas" ? "vencidas" : ""}>
              {d === "vencidas" ? "Atrasadas" : d === h ? "Hoy" : d === sumarDias(h, 1) ? "Mañana" : fecha(d)} <span className="chip">{l.length}</span>
            </h3>
            <TaskList tareas={l} onCambio={onCambio} />
          </div>
        );
      })}
    </>
  );
}
