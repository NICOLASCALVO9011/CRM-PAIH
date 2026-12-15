import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { cop, copCorto, hoy, nombreMes } from "../lib/format";
import {
  LIMITES,
  SUPUESTOS_BASE,
  limpiarSupuestos,
  limpiarVendedor,
  medirHistorico,
  metasDelPlan,
  proyectar,
  sumarMeses,
  vendedorNuevo,
  type Historico,
  type OportunidadHistorica,
  type PlanVentas as Plan,
  type ResultadoPlan,
  type SupuestosPlan,
  type VendedorPlan,
} from "../lib/planVentas";
import { Cargando, ErrorBox, Panel, Pestanas } from "../components/ui";
import { NumeroInput } from "../components/NumeroInput";
import { useConfirmar } from "../components/Confirmar";

interface Escenario {
  id: string;
  anio: number;
  nombre: string;
  descripcion: string;
  supuestos: Partial<SupuestosPlan>;
  vendedores: Partial<VendedorPlan>[];
  oficial: boolean;
  aplicado_en: string | null;
  actualizado_en: string;
}

type PestanaPlan = "equipo" | "proyeccion" | "comparar" | "historico";
const PESTANAS: { id: PestanaPlan; titulo: string }[] = [
  { id: "equipo", titulo: "Equipo y supuestos" },
  { id: "proyeccion", titulo: "Proyección mes a mes" },
  { id: "comparar", titulo: "Comparar escenarios" },
  { id: "historico", titulo: "Histórico del embudo" },
];

/** Colores de las series en la comparación (orden fijo: el escenario conserva su color). */
const COLORES = ["var(--teal)", "var(--m-adm)", "var(--m-fact)", "var(--m-inv)"];

const mesCorto = (iso: string) => nombreMes(iso).slice(0, 3);
const mesAnio = (iso: string) => {
  const t = mesCorto(iso);
  return t.charAt(0).toUpperCase() + t.slice(1) + " " + iso.slice(0, 4);
};
const entero = (n: number) => (Math.round(n * 10) / 10).toLocaleString("es-CO");

/** Plan estratégico de ventas: escenarios del año, proyección mes a mes y metas del pronóstico. */
export default function PlanVentas() {
  const { perfiles, nombre } = useSession();
  const { confirmar } = useConfirmar();
  const [params, setParams] = useSearchParams();
  const anioHoy = Number(hoy().slice(0, 4));
  const [anio, setAnio] = useState(Number(params.get("anio")) || anioHoy + 1);
  const pedida = params.get("pestana") as PestanaPlan | null;
  const pestana: PestanaPlan = PESTANAS.some((p) => p.id === pedida) ? pedida! : "equipo";
  const cambiarPestana = (id: PestanaPlan) => setParams({ pestana: id, anio: String(anio) }, { replace: true });

  const [elegido, setElegido] = useState<string | null>(null);
  const [borrador, setBorrador] = useState<Escenario | null>(null);
  const [cambios, setCambios] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");
  const [nuevoNombre, setNuevoNombre] = useState<string | null>(null);

  const planes = useQuery(
    () => supabase.from("planes_venta").select("*").eq("anio", anio).order("creado_en"),
    [anio],
  );
  const ops = useQuery(
    () =>
      supabase
        .from("oportunidades")
        .select("etapa,valor_mensual,valor_primer_anio,responsable_id,creado_en,etapa_desde,tipo")
        .limit(5000),
    [],
  );
  const lista = useMemo(() => (planes.data as Escenario[] | null) ?? [], [planes.data]);
  const historico: Historico = useMemo(
    () => medirHistorico((ops.data as OportunidadHistorica[] | null) ?? [], hoy()),
    [ops.data],
  );

  // Al cargar o cambiar de año, abrir el oficial o el primero.
  useEffect(() => {
    if (!planes.data) return;
    const ls = planes.data as Escenario[];
    const actual = ls.find((p) => p.id === elegido);
    const abrir = actual ?? ls.find((p) => p.oficial) ?? ls[0] ?? null;
    setElegido(abrir?.id ?? null);
    setBorrador(abrir ? structuredClone(abrir) : null);
    setCambios(false);
  }, [planes.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const plan: Plan | null = useMemo(
    () =>
      borrador
        ? {
            anio,
            supuestos: limpiarSupuestos(borrador.supuestos),
            vendedores: borrador.vendedores.map((v, i) => limpiarVendedor(v, anio, i)),
          }
        : null,
    [borrador, anio],
  );
  const resultado = useMemo(() => (plan ? proyectar(plan) : null), [plan]);

  const abrir = async (id: string) => {
    if (cambios && !(await confirmar({ mensaje: "Hay cambios sin guardar en este escenario. ¿Descartarlos?", textoAceptar: "Descartar" })))
      return;
    const p = lista.find((x) => x.id === id) ?? null;
    setElegido(id);
    setBorrador(p ? structuredClone(p) : null);
    setCambios(false);
    setAviso("");
  };

  const editar = (f: (b: Escenario) => Escenario) => {
    setBorrador((b) => (b ? f(structuredClone(b)) : b));
    setCambios(true);
    setAviso("");
  };

  /** Equipo inicial: los usuarios activos que venden, ya en el equipo desde antes del año. */
  const equipoActual = (): VendedorPlan[] => {
    const cuota = historico.ganadas_mes_vendedor ? Math.max(0.5, Math.round(historico.ganadas_mes_vendedor * 2) / 2) : 1;
    return perfiles
      .filter((p) => p.activo && p.rol !== "admin")
      .map((p, i) => ({ ...vendedorNuevo(i + 1, `${anio - 1}-01-01`, p.id, p.nombre || p.correo), entidades_mes: cuota }));
  };

  const supuestosHistoricos = (): SupuestosPlan => ({
    ...SUPUESTOS_BASE,
    ticket_mensual: Math.round(historico.ticket_mensual ?? SUPUESTOS_BASE.ticket_mensual),
    ticket_implementacion: Math.round(historico.ticket_implementacion ?? SUPUESTOS_BASE.ticket_implementacion),
    conversion: Math.round(historico.conversion ?? SUPUESTOS_BASE.conversion),
    ciclo_meses: Math.round(historico.ciclo_meses ?? SUPUESTOS_BASE.ciclo_meses),
    mrr_inicial: Math.round(historico.mrr_actual),
  });

  const crear = async (copiar: boolean) => {
    const n = (nuevoNombre ?? "").trim();
    if (n.length < 2) return setError("Escriba un nombre para el escenario (por ejemplo «10 vendedores»).");
    const base = copiar && borrador
      ? { supuestos: borrador.supuestos, vendedores: borrador.vendedores, descripcion: borrador.descripcion }
      : { supuestos: supuestosHistoricos(), vendedores: equipoActual(), descripcion: "" };
    const { data, error: e } = await supabase
      .from("planes_venta")
      .insert({ anio, nombre: n, ...base })
      .select("*")
      .single();
    if (e) return setError("No se creó el escenario: " + errorText(e));
    setError("");
    setNuevoNombre(null);
    setElegido((data as Escenario).id);
    setAviso(`Escenario «${n}» creado.`);
    planes.reload();
  };

  const guardar = async (): Promise<boolean> => {
    if (!borrador || !plan) return false;
    setGuardando(true);
    const { error: e } = await supabase
      .from("planes_venta")
      .update({
        nombre: borrador.nombre,
        descripcion: borrador.descripcion,
        supuestos: plan.supuestos,
        vendedores: plan.vendedores,
      })
      .eq("id", borrador.id);
    setGuardando(false);
    if (e) {
      setError("No se guardó: " + errorText(e));
      return false;
    }
    setError("");
    setCambios(false);
    setAviso("Escenario guardado.");
    planes.reload();
    return true;
  };

  const eliminar = async () => {
    if (!borrador) return;
    const ok = await confirmar({
      titulo: "Eliminar escenario",
      mensaje: `¿Eliminar el escenario «${borrador.nombre}»? Las metas que ya cargó al pronóstico se quedan como están.`,
      textoAceptar: "Eliminar",
      peligro: true,
    });
    if (!ok) return;
    const { error: e } = await supabase.from("planes_venta").delete().eq("id", borrador.id);
    if (e) return setError("No se eliminó: " + errorText(e));
    setElegido(null);
    setAviso("Escenario eliminado.");
    planes.reload();
  };

  /** Convierte el escenario en el plan oficial del año y carga sus metas al pronóstico. */
  const aplicar = async () => {
    if (!borrador || !plan || !resultado) return;
    const mesActual = hoy().slice(0, 8) + "01";
    const desde = mesActual > `${anio}-01-01` ? mesActual : `${anio}-01-01`;
    const metas = metasDelPlan(plan, resultado, desde);
    const sinUsuario = plan.vendedores.filter((v) => !v.perfil_id);
    const existentes = await supabase
      .from("metas")
      .select("perfil_id,mes,valor_mensual")
      .gte("mes", desde)
      .lte("mes", `${anio}-12-01`)
      .gt("valor_mensual", 0);
    const conMeta = new Set(((existentes.data as { perfil_id: string; mes: string }[] | null) ?? []).map((m) => `${m.perfil_id}|${m.mes.slice(0, 10)}`));
    const reemplaza = metas.filter((m) => conMeta.has(`${m.perfil_id}|${m.mes}`)).length;
    const personas = new Set(metas.map((m) => m.perfil_id)).size;
    const ok = await confirmar({
      titulo: `Plan oficial ${anio}`,
      mensaje: `«${borrador.nombre}» quedará como el plan oficial de ${anio} y sus metas pasan al Pronóstico.`,
      puntos: [
        `${metas.length} metas mensuales para ${personas} ${personas === 1 ? "persona" : "personas"}, de ${nombreMes(desde)} a diciembre.`,
        ...(reemplaza ? [`Reemplaza ${reemplaza} metas que ya estaban fijadas en esos meses.`] : []),
        ...(desde > `${anio}-01-01` ? ["Los meses ya pasados no se tocan."] : []),
        ...(sinUsuario.length
          ? [`${sinUsuario.length} ${sinUsuario.length === 1 ? "puesto por contratar no tiene" : "puestos por contratar no tienen"} usuario: sus metas se cargan cuando los vincule y vuelva a cargar el plan.`]
          : []),
      ],
      textoAceptar: "Cargar metas",
    });
    if (!ok) return;
    if (cambios && !(await guardar())) return;
    setGuardando(true);
    const r1 = metas.length ? await supabase.from("metas").upsert(metas, { onConflict: "perfil_id,mes" }) : { error: null };
    if (r1.error) {
      setGuardando(false);
      return setError("No se cargaron las metas: " + errorText(r1.error));
    }
    const r2 = await supabase.from("planes_venta").update({ oficial: false }).eq("anio", anio).neq("id", borrador.id).eq("oficial", true);
    const r3 = r2.error
      ? r2
      : await supabase
          .from("planes_venta")
          .update({ oficial: true, aplicado_en: new Date().toISOString(), aplicado_por: (await supabase.auth.getUser()).data.user?.id ?? null })
          .eq("id", borrador.id);
    setGuardando(false);
    if (r3.error) return setError("Las metas se cargaron, pero no se marcó el plan oficial: " + errorText(r3.error));
    setError("");
    setAviso(`Plan oficial de ${anio}: ${metas.length} metas cargadas al Pronóstico.`);
    planes.reload();
  };

  const oficial = lista.find((p) => p.oficial);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Plan estratégico de ventas</h1>
          <p className="sub">
            Cuánto se puede vender en {anio} mes a mes según el equipo: compare escenarios (por ejemplo 4 frente a 10
            vendedores) y cargue las metas del elegido al Pronóstico.
          </p>
        </div>
        <div className="actions mes-selector">
          <button type="button" className="btn" onClick={() => setAnio(anio - 1)} aria-label="Año anterior">‹</button>
          <b>{anio}</b>
          <button type="button" className="btn" onClick={() => setAnio(anio + 1)} aria-label="Año siguiente">›</button>
        </div>
      </div>

      <ErrorBox error={planes.error || error} reintentar={planes.error ? planes.reload : undefined} />
      {aviso && <div className="okbox" role="status">{aviso}</div>}

      <section className="panel plan-escenarios">
        <div className="body">
          <div className="actions">
            <span className="note">Escenarios de {anio}:</span>
            {lista.map((p) => (
              <button
                key={p.id}
                type="button"
                className={"chip-escenario" + (p.id === elegido ? " activo" : "")}
                aria-pressed={p.id === elegido}
                onClick={() => p.id !== elegido && abrir(p.id)}
              >
                {p.nombre}
                {p.oficial && <span className="pill st-aprobada">Oficial</span>}
              </button>
            ))}
            {nuevoNombre === null ? (
              <>
                <button type="button" className="btn small" onClick={() => { setNuevoNombre(""); setError(""); }}>+ Escenario nuevo</button>
              </>
            ) : (
              <span className="actions">
                <input
                  autoFocus
                  value={nuevoNombre}
                  maxLength={80}
                  placeholder="Nombre, p. ej. 10 vendedores"
                  aria-label="Nombre del escenario nuevo"
                  onChange={(e) => setNuevoNombre(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && crear(false)}
                />
                <button type="button" className="small" onClick={() => crear(false)}>Crear con el equipo actual</button>
                {borrador && <button type="button" className="btn small" onClick={() => crear(true)}>Copiar «{borrador.nombre}»</button>}
                <button type="button" className="btn small" onClick={() => setNuevoNombre(null)}>Cancelar</button>
              </span>
            )}
          </div>
          {borrador && (
            <div className="actions plan-acciones">
              <input
                className="plan-nombre"
                value={borrador.nombre}
                maxLength={80}
                aria-label="Nombre del escenario"
                onChange={(e) => editar((b) => ({ ...b, nombre: e.target.value }))}
              />
              <button type="button" onClick={guardar} disabled={!cambios || guardando}>
                {guardando ? "Guardando…" : cambios ? "Guardar cambios" : "Guardado"}
              </button>
              <button type="button" className="btn" onClick={aplicar} disabled={guardando}>
                {borrador.oficial ? "Volver a cargar metas" : "Hacer oficial y cargar metas"}
              </button>
              <button type="button" className="btn danger" onClick={eliminar} disabled={guardando}>Eliminar</button>
              <span className="note">
                {borrador.oficial && borrador.aplicado_en
                  ? `Oficial · metas cargadas el ${new Date(borrador.aplicado_en).toLocaleDateString("es-CO")}`
                  : oficial
                    ? `El oficial de ${anio} es «${oficial.nombre}».`
                    : `Aún no hay plan oficial para ${anio}.`}
              </span>
            </div>
          )}
        </div>
      </section>

      <Pestanas<PestanaPlan> etiqueta="Secciones del plan" activa={pestana} pestanas={PESTANAS} onCambio={cambiarPestana} />

      {planes.loading && !planes.data ? (
        <Cargando />
      ) : pestana === "historico" ? (
        <HistoricoPanel h={historico} cargando={ops.loading && !ops.data} error={ops.error} />
      ) : pestana === "comparar" ? (
        <Comparar anio={anio} lista={lista} borrador={borrador} />
      ) : !borrador || !plan || !resultado ? (
        <Panel titulo={`Plan ${anio}`} color="teal">
          <p className="empty">
            No hay escenarios para {anio}. Cree uno con «+ Escenario nuevo»: arranca con el equipo actual y los
            promedios de su embudo, y desde ahí agrega vendedores por contratar.
          </p>
        </Panel>
      ) : pestana === "equipo" ? (
        <Equipo
          anio={anio}
          plan={plan}
          resultado={resultado}
          historico={historico}
          perfiles={perfiles.filter((p) => p.activo)}
          editar={editar}
          supuestosHistoricos={supuestosHistoricos}
        />
      ) : (
        <Proyeccion plan={plan} r={resultado} nombre={nombre} />
      )}
    </>
  );
}

/* --------------------------------------------------------------------------------------------- */

function Kpis({ r }: { r: ResultadoPlan }) {
  const t = r.totales;
  return (
    <div className="kpis">
      <div className="kpi">
        <span>Entidades nuevas en el año</span>
        <b>{entero(t.entidades)}</b>
        <small>Valor mensual nuevo {copCorto(t.mrr_nuevo)}</small>
      </div>
      <div className="kpi" style={{ borderTopColor: "var(--m-rad)" }}>
        <span>Valor mensual a diciembre</span>
        <b className="money">{copCorto(t.mrr_final)}</b>
        <small>Recurrente anual {copCorto(t.arr_final)} · empezó en {copCorto(t.mrr_inicial)}</small>
      </div>
      <div className="kpi" style={{ borderTopColor: "var(--m-adm)" }}>
        <span>Facturación del año</span>
        <b className="money">{copCorto(t.ingresos)}</b>
        <small>Incluye {copCorto(t.implementacion)} de implementaciones</small>
      </div>
      <div className="kpi" style={{ borderTopColor: "var(--m-fact)" }}>
        <span>Costo comercial</span>
        <b className="money">{copCorto(t.costo_equipo + t.comisiones)}</b>
        <small>Equipo {copCorto(t.costo_equipo)} · comisiones {copCorto(t.comisiones)}</small>
      </div>
      <div className="kpi" style={{ borderTopColor: "var(--m-inv)" }}>
        <span>Oportunidades por abrir</span>
        <b>{Math.ceil(t.oportunidades_abrir).toLocaleString("es-CO")}</b>
        <small>{Math.ceil(t.oportunidades_abrir / 12)} al mes, para cumplir con la conversión</small>
      </div>
    </div>
  );
}

function Equipo({
  anio,
  plan,
  resultado,
  historico,
  perfiles,
  editar,
  supuestosHistoricos,
}: {
  anio: number;
  plan: Plan;
  resultado: ResultadoPlan;
  historico: Historico;
  perfiles: { id: string; nombre: string; correo: string; rol: string }[];
  editar: (f: (b: Escenario) => Escenario) => void;
  supuestosHistoricos: () => SupuestosPlan;
}) {
  const [cuantos, setCuantos] = useState(1);
  const [desdeNuevos, setDesdeNuevos] = useState(`${anio}-03-01`);
  const meses = Array.from({ length: 12 }, (_, i) => sumarMeses(`${anio}-01-01`, i));
  const s = plan.supuestos;
  const setS = (k: keyof SupuestosPlan, v: number | null) =>
    editar((b) => ({ ...b, supuestos: { ...limpiarSupuestos(b.supuestos), [k]: v ?? 0 } }));
  const setV = (i: number, cambio: Partial<VendedorPlan>) =>
    editar((b) => ({ ...b, vendedores: b.vendedores.map((v, j) => (j === i ? { ...v, ...cambio } : v)) }));
  const quitar = (i: number) => editar((b) => ({ ...b, vendedores: b.vendedores.filter((_, j) => j !== i) }));
  const agregar = () =>
    editar((b) => {
      const n = b.vendedores.length;
      const cuota = Number(b.vendedores[0]?.entidades_mes) || 2;
      const nuevos = Array.from({ length: Math.max(1, Math.min(20, cuantos)) }, (_, k) => ({
        ...vendedorNuevo(n + k + 1, desdeNuevos),
        id: `v${Date.now().toString(36)}${n + k}`,
        entidades_mes: cuota,
        meses_sin_cierre: Math.round(limpiarSupuestos(b.supuestos).ciclo_meses),
      }));
      return { ...b, vendedores: [...b.vendedores, ...nuevos] };
    });
  const yaEsta = `${anio - 1}-01-01`;
  const usados = new Set(plan.vendedores.map((v) => v.perfil_id).filter(Boolean));

  const campo = (k: keyof SupuestosPlan, titulo: string, tipo: "pesos" | "entero" | "porcentaje", ayuda: string, hist?: string | null) => (
    <label className="plan-supuesto">
      <span>{titulo}</span>
      {tipo === "pesos" ? (
        <NumeroInput tipo="pesos" value={s[k]} onChange={(n) => setS(k, n)} aria-label={titulo} />
      ) : (
        <input
          type="number"
          min={LIMITES[k][0]}
          max={LIMITES[k][1]}
          step={tipo === "porcentaje" ? 0.5 : 1}
          value={s[k]}
          onChange={(e) => setS(k, Number(e.target.value))}
          aria-label={titulo}
        />
      )}
      <small>
        {ayuda}
        {hist && <> · <b>Histórico: {hist}</b></>}
      </small>
    </label>
  );

  return (
    <>
      <Kpis r={resultado} />
      <Panel
        titulo={`Equipo comercial · ${plan.vendedores.length} ${plan.vendedores.length === 1 ? "vendedor" : "vendedores"}`}
        color="teal"
      >
        <p className="note" style={{ marginTop: 0 }}>
          Cada vendedor tiene su cuota a plena capacidad. Quien entra nuevo pasa unos meses sin cerrar (el ciclo de
          venta) y luego sube poco a poco hasta su cuota. Vincule cada puesto a su usuario para que reciba sus metas.
        </p>
        <div className="tabla-scroll">
          <table className="tabla-pronostico tabla-equipo">
            <thead>
              <tr>
                <th>Vendedor</th>
                <th>Usuario del CRM</th>
                <th>Entra</th>
                <th>Sale</th>
                <th title="Entidades nuevas al mes cuando ya está a plena capacidad">Cuota al mes</th>
                <th title="Meses desde que entra sin cerrar ventas">Meses sin cierre</th>
                <th title="Meses que tarda en llegar a su cuota completa">Meses de rampa</th>
                <th title="Valor mensual promedio propio; vacío = el promedio del plan">Valor mensual</th>
                <th>En el año</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {plan.vendedores.map((v, i) => {
                const rv = resultado.vendedores[i];
                return (
                  <tr key={v.id}>
                    <td>
                      <input value={v.nombre} maxLength={80} aria-label="Nombre del puesto" onChange={(e) => setV(i, { nombre: e.target.value })} />
                    </td>
                    <td>
                      <select
                        value={v.perfil_id ?? ""}
                        aria-label={`Usuario de ${v.nombre}`}
                        onChange={(e) => {
                          const p = perfiles.find((x) => x.id === e.target.value);
                          setV(i, { perfil_id: p?.id ?? null, ...(p && /por contratar|^vendedor \d+$/i.test(v.nombre) ? { nombre: p.nombre || p.correo } : {}) });
                        }}
                      >
                        <option value="">Por contratar</option>
                        {perfiles
                          .filter((p) => p.id === v.perfil_id || !usados.has(p.id))
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.nombre || p.correo}
                              {perfiles.filter((x) => x.nombre === p.nombre).length > 1 ? ` (${p.correo})` : ""}
                            </option>
                          ))}
                      </select>
                    </td>
                    <td>
                      <select value={v.desde < `${anio}-01-01` ? yaEsta : v.desde} aria-label="Mes en que entra" onChange={(e) => setV(i, { desde: e.target.value })}>
                        <option value={yaEsta}>Ya está</option>
                        {meses.map((m) => <option key={m} value={m}>{mesAnio(m)}</option>)}
                      </select>
                    </td>
                    <td>
                      <select value={v.hasta ?? ""} aria-label="Mes en que sale" onChange={(e) => setV(i, { hasta: e.target.value || null })}>
                        <option value="">—</option>
                        {meses.map((m) => <option key={m} value={m}>{mesAnio(m)}</option>)}
                      </select>
                    </td>
                    <td>
                      <input type="number" className="corto" min={0} max={100} step={0.5} value={v.entidades_mes} aria-label="Entidades nuevas al mes" onChange={(e) => setV(i, { entidades_mes: Number(e.target.value) })} />
                    </td>
                    <td>
                      <input type="number" className="corto" min={0} max={24} value={v.meses_sin_cierre} aria-label="Meses sin cierre" onChange={(e) => setV(i, { meses_sin_cierre: Number(e.target.value) })} />
                    </td>
                    <td>
                      <input type="number" className="corto" min={0} max={24} value={v.meses_rampa} aria-label="Meses de rampa" onChange={(e) => setV(i, { meses_rampa: Number(e.target.value) })} />
                    </td>
                    <td>
                      <NumeroInput tipo="pesos" value={v.ticket_mensual ?? null} onChange={(n) => setV(i, { ticket_mensual: n || null })} aria-label="Valor mensual propio" />
                    </td>
                    <td className="plan-anio">
                      <b>{rv.meta_entidades} entidades</b>
                      <div className="note">{copCorto(rv.mrr_nuevo)}/mes nuevo</div>
                      <Curva v={v} anio={anio} />
                    </td>
                    <td>
                      <button type="button" className="btn small" aria-label={`Quitar ${v.nombre}`} title="Quitar" onClick={() => quitar(i)}>✕</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="actions plan-agregar" style={{ marginTop: 10 }}>
          <span>Agregar</span>
          <input type="number" className="corto" min={1} max={20} value={cuantos} aria-label="Cuántos vendedores agregar" onChange={(e) => setCuantos(Number(e.target.value))} />
          <span>{cuantos === 1 ? "vendedor por contratar" : "vendedores por contratar"} desde</span>
          <select value={desdeNuevos} aria-label="Mes de contratación" onChange={(e) => setDesdeNuevos(e.target.value)}>
            {meses.map((m) => <option key={m} value={m}>{nombreMes(m)}</option>)}
          </select>
          <button type="button" className="small" onClick={agregar}>Agregar</button>
        </div>
      </Panel>

      <Panel
        titulo="Supuestos del plan"
        color="adm"
        accion={<button type="button" onClick={() => editar((b) => ({ ...b, supuestos: supuestosHistoricos() }))}>Usar el histórico</button>}
      >
        <div className="plan-supuestos">
          {campo("ticket_mensual", "Valor mensual promedio por entidad", "pesos", "Lo que paga al mes un cliente nuevo", historico.ticket_mensual ? cop(historico.ticket_mensual) : null)}
          {campo("ticket_implementacion", "Implementación promedio", "pesos", "Se cobra una vez", historico.ticket_implementacion ? cop(historico.ticket_implementacion) : null)}
          {campo("conversion", "Conversión (%)", "porcentaje", "De cada 100 oportunidades cerradas, cuántas se ganan", historico.conversion !== null ? `${Math.round(historico.conversion)} %` : null)}
          {campo("ciclo_meses", "Ciclo de venta (meses)", "entero", "Desde que se abre la oportunidad hasta que se gana", historico.ciclo_meses !== null ? `${entero(historico.ciclo_meses)} meses` : null)}
          {campo("retiro_mensual", "Retiro mensual (%)", "porcentaje", "Parte del valor recurrente que se pierde cada mes por clientes que se van")}
          {campo("mrr_inicial", "Valor mensual al empezar el año", "pesos", "Clientes activos el 1 de enero", historico.mrr_actual ? cop(historico.mrr_actual) : null)}
          {campo("costo_vendedor", "Costo mensual por vendedor", "pesos", "Sueldo, prestaciones y viáticos")}
          {campo("comision", "Comisión (%)", "porcentaje", "Sobre el valor del primer año (implementación + 12 meses)")}
        </div>
      </Panel>
    </>
  );
}

/** Mini curva de arranque del vendedor (12 barritas, una por mes). */
function Curva({ v, anio }: { v: VendedorPlan; anio: number }) {
  const r = proyectar({ anio, supuestos: SUPUESTOS_BASE, vendedores: [v] });
  return (
    <div className="curva" aria-hidden="true">
      {r.meses.map((m) => {
        const c = m.por_vendedor[v.id].capacidad;
        return <i key={m.mes} title={`${nombreMes(m.mes)}: ${Math.round(c * 100)} %`} style={{ height: `${Math.max(2, c * 18)}px`, opacity: m.por_vendedor[v.id].activo ? 1 : 0.25 }} />;
      })}
    </div>
  );
}

function Proyeccion({ plan, r, nombre }: { plan: Plan; r: ResultadoPlan; nombre: (id: string | null) => string }) {
  return (
    <>
      <Kpis r={r} />
      <Panel titulo="Valor mensual recurrente, mes a mes" color="teal">
        <GraficoLineas series={[{ nombre: "Valor mensual", color: COLORES[0], valores: r.meses.map((m) => m.mrr) }]} meses={r.meses.map((m) => m.mes)} />
      </Panel>
      <Panel titulo="Proyección del equipo" color="adm">
        <div className="tabla-scroll">
          <table className="tabla-pronostico">
            <thead>
              <tr>
                <th>Mes</th>
                <th>Vendedores</th>
                <th>Entidades nuevas</th>
                <th>Valor mensual nuevo</th>
                <th>Retiros</th>
                <th>Valor mensual al cierre</th>
                <th>Facturación</th>
                <th>Costo comercial</th>
                <th title="Oportunidades que hay que abrir este mes para ganar lo proyectado al final del ciclo de venta">Oport. por abrir</th>
              </tr>
            </thead>
            <tbody>
              {r.meses.map((m) => (
                <tr key={m.mes}>
                  <td className="cap">{nombreMes(m.mes)}</td>
                  <td>{m.vendedores_activos}</td>
                  <td>{entero(m.entidades)}</td>
                  <td className="money">{cop(m.mrr_nuevo)}</td>
                  <td className="money">{m.mrr_perdido ? "−" + cop(m.mrr_perdido) : "—"}</td>
                  <td className="money"><b>{cop(m.mrr)}</b></td>
                  <td className="money">{cop(m.ingreso)}</td>
                  <td className="money">{cop(m.costo_equipo + m.comisiones)}</td>
                  <td>{Math.ceil(m.oportunidades_abrir)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Año</td>
                <td>{r.totales.vendedores_fin} al cierre</td>
                <td>{entero(r.totales.entidades)}</td>
                <td className="money">{cop(r.totales.mrr_nuevo)}</td>
                <td className="money">−{cop(r.meses.reduce((a, m) => a + m.mrr_perdido, 0))}</td>
                <td className="money">{cop(r.totales.mrr_final)}</td>
                <td className="money">{cop(r.totales.ingresos)}</td>
                <td className="money">{cop(r.totales.costo_equipo + r.totales.comisiones)}</td>
                <td>{Math.ceil(r.totales.oportunidades_abrir)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>
      <Panel titulo="Metas por vendedor (entidades nuevas al mes)" color="fact">
        <p className="note" style={{ marginTop: 0 }}>
          Estas son las metas que pasan al Pronóstico al hacer oficial el escenario: entidades enteras y su valor
          mensual. El retorno es el valor del primer año que trae cada vendedor por cada peso que cuesta.
        </p>
        <div className="tabla-scroll">
          <table className="tabla-pronostico compacta">
            <thead>
              <tr>
                <th>Vendedor</th>
                {r.meses.map((m) => <th key={m.mes} className="cap">{mesCorto(m.mes)}</th>)}
                <th>Año</th>
                <th>Valor 1er año</th>
                <th>Costo</th>
                <th>Retorno</th>
              </tr>
            </thead>
            <tbody>
              {plan.vendedores.map((v, i) => {
                const rv = r.vendedores[i];
                return (
                  <tr key={v.id}>
                    <td>
                      <b>{v.nombre}</b>
                      <div className="note">{v.perfil_id ? nombre(v.perfil_id) : "Por contratar"}</div>
                    </td>
                    {r.meses.map((m) => {
                      const f = m.por_vendedor[v.id];
                      return <td key={m.mes} className={f.activo ? "" : "note"}>{f.activo ? f.meta_entidades : "·"}</td>;
                    })}
                    <td><b>{rv.meta_entidades}</b></td>
                    <td className="money">{copCorto(rv.valor_primer_anio)}</td>
                    <td className="money">{copCorto(rv.costo)}</td>
                    <td className={rv.retorno !== null && rv.retorno < 1 ? "atrasada" : ""}>{rv.retorno === null ? "—" : `${entero(rv.retorno)}×`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

function Comparar({ anio, lista, borrador }: { anio: number; lista: Escenario[]; borrador: Escenario | null }) {
  const [elegidos, setElegidos] = useState<string[]>(() => lista.slice(0, 4).map((p) => p.id));
  const usados = lista.filter((p) => elegidos.includes(p.id)).slice(0, 4);
  const filas = usados.map((p) => {
    const fuente = borrador && borrador.id === p.id ? borrador : p;
    const plan: Plan = { anio, supuestos: limpiarSupuestos(fuente.supuestos), vendedores: fuente.vendedores.map((v, i) => limpiarVendedor(v, anio, i)) };
    return { p, plan, r: proyectar(plan) };
  });
  const color = (id: string) => COLORES[lista.findIndex((p) => p.id === id) % COLORES.length];
  if (lista.length < 2)
    return (
      <Panel titulo="Comparar escenarios" color="teal">
        <p className="empty">Cree al menos dos escenarios de {anio} (por ejemplo «4 vendedores» y «10 vendedores») para compararlos.</p>
      </Panel>
    );
  const metricas: { titulo: string; valor: (r: ResultadoPlan, plan: Plan) => string }[] = [
    { titulo: "Vendedores al cierre", valor: (r) => String(r.totales.vendedores_fin) },
    { titulo: "Entidades nuevas", valor: (r) => entero(r.totales.entidades) },
    { titulo: "Valor mensual a diciembre", valor: (r) => cop(r.totales.mrr_final) },
    { titulo: "Recurrente anual al cierre", valor: (r) => cop(r.totales.arr_final) },
    { titulo: "Facturación del año", valor: (r) => cop(r.totales.ingresos) },
    { titulo: "Costo comercial", valor: (r) => cop(r.totales.costo_equipo + r.totales.comisiones) },
    { titulo: "Facturación menos costo comercial", valor: (r) => cop(r.totales.ingresos - r.totales.costo_equipo - r.totales.comisiones) },
    { titulo: "Oportunidades por abrir al mes", valor: (r) => String(Math.ceil(r.totales.oportunidades_abrir / 12)) },
  ];
  return (
    <>
      <Panel titulo={`Comparar escenarios de ${anio}`} color="teal">
        <div className="actions" style={{ marginBottom: 10 }}>
          {lista.map((p) => (
            <label key={p.id} className="check">
              <input
                type="checkbox"
                checked={elegidos.includes(p.id)}
                disabled={!elegidos.includes(p.id) && elegidos.length >= 4}
                onChange={(e) => setElegidos(e.target.checked ? [...elegidos, p.id] : elegidos.filter((x) => x !== p.id))}
              />{" "}
              <i className="sw" style={{ background: color(p.id) }} /> {p.nombre}
            </label>
          ))}
          <span className="note">Hasta 4 a la vez.</span>
        </div>
        {filas.length > 0 && (
          <GraficoLineas
            meses={filas[0].r.meses.map((m) => m.mes)}
            series={filas.map(({ p, r }) => ({ nombre: p.nombre, color: color(p.id), valores: r.meses.map((m) => m.mrr) }))}
          />
        )}
      </Panel>
      {filas.length > 0 && (
        <Panel titulo="Resultado del año" color="adm">
          <div className="tabla-scroll">
            <table className="tabla-pronostico">
              <thead>
                <tr>
                  <th />
                  {filas.map(({ p }) => (
                    <th key={p.id}>
                      <i className="sw" style={{ background: color(p.id) }} /> {p.nombre}
                      {p.oficial && <> <span className="pill st-aprobada">Oficial</span></>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {metricas.map((m) => (
                  <tr key={m.titulo}>
                    <td><b>{m.titulo}</b></td>
                    {filas.map(({ p, r, plan }) => <td key={p.id} className="money">{m.valor(r, plan)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </>
  );
}

/** Líneas del valor mensual por mes; una serie por escenario. Pasar el mouse muestra el valor de cada mes. */
function GraficoLineas({ meses, series }: { meses: string[]; series: { nombre: string; color: string; valores: number[] }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 760;
  const H = 240;
  const izq = 64;
  const der = 120;
  const arr = 14;
  const aba = 26;
  const max = Math.max(1, ...series.flatMap((s) => s.valores));
  const paso = Math.pow(10, Math.floor(Math.log10(max)));
  const tope = Math.ceil(max / paso) * paso;
  const x = (i: number) => izq + (i * (W - izq - der)) / Math.max(1, meses.length - 1);
  const y = (v: number) => arr + (1 - v / tope) * (H - arr - aba);
  const marcas = [0, 0.25, 0.5, 0.75, 1].map((f) => f * tope);
  // Etiquetas al final de cada línea, separadas para que no se monten.
  const finales = series.map((s, i) => ({ i, y: y(s.valores[s.valores.length - 1] ?? 0) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < finales.length; k++) if (finales[k].y - finales[k - 1].y < 26) finales[k].y = finales[k - 1].y + 26;
  const posFinal = (i: number) => finales.find((f) => f.i === i)!.y;
  return (
    <div className="grafico-plan">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Valor mensual recurrente por mes" onMouseLeave={() => setHover(null)}>
        {marcas.map((v) => (
          <g key={v}>
            <line x1={izq} x2={W - der} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeWidth={1} />
            <text x={izq - 8} y={y(v) + 4} textAnchor="end" className="eje">{copCorto(v).replace("$ ", "")}</text>
          </g>
        ))}
        {meses.map((m, i) => (
          <text key={m} x={x(i)} y={H - 6} textAnchor="middle" className="eje cap">{mesCorto(m)}</text>
        ))}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={arr} y2={H - aba} stroke="var(--muted)" strokeDasharray="3 3" />}
        {series.map((s, si) => (
          <g key={s.nombre}>
            <polyline fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" points={s.valores.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
            {hover !== null && <circle cx={x(hover)} cy={y(s.valores[hover])} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />}
            <circle cx={x(s.valores.length - 1)} cy={y(s.valores[s.valores.length - 1])} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
            <text x={W - der + 10} y={posFinal(si) - 2} className="etq">{s.nombre.length > 18 ? s.nombre.slice(0, 17) + "…" : s.nombre}</text>
            <text x={W - der + 10} y={posFinal(si) + 12} className="etq valor">{copCorto(s.valores[s.valores.length - 1])}</text>
          </g>
        ))}
        {meses.map((m, i) => (
          <rect key={m} x={x(i) - (W - izq - der) / 22} y={arr} width={(W - izq - der) / 11} height={H - arr - aba} fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      {hover !== null && (
        <div className="tooltip-plan" style={{ left: `${(x(hover) / W) * 100}%` }}>
          <b className="cap">{nombreMes(meses[hover])}</b>
          {series.map((s) => (
            <div key={s.nombre}>
              <i className="sw" style={{ background: s.color }} /> {s.nombre}: <b>{cop(s.valores[hover])}</b>
            </div>
          ))}
        </div>
      )}
      {series.length > 1 && (
        <p className="leyenda">
          {series.map((s) => (
            <span key={s.nombre}>
              <i className="sw" style={{ background: s.color }} /> {s.nombre}{" "}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

function HistoricoPanel({ h, cargando, error }: { h: Historico; cargando: boolean; error: string }) {
  if (cargando) return <Cargando />;
  return (
    <Panel titulo={`Lo que muestra el embudo (últimos ${h.meses} meses)`} color="teal">
      <ErrorBox error={error} />
      <p className="note" style={{ marginTop: 0 }}>
        Promedios de las oportunidades nuevas cerradas (sin renovaciones ni ampliaciones). En «Equipo y supuestos»,
        el botón «Usar el histórico» los copia al escenario. Con pocos cierres, los números son solo una referencia.
      </p>
      <div className="kpis">
        <div className="kpi">
          <span>Cerradas</span>
          <b>{h.ganadas + h.perdidas}</b>
          <small>{h.ganadas} ganadas · {h.perdidas} perdidas</small>
        </div>
        <div className="kpi" style={{ borderTopColor: "var(--m-rad)" }}>
          <span>Conversión</span>
          <b>{h.conversion === null ? "—" : `${Math.round(h.conversion)} %`}</b>
          <small>{h.conversion === null ? "Se calcula con 5 o más cerradas" : "Ganadas sobre cerradas"}</small>
        </div>
        <div className="kpi" style={{ borderTopColor: "var(--m-adm)" }}>
          <span>Valor mensual promedio</span>
          <b className="money">{h.ticket_mensual === null ? "—" : copCorto(h.ticket_mensual)}</b>
          <small>Implementación {h.ticket_implementacion === null ? "—" : copCorto(h.ticket_implementacion)}</small>
        </div>
        <div className="kpi" style={{ borderTopColor: "var(--m-fact)" }}>
          <span>Ciclo de venta</span>
          <b>{h.ciclo_meses === null ? "—" : `${entero(h.ciclo_meses)} meses`}</b>
          <small>De abrir la oportunidad a ganarla</small>
        </div>
        <div className="kpi" style={{ borderTopColor: "var(--m-inv)" }}>
          <span>Ganadas por vendedor</span>
          <b>{h.ganadas_mes_vendedor === null ? "—" : `${entero(h.ganadas_mes_vendedor)} al mes`}</b>
          <small>Valor mensual activo hoy {copCorto(h.mrr_actual)}</small>
        </div>
      </div>
      <p className="note">
        ¿Le falta información? Que cada oportunidad tenga su valor, su fecha de cierre y su motivo de pérdida; con eso el
        plan se ajusta solo. Vea también el <Link to="/pronostico">Pronóstico</Link> y los <Link to="/informes">Informes</Link>.
      </p>
    </Panel>
  );
}
