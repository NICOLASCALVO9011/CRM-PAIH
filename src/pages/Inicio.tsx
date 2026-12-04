import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { cop, copCorto, diasDesde, etapa as etapaDe, fechaHora, hoy, sumarDias } from "../lib/format";
import type { FilaPronostico, FilaSalud, Oportunidad, Propuesta, Tarea } from "../lib/types";
import { Cargando, ErrorBox, Panel, Pill } from "../components/ui";
import { TaskList } from "../components/TaskList";
import { PuntoSalud } from "../components/Semaforo";
import { TareaForm } from "../components/forms";
import { MiDia } from "../components/MiDia";

export default function Inicio() {
  const { perfil, puedeAprobar, nombre } = useSession();
  const [soloMias, setSoloMias] = useState(true);
  const [nueva, setNueva] = useState(false);
  const [version, setVersion] = useState(0);

  // Crea tareas automáticas para oportunidades sin actividad (una vez por sesión).
  useEffect(() => {
    if (sessionStorage.getItem("paih-inactividad")) return;
    supabase.rpc("revisar_inactividad").then(() => {
      try {
        sessionStorage.setItem("paih-inactividad", "1");
      } catch {
        /* sin almacenamiento */
      }
      tareas.reload();
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const opps = useQuery(() => supabase.from("oportunidades").select("id,etapa,valor_mensual,probabilidad,responsable_id,etapa_desde,actualizado_en"), []);
  const tareas = useQuery(() => {
    let q = supabase
      .from("tareas")
      .select("*, entidades(nombre), oportunidades(titulo)")
      .eq("hecha", false)
      .lte("vence", sumarDias(hoy(), 7))
      .order("vence")
      .limit(60);
    if (soloMias && perfil) q = q.eq("responsable_id", perfil.id);
    return q;
  }, [soloMias, perfil?.id]);
  // Oportunidades abiertas sin ninguna tarea pendiente: las que se pueden olvidar.
  const sinPaso = useQuery(() => {
    let q = supabase
      .from("oportunidades_sin_proximo_paso")
      .select("id,titulo,etapa,responsable_id,actualizado_en,entidades(nombre)")
      .order("actualizado_en")
      .limit(30);
    if (soloMias && perfil) q = q.eq("responsable_id", perfil.id);
    return q;
  }, [soloMias, perfil?.id]);
  const riesgo = useQuery(() => {
    let q = supabase.from("salud_oportunidades").select("*, entidades(nombre)").eq("nivel", "rojo").order("valor_mensual", { ascending: false }).limit(8);
    if (soloMias && perfil) q = q.eq("responsable_id", perfil.id);
    return q;
  }, [soloMias, perfil?.id]);
  const metaMes = useQuery(() => supabase.from("pronostico_mensual").select("meta_valor,ganado,comprometido").eq("mes", hoy().slice(0, 8) + "01"), []);
  const pend = useQuery(
    () =>
      supabase
        .from("propuestas")
        .select("*, oportunidades(id,titulo,entidad_id,entidades(nombre))")
        .in("estado", ["pendiente", "aprobada", "rechazada"])
        .order("actualizado_en", { ascending: false })
        .limit(8),
    [],
  );

  const lista = (opps.data as Oportunidad[] | null) ?? [];
  const abiertas = lista.filter((o) => o.etapa !== "ganada" && o.etapa !== "perdida");
  const total = abiertas.reduce((s, o) => s + Number(o.valor_mensual), 0);
  const ponderado = abiertas.reduce((s, o) => s + (Number(o.valor_mensual) * o.probabilidad) / 100, 0);
  const mes = hoy().slice(0, 7);
  const ganadasMes = lista.filter((o) => o.etapa === "ganada" && o.etapa_desde.slice(0, 7) === mes);
  const pronMes = ((metaMes.data as Pick<FilaPronostico, "meta_valor" | "ganado" | "comprometido">[] | null) ?? []).reduce(
    (a, f) => ({ meta: a.meta + Number(f.meta_valor), ganado: a.ganado + Number(f.ganado), comprometido: a.comprometido + Number(f.comprometido) }),
    { meta: 0, ganado: 0, comprometido: 0 },
  );
  const props = (pend.data as Propuesta[] | null) ?? [];
  const porAprobar = props.filter((p) => p.estado === "pendiente");
  const ts = (tareas.data as Tarea[] | null) ?? [];
  const vencidas = ts.filter((t) => t.vence < hoy()).length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Hola{perfil?.nombre ? ", " + perfil.nombre.split(" ")[0] : ""}</h1>
          <p className="sub">Esto es lo que tiene para hoy y así va el embudo comercial.</p>
        </div>
        <div className="actions">
          <Link className="btn navy" to="/embudo">Ver embudo</Link>
        </div>
      </div>

      <MiDia version={version} />

      <ErrorBox error={opps.error} reintentar={opps.reload} />
      <div className="kpis">
        <div className="kpi">
          <span>Oportunidades abiertas</span>
          <b>{abiertas.length}</b>
          <small>{abiertas.filter((o) => o.etapa === "propuesta" || o.etapa === "negociacion").length} con propuesta o en negociación</small>
        </div>
        <div className="kpi" style={{ borderTopColor: "var(--m-fact)" }}>
          <span>Valor mensual en juego</span>
          <b className="money">{copCorto(total)}</b>
          <small>Ponderado por probabilidad: {copCorto(ponderado)}</small>
        </div>
        <div className="kpi" style={{ borderTopColor: "var(--m-rad)" }}>
          <span>Ganadas este mes</span>
          <b>{ganadasMes.length}</b>
          <small>
            {cop(ganadasMes.reduce((s, o) => s + Number(o.valor_mensual), 0))} al mes
            {pronMes.meta > 0 && (
              <>
                {" · "}
                <Link to="/pronostico">{Math.round((pronMes.ganado / pronMes.meta) * 100)} % de la meta</Link>
              </>
            )}
          </small>
        </div>
        <div className="kpi" style={{ borderTopColor: vencidas ? "var(--m-glo)" : "var(--teal)" }}>
          <span>Tareas vencidas</span>
          <b>{vencidas}</b>
          <small>{ts.length - vencidas} para hoy y los próximos 7 días</small>
        </div>
      </div>

      <div className="grid2">
        <Panel
          titulo="Tareas de seguimiento"
          color="teal"
          accion={
            <span className="actions">
              <label className="check" style={{ color: "#fff" }}>
                <input type="checkbox" checked={soloMias} onChange={(e) => setSoloMias(e.target.checked)} /> Solo mías
              </label>
              <button type="button" onClick={() => setNueva(true)}>Nueva tarea</button>
            </span>
          }
        >
          <ErrorBox error={tareas.error} reintentar={tareas.reload} />
          {tareas.loading && !tareas.data ? <Cargando /> : <TaskList tareas={ts} onCambio={() => { tareas.reload(); sinPaso.reload(); setVersion((v) => v + 1); }} vacio="No hay tareas vencidas ni para los próximos 7 días." />}
          <Link to="/tareas" className="note">Ver todas las tareas</Link>
        </Panel>

        <div className="stack">
          <EnRiesgo filas={(riesgo.data as (FilaSalud & { entidades: { nombre: string } | null })[] | null) ?? []} soloMias={soloMias} nombre={nombre} />
          <SinProximoPaso filas={(sinPaso.data as SinPaso[] | null) ?? []} cargando={sinPaso.loading && !sinPaso.data} error={sinPaso.error} soloMias={soloMias} nombre={nombre} />
          {puedeAprobar && (
            <Panel titulo={`Por aprobar (${porAprobar.length})`} color="fact">
              {porAprobar.length ? (
                <ul className="tasks">
                  {porAprobar.map((p) => (
                    <li key={p.id}>
                      <div className="tt">
                        <b>
                          <Link to={`/propuestas?ver=${p.id}`}>{p.numero}{p.version > 1 ? ` v${p.version}` : ""}</Link> · {p.oportunidades?.entidades?.nombre}
                        </b>
                        <div className="meta">
                          <span>{p.paquete}</span>
                          <span className="money">{cop(p.valor_mensual)}/mes</span>
                          <span>Envió {nombre(p.enviada_por)} · {fechaHora(p.enviada_en)}</span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty">No hay propuestas esperando su aprobación.</p>
              )}
            </Panel>
          )}
          <Panel titulo="Últimas propuestas">
            {pend.loading && !pend.data ? (
              <Cargando />
            ) : props.length ? (
              <ul className="tasks">
                {props.map((p) => (
                  <li key={p.id}>
                    <div className="tt">
                      <b>
                        <Link to={`/oportunidades/${p.oportunidad_id}`}>{p.numero}</Link> · {p.oportunidades?.entidades?.nombre}
                      </b>
                      <div className="meta">
                        <Pill estado={p.estado}>{{ pendiente: "Pendiente", aprobada: "Aprobada", rechazada: "Rechazada" }[p.estado]}</Pill>
                        <span className="money">{cop(p.valor_primer_anio)} año 1</span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty">Aún no hay propuestas. Se crean desde una oportunidad con el cotizador.</p>
            )}
          </Panel>
        </div>
      </div>
      <TareaForm abierto={nueva} onCerrar={() => setNueva(false)} onGuardado={() => { setNueva(false); tareas.reload(); setVersion((v) => v + 1); }} />
    </>
  );
}

type SinPaso = Pick<Oportunidad, "id" | "titulo" | "etapa" | "responsable_id" | "actualizado_en"> & { entidades: { nombre: string } | null };

/** Oportunidades abiertas sin tarea pendiente, de la más antigua a la más reciente. */
function SinProximoPaso({
  filas,
  cargando,
  error,
  soloMias,
  nombre,
}: {
  filas: SinPaso[];
  cargando: boolean;
  error: string;
  soloMias: boolean;
  nombre: (id: string | null) => string;
}) {
  if (cargando) return null;
  if (!filas.length && !error) return null;
  return (
    <Panel titulo={`Sin próximo paso (${filas.length})`} color="fact">
      <ErrorBox error={error} />
      <p className="note" style={{ marginTop: 0 }}>Oportunidades abiertas sin ninguna tarea pendiente. Registre la última actividad o agende el siguiente paso.</p>
      <ul className="tasks">
        {filas.map((o) => (
          <li key={o.id}>
            <div className="tt">
              <b>
                <Link to={`/oportunidades/${o.id}`}>{o.entidades?.nombre ?? o.titulo}</Link>
              </b>
              <div className="meta">
                <span>{o.titulo}</span>
                <span>{etapaDe(o.etapa).nombre}</span>
                <span>Sin movimiento hace {diasDesde(o.actualizado_en)} días</span>
                {!soloMias && <span>{nombre(o.responsable_id)}</span>}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Oportunidades con semáforo rojo, de mayor a menor valor. */
function EnRiesgo({
  filas,
  soloMias,
  nombre,
}: {
  filas: (FilaSalud & { entidades: { nombre: string } | null })[];
  soloMias: boolean;
  nombre: (id: string | null) => string;
}) {
  if (!filas.length) return null;
  return (
    <Panel titulo="En riesgo" color="fact">
      <p className="note" style={{ marginTop: 0 }}>Oportunidades con el semáforo en rojo. La primera razón es la que más pesa.</p>
      <ul className="tasks">
        {filas.map((f) => (
          <li key={f.oportunidad_id}>
            <PuntoSalud s={f} />
            <div className="tt">
              <b>
                <Link to={`/oportunidades/${f.oportunidad_id}`}>{f.entidades?.nombre ?? f.titulo}</Link>
              </b>
              <div className="meta">
                <span>{f.razones[0]}</span>
                <span className="money">{cop(f.valor_mensual)}/mes</span>
                {!soloMias && <span>{nombre(f.responsable_id)}</span>}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
