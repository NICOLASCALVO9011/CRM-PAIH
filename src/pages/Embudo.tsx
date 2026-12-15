import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { ETAPAS, MOTIVOS_PERDIDA, etapasPermitidas, puedePasar, copCorto, diasDesde, etapa as etapaDe, descargarCSV, cop, fecha, hoy } from "../lib/format";
import type { Etapa, FilaSalud, GuiaEtapa, Oportunidad } from "../lib/types";
import { Cargando, ErrorBox, Modal } from "../components/ui";
import { PuntoSalud } from "../components/Semaforo";
import { LIMITES_POR_DEFECTO, SALUD, saludDe, type LimitesEtapa, type ProximoPaso, type Salud } from "../lib/salud";
import { OportunidadForm } from "../components/forms";
import { criteriosFaltantes } from "../components/GuiaPanel";
import { PerdidaCampos, columnasPerdida, perdidaVacia, type DatosPerdida } from "../components/forms";
import { useConfirmar } from "../components/Confirmar";
import { EmbudoGrafico, type CalifResumen } from "../components/EmbudoGrafico";

/** Preferencias de vista que se recuerdan en este navegador (si el navegador lo permite). */
function leer<T>(k: string, def: T): T {
  try {
    const v = localStorage.getItem("embudo." + k);
    return v ? (JSON.parse(v) as T) : def;
  } catch {
    return def;
  }
}
function guardar(k: string, v: unknown) {
  try {
    localStorage.setItem("embudo." + k, JSON.stringify(v));
  } catch {
    /* sin almacenamiento: la preferencia dura solo esta visita */
  }
}
function usePref<T>(k: string, def: T) {
  const [v, setV] = useState<T>(() => leer(k, def));
  useEffect(() => guardar(k, v), [k, v]);
  return [v, setV] as const;
}

type Orden = "recientes" | "dias" | "valor" | "nombre";
const ORDENES: Record<Orden, string> = {
  recientes: "Movidas hace poco",
  dias: "Más días en la etapa",
  valor: "Mayor valor mensual",
  nombre: "Entidad (A-Z)",
};
/** Cuántas tarjetas se pintan por columna antes de pedir «Ver más». */
const LOTE = 25;

type TipoVenta = "" | "nueva" | "base";
/** Mes de la oportunidad para el filtro: el de cierre estimado si está abierta, el de cierre real si ya se cerró. */
const mesDe = (o: Oportunidad) => (o.etapa === "ganada" || o.etapa === "perdida" ? o.etapa_desde?.slice(0, 7) : o.cierre_estimado?.slice(0, 7)) ?? "";
const nombreMes = (m: string) => {
  const [a, n] = m.split("-").map(Number);
  const t = new Date(a, n - 1, 1).toLocaleDateString("es-CO", { month: "long", year: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};

type Temperatura = "" | Exclude<Salud, "cerrada"> | "sin_paso" | "atencion";
const TEMPERATURAS: Record<Exclude<Temperatura, "">, string> = {
  atencion: "Frías o enfriándose",
  fria: "Frías",
  enfriandose: "Enfriándose",
  al_dia: "Al día",
  sin_paso: "Sin próximo paso",
};

export default function Embudo() {
  const { confirmar } = useConfirmar();
  const { perfiles, nombre, puede } = useSession();
  const nav = useNavigate();
  const [resp, setResp] = usePref("responsable", "");
  const [depto, setDepto] = usePref("departamento", "");
  const [temp, setTemp] = usePref<Temperatura>("temperatura", "");
  const [orden, setOrden] = usePref<Orden>("orden", "recientes");
  const [vista, setVista] = usePref<"tablero" | "lista" | "grafico">("vista", "tablero");
  // Desde otras páginas se puede abrir directo el gráfico con /embudo?vista=grafico.
  const [params] = useSearchParams();
  const vistaPedida = params.get("vista");
  useEffect(() => {
    if (vistaPedida === "grafico" || vistaPedida === "lista" || vistaPedida === "tablero") setVista(vistaPedida);
  }, [vistaPedida, setVista]);
  const [mes, setMes] = usePref("mes", "");
  const [tipoVenta, setTipoVenta] = usePref<TipoVenta>("tipo", "");
  const [compactas, setCompactas] = usePref("compactas", true);
  const [colapsadas, setColapsadas] = usePref<Etapa[]>("colapsadas", []);
  const [cerradas, setCerradas] = usePref("cerradas", false);
  const [buscar, setBuscar] = useState("");
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set());
  const [cuantas, setCuantas] = useState<Partial<Record<Etapa | "lista", number>>>({});
  const [nueva, setNueva] = useState(false);
  const [sobre, setSobre] = useState<Etapa | null>(null);
  const [perder, setPerder] = useState<{ o: Oportunidad; d: DatosPerdida; error: string } | null>(null);
  const [error, setError] = useState("");

  const q = useQuery(() => supabase.from("oportunidades").select("*, entidades(id,nombre,ciudad,departamento)").order("actualizado_en", { ascending: false }), []);
  const lista = useMemo(() => (q.data as Oportunidad[] | null) ?? [], [q.data]);
  // Próximo paso de cada oportunidad: su tarea pendiente más cercana.
  const pend = useQuery(
    () => supabase.from("tareas").select("oportunidad_id,titulo,vence").eq("hecha", false).not("oportunidad_id", "is", null).order("vence").limit(5000),
    [],
  );
  const conf = useQuery(() => supabase.from("configuracion").select("limites_etapa").eq("id", 1).maybeSingle(), []);
  const limites: LimitesEtapa = (conf.data as { limites_etapa?: LimitesEtapa } | null)?.limites_etapa ?? LIMITES_POR_DEFECTO;
  const proximos = useMemo(() => {
    const m = new Map<string, ProximoPaso>();
    for (const t of (pend.data as { oportunidad_id: string; titulo: string; vence: string }[] | null) ?? []) {
      if (!m.has(t.oportunidad_id)) m.set(t.oportunidad_id, { titulo: t.titulo, vence: t.vence });
    }
    return m;
  }, [pend.data]);
  // Cuántas personas de la entidad participan en cada oportunidad (comité de compra).
  const comite = useQuery(() => supabase.from("oportunidad_contactos").select("oportunidad_id").limit(10000), []);
  const personas = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of (comite.data as { oportunidad_id: string }[] | null) ?? []) m.set(r.oportunidad_id, (m.get(r.oportunidad_id) ?? 0) + 1);
    return m;
  }, [comite.data]);
  const guias = useQuery(() => supabase.from("guia_etapas").select("*"), []);
  // Calificación de cada oportunidad abierta (para los colores del gráfico). Cada vendedor ve solo lo suyo.
  const califQ = useQuery(() => supabase.from("calificacion_oportunidades").select("oportunidad_id,puntaje,nivel,respondidos,faltan"), [vista === "grafico" ? lista.length : -1]);
  const calif = useMemo(
    () => new Map((((califQ.data as (CalifResumen & { oportunidad_id: string })[] | null) ?? []).map((c) => [c.oportunidad_id, c]))),
    [califQ.data],
  );
  const semaforo = useQuery(() => supabase.from("salud_oportunidades").select("oportunidad_id,puntaje,nivel,razones"), [lista.length]);
  const saludDB = useMemo(() => new Map(((semaforo.data as FilaSalud[] | null) ?? []).map((f) => [f.oportunidad_id, f])), [semaforo.data]);
  const guiaDe = (et: Etapa) => ((guias.data as GuiaEtapa[] | null) ?? []).find((g) => g.etapa === et);

  const saludes = useMemo(() => {
    const m = new Map<string, ReturnType<typeof saludDe>>();
    for (const o of lista) m.set(o.id, saludDe(o, proximos.get(o.id), limites));
    return m;
  }, [lista, proximos, limites]);
  const salud = (o: Oportunidad) => saludes.get(o.id) ?? saludDe(o, proximos.get(o.id), limites);

  const departamentos = useMemo(
    () => [...new Set(lista.map((o) => o.entidades?.departamento?.trim() ?? "").filter(Boolean))].sort((a, b) => a.localeCompare(b, "es")),
    [lista],
  );
  const meses = useMemo(() => [...new Set(lista.map(mesDe).filter(Boolean))].sort(), [lista]);

  const filtradas = useMemo(() => {
    const b = buscar.trim().toLowerCase();
    const r = lista.filter((o) => {
      if (resp && o.responsable_id !== resp) return false;
      if (depto && (o.entidades?.departamento ?? "").trim() !== depto) return false;
      if (mes && (mes === "sin" ? !!mesDe(o) : mesDe(o) !== mes)) return false;
      if (tipoVenta && ((o.tipo ?? "nueva") === "nueva") !== (tipoVenta === "nueva")) return false;
      if (b && !o.titulo.toLowerCase().includes(b) && !(o.entidades?.nombre ?? "").toLowerCase().includes(b) && !(o.entidades?.ciudad ?? "").toLowerCase().includes(b)) return false;
      if (temp) {
        const sa = saludes.get(o.id);
        if (!sa || sa.salud === "cerrada") return false;
        if (temp === "atencion" && sa.salud === "al_dia") return false;
        if (temp === "sin_paso" && proximos.has(o.id)) return false;
        if (temp !== "atencion" && temp !== "sin_paso" && sa.salud !== temp) return false;
      }
      return true;
    });
    const dias = (o: Oportunidad) => saludes.get(o.id)?.dias ?? 0;
    if (orden === "dias") r.sort((a, b) => dias(b) - dias(a));
    else if (orden === "valor") r.sort((a, b) => Number(b.valor_mensual) - Number(a.valor_mensual));
    else if (orden === "nombre") r.sort((a, b) => (a.entidades?.nombre ?? a.titulo).localeCompare(b.entidades?.nombre ?? b.titulo, "es"));
    return r;
  }, [lista, resp, depto, mes, tipoVenta, buscar, temp, orden, saludes, proximos]);

  // Cuántas hay por temperatura con los demás filtros puestos (para que el selector diga cuántas encontraría).
  const conteoTemp = useMemo(() => {
    const c = { fria: 0, enfriandose: 0, al_dia: 0, sin_paso: 0 };
    for (const o of lista) {
      if (resp && o.responsable_id !== resp) continue;
      if (depto && (o.entidades?.departamento ?? "").trim() !== depto) continue;
      const sa = saludes.get(o.id);
      if (!sa || sa.salud === "cerrada") continue;
      c[sa.salud as "fria" | "enfriandose" | "al_dia"]++;
      if (!proximos.has(o.id)) c.sin_paso++;
    }
    return c;
  }, [lista, resp, depto, saludes, proximos]);

  const columnas = ETAPAS.filter((e) => cerradas || (e.id !== "ganada" && e.id !== "perdida"));
  const hayFiltros = !!(resp || depto || mes || tipoVenta || temp || buscar.trim());

  const colapsar = (et: Etapa) => setColapsadas((c) => (c.includes(et) ? c.filter((x) => x !== et) : [...c, et]));
  const alternarTarjeta = (id: string) =>
    setAbiertas((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const limpiar = () => {
    setResp("");
    setDepto("");
    setMes("");
    setTipoVenta("");
    setTemp("");
    setBuscar("");
  };

  const mover = async (o: Oportunidad, et: Etapa, extra: Partial<Oportunidad> | null = null) => {
    if (o.etapa === et) return;
    if (!puedePasar(o.etapa, et)) {
      setError(
        o.etapa === "ganada" || o.etapa === "perdida"
          ? `«${o.titulo}» ya está ${etapaDe(o.etapa).nombre.toLowerCase()}: es una etapa final. Solo el gerente comercial puede reabrirla desde la oportunidad.`
          : `El embudo solo avanza: «${o.titulo}» no puede volver de ${etapaDe(o.etapa).nombre} a ${etapaDe(et).nombre}.`,
      );
      return;
    }
    if (et === "perdida" && !extra) {
      setPerder({ o, d: perdidaVacia(), error: "" });
      return;
    }
    if (et !== "perdida") {
      const faltan = criteriosFaltantes(o, guiaDe(o.etapa));
      if (
        faltan.length &&
        !(await confirmar({
          titulo: "Faltan datos de la etapa",
          mensaje: `Para salir de ${etapaDe(o.etapa).nombre} falta:`,
          puntos: faltan,
          textoAceptar: `Avanzar a ${etapaDe(et).nombre} de todas formas`,
        }))
      )
        return;
    }
    if (["propuesta", "negociacion", "ganada"].includes(et) && ["prospecto", "contacto", "demo"].includes(o.etapa)) {
      const { data } = await supabase.rpc("faltantes_para_proponer", { p_entidad: o.entidad_id });
      const faltan = ((data as string[] | null) ?? []).filter(Boolean);
      if (faltan.length) {
        setError(`Para pasar «${o.titulo}» a ${etapaDe(et).nombre}, registre primero ${faltan.join(" y ")} en la ficha de ${o.entidades?.nombre ?? "la entidad"}.`);
        return;
      }
    }
    setError("");
    const prob = etapaDe(et).prob;
    q.setData(lista.map((x) => (x.id === o.id ? { ...x, etapa: et, probabilidad: prob, etapa_desde: new Date().toISOString() } : x)));
    const { error } = await supabase.from("oportunidades").update({ etapa: et, probabilidad: prob, ...(extra ?? {}) }).eq("id", o.id);
    if (error) setError(errorText(error));
    q.reload();
    pend.reload();
  };

  const exportar = () =>
    descargarCSV(`embudo-paih-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Entidad", "Departamento", "Oportunidad", "Etapa", "Valor mensual", "Probabilidad %", "Valor ponderado", "Cierre estimado", "Responsable", "Días en la etapa", "Estado", "Próximo paso", "Fecha del próximo paso", "Motivo de pérdida"],
      ...filtradas.map((o) => [
        o.entidades?.nombre,
        o.entidades?.departamento ?? "",
        o.titulo,
        etapaDe(o.etapa).nombre,
        Math.round(o.valor_mensual),
        o.probabilidad,
        Math.round((o.valor_mensual * o.probabilidad) / 100),
        o.cierre_estimado ?? "",
        nombre(o.responsable_id),
        diasDesde(o.etapa_desde),
        SALUD[salud(o).salud].nombre,
        proximos.get(o.id)?.titulo ?? "",
        proximos.get(o.id)?.vence ?? "",
        MOTIVOS_PERDIDA[o.motivo_perdida] ?? "",
      ]),
    ]);

  const selectorEtapa = (o: Oportunidad) => (
    <select value={o.etapa} onChange={(e) => mover(o, e.target.value as Etapa)} aria-label="Cambiar etapa" disabled={o.etapa === "ganada" || o.etapa === "perdida"}>
      {etapasPermitidas(o.etapa).map((e) => (
        <option key={e.id} value={e.id}>
          {e.nombre}
        </option>
      ))}
    </select>
  );

  const diasTxt = (o: Oportunidad) => {
    const sa = salud(o);
    return sa.salud !== "cerrada" ? (
      <span className={"dias " + sa.salud} title={`${sa.dias} días en esta etapa; máximo recomendado ${sa.limite}${sa.motivo ? ". " + sa.motivo : ""}`}>
        {sa.dias} de {sa.limite} d
      </span>
    ) : (
      <span title="Días en esta etapa">{sa.dias} d</span>
    );
  };

  const tarjeta = (o: Oportunidad) => {
    const sa = salud(o);
    const px = proximos.get(o.id);
    const abierta = !compactas || abiertas.has(o.id);
    return (
      <article
        key={o.id}
        className={"card " + sa.salud + (abierta ? "" : " compacta")}
        title={sa.motivo || undefined}
        draggable
        onDragStart={(e) => e.dataTransfer.setData("text/plain", o.id)}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("select,a,button")) return;
          nav(`/oportunidades/${o.id}`);
        }}
      >
        <span className="card-top">
          <span className="e">{o.entidades?.nombre}</span>
          {compactas && (
            <button type="button" className="mas" aria-expanded={abierta} aria-label={abierta ? "Ver menos" : "Ver detalle"} title={abierta ? "Ver menos" : "Ver detalle"} onClick={() => alternarTarjeta(o.id)}>
              {abierta ? "−" : "+"}
            </button>
          )}
        </span>
        <Link className="t" to={`/oportunidades/${o.id}`}>
          {o.titulo}
        </Link>
        {o.tipo && o.tipo !== "nueva" && <span className={"chip-tipo " + o.tipo}>{o.tipo === "renovacion" ? "Renovación" : "Módulos opcionales"}</span>}
        {abierta ? (
          <>
            <span className="m">
              <span className="money">{cop(o.valor_mensual)}/mes</span>
              <span>{o.probabilidad} %</span>
              {sa.salud !== "cerrada" && <PuntoSalud s={saludDB.get(o.id)} />}
            </span>
            <span className="m">
              <span>{nombre(o.responsable_id)}</span>
              {diasTxt(o)}
            </span>
            {sa.salud !== "cerrada" && (
              <span className={"px" + (!px ? " falta" : px.vence < hoy() ? " vencido" : "")}>
                {px ? <>Próximo: {px.titulo} · {px.vence === hoy() ? "hoy" : fecha(px.vence)}</> : "Sin próximo paso"}
              </span>
            )}
            {sa.salud !== "cerrada" && o.etapa !== "prospecto" && (personas.get(o.id) ?? 0) < 2 && (
              <span className="px falta" title="En clínicas y hospitales decide un grupo: registre a más personas en la oportunidad">
                {(personas.get(o.id) ?? 0) === 0 ? "Sin contactos en la oportunidad" : "Solo 1 persona del cliente"}
              </span>
            )}
            {o.cierre_estimado && (
              <span className="m">
                <span>Cierre {fecha(o.cierre_estimado)}</span>
              </span>
            )}
            {selectorEtapa(o)}
          </>
        ) : (
          <span className="m">
            <span className="money">{o.valor_mensual ? copCorto(o.valor_mensual) + "/mes" : "Sin valor"}</span>
            {sa.salud !== "cerrada" && !px ? <span className="px falta">Sin próximo paso</span> : diasTxt(o)}
          </span>
        )}
      </article>
    );
  };

  const verMas = (k: Etapa | "lista", total: number) => {
    const n = cuantas[k] ?? LOTE;
    if (total <= n) return null;
    return (
      <button type="button" className="ver-mas" onClick={() => setCuantas((c) => ({ ...c, [k]: n + (k === "lista" ? 50 : LOTE) }))}>
        Ver {Math.min(total - n, k === "lista" ? 50 : LOTE)} más (quedan {total - n})
      </button>
    );
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Embudo de oportunidades</h1>
          <p className="sub">Arrastre una tarjeta a una etapa siguiente o cámbiela con el selector. El embudo solo avanza; Perdida se puede marcar en cualquier momento.</p>
        </div>
        <div className="actions">
          <div className="segmento" role="group" aria-label="Vista">
            <button type="button" className={vista === "tablero" ? "activo" : ""} aria-pressed={vista === "tablero"} onClick={() => setVista("tablero")}>
              Tablero
            </button>
            <button type="button" className={vista === "lista" ? "activo" : ""} aria-pressed={vista === "lista"} onClick={() => setVista("lista")}>
              Lista
            </button>
            <button type="button" className={vista === "grafico" ? "activo" : ""} aria-pressed={vista === "grafico"} onClick={() => setVista("grafico")}>
              Gráfico
            </button>
          </div>
          {puede("exportar") && <button type="button" onClick={exportar}>Exportar a Excel (CSV)</button>}
          <button type="button" className="primary" onClick={() => setNueva(true)}>Nueva oportunidad</button>
        </div>
      </div>
      <div className="toolbar">
        <label className="search grow">
          Buscar
          <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Entidad, ciudad u oportunidad" />
        </label>
        <label style={{ width: 190 }}>
          Responsable
          <select value={resp} onChange={(e) => setResp(e.target.value)}>
            <option value="">Todo el equipo</option>
            {perfiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre || p.correo}
              </option>
            ))}
          </select>
        </label>
        <label style={{ width: 180 }}>
          Departamento
          <select value={depto} onChange={(e) => setDepto(e.target.value)}>
            <option value="">Todos</option>
            {departamentos.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
            {depto && !departamentos.includes(depto) && <option value={depto}>{depto}</option>}
          </select>
        </label>
        <label style={{ width: 170 }}>
          Mes de cierre
          <select value={mes} onChange={(e) => setMes(e.target.value)}>
            <option value="">Todos</option>
            {meses.map((m) => (
              <option key={m} value={m}>
                {nombreMes(m)}
              </option>
            ))}
            {mes && mes !== "sin" && !meses.includes(mes) && <option value={mes}>{nombreMes(mes)}</option>}
            <option value="sin">Sin fecha de cierre</option>
          </select>
        </label>
        <label style={{ width: 190 }}>
          Tipo de venta
          <select value={tipoVenta} onChange={(e) => setTipoVenta(e.target.value as TipoVenta)}>
            <option value="">Todas</option>
            <option value="nueva">Ventas nuevas</option>
            <option value="base">Base instalada (renovación y ampliación)</option>
          </select>
        </label>
        <label style={{ width: 210 }} title="Fría: sin próximo paso o con el doble de los días de su etapa. Enfriándose: pasó los días de la etapa o tiene el próximo paso vencido.">
          Temperatura
          <select value={temp} onChange={(e) => setTemp(e.target.value as Temperatura)}>
            <option value="">Todas</option>
            {(Object.keys(TEMPERATURAS) as Exclude<Temperatura, "">[]).map((k) => (
              <option key={k} value={k}>
                {TEMPERATURAS[k]} ({k === "atencion" ? conteoTemp.fria + conteoTemp.enfriandose : conteoTemp[k]})
              </option>
            ))}
          </select>
        </label>
        <label style={{ width: 190 }}>
          Ordenar
          <select value={orden} onChange={(e) => setOrden(e.target.value as Orden)}>
            {(Object.keys(ORDENES) as Orden[]).map((k) => (
              <option key={k} value={k}>
                {ORDENES[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="toolbar embudo-opciones">
        {vista === "tablero" && (
          <label className="check">
            <input type="checkbox" checked={compactas} onChange={(e) => setCompactas(e.target.checked)} /> Tarjetas compactas
          </label>
        )}
        {vista !== "grafico" && <label className="check">
          <input type="checkbox" checked={cerradas} onChange={(e) => setCerradas(e.target.checked)} /> Mostrar ganadas y perdidas
        </label>}
        {vista === "tablero" && colapsadas.length > 0 && (
          <button type="button" className="link" onClick={() => setColapsadas([])}>
            Expandir todas las columnas
          </button>
        )}
        <span className="note grow" style={{ textAlign: "right" }}>
          {vista === "grafico" ? filtradas.length : filtradas.filter((o) => columnas.some((c) => c.id === o.etapa)).length} oportunidades
          {hayFiltros && (
            <>
              {" "}con filtros ·{" "}
              <button type="button" className="link" onClick={limpiar}>
                Quitar filtros
              </button>
            </>
          )}
        </span>
      </div>
      <ErrorBox error={q.error || error} reintentar={q.reload} />
      {q.loading && !q.data ? (
        <Cargando />
      ) : vista === "grafico" ? (
        <EmbudoGrafico ops={filtradas} calif={calif} califError={!!califQ.error} nombre={nombre} />
      ) : vista === "lista" ? (
        <ListaEmbudo
          filas={filtradas.filter((o) => columnas.some((c) => c.id === o.etapa))}
          limite={cuantas.lista ?? 50}
          verMas={verMas}
          semaforo={saludDB}
          nombre={nombre}
          salud={salud}
          proximos={proximos}
          diasTxt={diasTxt}
          selectorEtapa={selectorEtapa}
        />
      ) : (
        <div className="board">
          {columnas.map((col) => {
            const items = filtradas.filter((o) => o.etapa === col.id);
            const total = items.reduce((s, o) => s + Number(o.valor_mensual), 0);
            const pond = items.reduce((s, o) => s + (Number(o.valor_mensual) * o.probabilidad) / 100, 0);
            const frias = items.filter((o) => salud(o).salud === "fria").length;
            const tibias = items.filter((o) => salud(o).salud === "enfriandose").length;
            const colapsada = colapsadas.includes(col.id);
            const n = cuantas[col.id] ?? LOTE;
            const soltar = {
              onDragOver: (e: React.DragEvent) => {
                e.preventDefault();
                setSobre(col.id);
              },
              onDragLeave: () => setSobre(null),
              onDrop: (e: React.DragEvent) => {
                e.preventDefault();
                setSobre(null);
                const o = lista.find((x) => x.id === e.dataTransfer.getData("text/plain"));
                if (o) mover(o, col.id);
              },
            };
            if (colapsada)
              return (
                <section
                  key={col.id}
                  className={"col colapsada" + (sobre === col.id ? " over" : "")}
                  style={{ ["--c" as string]: col.color }}
                  {...soltar}
                  aria-label={col.nombre + " (colapsada)"}
                >
                  <button type="button" className="col-abrir" onClick={() => colapsar(col.id)} title={`Expandir ${col.nombre}`}>
                    <span className="chip">{items.length}</span>
                    <span className="vert">{col.nombre}</span>
                    <span className="vert money">{copCorto(total)}/mes</span>
                    {frias > 0 && <span className="punto fria" title={`${frias} frías`}>{frias}</span>}
                  </button>
                </section>
              );
            return (
              <section key={col.id} className={"col" + (sobre === col.id ? " over" : "")} style={{ ["--c" as string]: col.color }} {...soltar} aria-label={col.nombre}>
                <div className="col-head">
                  <b>
                    <span>
                      {col.nombre} <span className="chip">{items.length}</span>
                    </span>
                    <button type="button" className="col-cerrar" onClick={() => colapsar(col.id)} title={`Colapsar ${col.nombre}`} aria-label={`Colapsar ${col.nombre}`}>
                      «
                    </button>
                  </b>
                  <small className="money">
                    {copCorto(total)}/mes{col.id !== "ganada" && col.id !== "perdida" ? ` · pond. ${copCorto(pond)}` : ""}
                  </small>
                  {(frias > 0 || tibias > 0) && (
                    <small className="col-salud">
                      {frias > 0 && <span className="dias fria">{frias} {frias === 1 ? "fría" : "frías"}</span>}
                      {tibias > 0 && <span className="dias enfriandose">{tibias} enfriándose</span>}
                    </small>
                  )}
                </div>
                <div className="cards">
                  {items.slice(0, n).map(tarjeta)}
                  {verMas(col.id, items.length)}
                  {!items.length && <p className="note" style={{ textAlign: "center", padding: 8 }}>Sin oportunidades</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}
      <OportunidadForm
        abierto={nueva}
        onCerrar={() => setNueva(false)}
        onGuardado={(o) => {
          setNueva(false);
          nav(`/oportunidades/${o.id}`);
        }}
      />
      <Modal
        titulo="Marcar como perdida"
        abierto={!!perder}
        onCerrar={() => setPerder(null)}
        textoEnviar="Marcar perdida"
        error={perder?.error}
        onEnviar={() => {
          if (!perder) return;
          const r = columnasPerdida(perder.d);
          if ("error" in r) return setPerder({ ...perder, error: r.error });
          const p = perder;
          setPerder(null);
          mover(p.o, "perdida", r.cols);
        }}
      >
        <p style={{ margin: 0 }}>
          {perder?.o.entidades?.nombre} · {perder?.o.titulo}
        </p>
        {perder && <PerdidaCampos v={perder.d} onChange={(d) => setPerder({ ...perder, d, error: "" })} />}
      </Modal>
    </>
  );
}

/** Vista de lista: una fila por oportunidad, para revisar muchas de un vistazo. */
function ListaEmbudo({
  filas,
  limite,
  verMas,
  nombre,
  salud,
  proximos,
  diasTxt,
  selectorEtapa,
  semaforo,
}: {
  semaforo: Map<string, FilaSalud>;
  filas: Oportunidad[];
  limite: number;
  verMas: (k: "lista", total: number) => React.ReactNode;
  nombre: (id: string | null) => string;
  salud: (o: Oportunidad) => ReturnType<typeof saludDe>;
  proximos: Map<string, ProximoPaso>;
  diasTxt: (o: Oportunidad) => React.ReactNode;
  selectorEtapa: (o: Oportunidad) => React.ReactNode;
}) {
  if (!filas.length) return <p className="note" style={{ padding: 16, textAlign: "center" }}>No hay oportunidades con estos filtros.</p>;
  return (
    <>
      <div className="tablebox lista-embudo">
        <table>
          <thead>
            <tr>
              <th>Entidad</th>
              <th>Oportunidad</th>
              <th>Etapa</th>
              <th className="r">Valor/mes</th>
              <th>Días</th>
              <th title="Semáforo de salud: puntaje de 0 a 100. Pase el mouse para ver las razones.">Salud</th>
              <th>Próximo paso</th>
              <th>Responsable</th>
            </tr>
          </thead>
          <tbody>
            {filas.slice(0, limite).map((o) => {
              const sa = salud(o);
              const px = proximos.get(o.id);
              const et = etapaDe(o.etapa);
              return (
                <tr key={o.id} className={sa.salud}>
                  <td>
                    <b>{o.entidades?.nombre}</b>
                    <div className="note">{[o.entidades?.ciudad, o.entidades?.departamento].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td>
                    <Link to={`/oportunidades/${o.id}`}>{o.titulo}</Link>
                  </td>
                  <td style={{ ["--c" as string]: et.color }} className="etapa-celda">
                    {selectorEtapa(o)}
                  </td>
                  <td className="r money">{o.valor_mensual ? copCorto(o.valor_mensual) : "—"}</td>
                  <td className="card-dias">{diasTxt(o)}</td>
                  <td>{sa.salud === "cerrada" ? "" : <PuntoSalud s={semaforo.get(o.id)} />}</td>
                  <td className={"px" + (sa.salud === "cerrada" ? "" : !px ? " falta" : px.vence < hoy() ? " vencido" : "")}>
                    {sa.salud === "cerrada" ? "—" : px ? <>{px.titulo} · {px.vence === hoy() ? "hoy" : fecha(px.vence)}</> : "Sin próximo paso"}
                  </td>
                  <td>{nombre(o.responsable_id)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {verMas("lista", filas.length)}
    </>
  );
}
