import { useMemo, useState } from "react";
import { usePaginacion } from "../components/Paginacion";
import { Link } from "react-router-dom";
import { errorText, supabase } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { useSession } from "../lib/session";
import { cop, descargarCSV, fecha } from "../lib/format";
import { nombreMes } from "../lib/erp/facturacion";
import type { Tercero } from "../lib/erp/terceros";
import {
  CATEGORIAS,
  EDADES,
  TIPOS_CUENTA,
  conSigno,
  cuadreConciliacion,
  finMes,
  flujoCaja,
  hoyISO,
  inicioMesDe,
  nombreCategoria,
  sumarMeses,
  type Conciliacion as FilaConciliacion,
  type ContratoFlujo,
  type CuentaTesoreria,
  type Edad,
  type FacturaCartera,
  type Movimiento,
  type TipoCuenta,
  type TipoMovimiento,
} from "../lib/erp/tesoreria";
import { NumeroInput } from "../components/NumeroInput";
import { Ayuda } from "../components/Ayuda";
import { Cargando, ErrorBox, Modal, Panel, Pill } from "../components/ui";
import { useConfirmar } from "../components/Confirmar";

const derecha = { textAlign: "right" as const };
const useCuentas = (deps: unknown[] = []) =>
  useQuery(() => supabase.from("tesoreria_saldos").select("*").order("orden").order("nombre"), deps);

// ---------------------------------------------------------------------------
// Cartera
// ---------------------------------------------------------------------------
type FiltroCartera = "pendientes" | "vencidas" | "todas";

export function Cartera() {
  const { puede } = useSession();
  const q = useQuery(() => supabase.from("cartera_facturas").select("*").order("fecha_vencimiento"), []);
  const [filtro, setFiltro] = useState<FiltroCartera>("pendientes");
  const [pagando, setPagando] = useState<FacturaCartera | null>(null);
  const facturas = useMemo(() => (q.data as FacturaCartera[] | null) ?? [], [q.data]);
  const pendientes = facturas.filter((f) => f.saldo > 0);
  const filas = facturas.filter((f) => (filtro === "todas" ? true : filtro === "vencidas" ? f.saldo > 0 && f.dias_vencida > 0 : f.saldo > 0));
  const pagFa = usePaginacion(filas);
  const suma = (fs: FacturaCartera[]) => fs.reduce((s, f) => s + Number(f.saldo), 0);
  const mes = inicioMesDe(hoyISO());
  const recaudadoMes = facturas.filter((f) => f.ultimo_pago && f.ultimo_pago >= mes).length;
  const edades: Edad[] = ["al_dia", "1_30", "31_60", "61_90", "mas_90"];
  const porCliente = useMemo(() => {
    const m = new Map<string, { cliente: string; entidad_id: string | null; edades: Record<string, number>; total: number }>();
    for (const f of pendientes) {
      const r = m.get(f.tercero_id) ?? { cliente: f.cliente, entidad_id: f.entidad_id, edades: {}, total: 0 };
      r.edades[f.edad] = (r.edades[f.edad] ?? 0) + Number(f.saldo);
      r.total += Number(f.saldo);
      m.set(f.tercero_id, r);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  }, [pendientes]);
  const pagPc = usePaginacion(porCliente);

  const exportar = () =>
    descargarCSV("cartera", [
      ["Número", "Cliente", "Emitida", "Vence", "Total", "Pagado", "Retenido", "Saldo", "Días vencida", "Edad"],
      ...filas.map((f) => [f.numero_completo, f.cliente, f.fecha_emision, f.fecha_vencimiento, f.total, f.pagado, f.retenido, f.saldo, f.dias_vencida, EDADES[f.edad].titulo]),
    ]);

  return (
    <>
      <div className="seg-kpis" style={{ marginBottom: 16 }}>
        <div className="seg-kpi"><b>{cop(suma(pendientes))}</b><span>Por cobrar ({pendientes.length} documento(s))</span></div>
        <div className="seg-kpi" style={{ ["--c" as string]: "#c98a12" }}><b>{cop(suma(pendientes.filter((f) => f.dias_vencida > 0)))}</b><span>Vencido</span></div>
        <div className="seg-kpi" style={{ ["--c" as string]: "#b33a3a" }}><b>{cop(suma(pendientes.filter((f) => f.dias_vencida > 60)))}</b><span>Más de 60 días</span></div>
        <div className="seg-kpi" style={{ ["--c" as string]: "#2e8b57" }}><b>{recaudadoMes}</b><span>Facturas con pagos en {nombreMes(mes)}</span></div>
      </div>
      <Panel titulo="Cartera" color="fact" accion={<button type="button" className="small" onClick={exportar} disabled={!filas.length}>Exportar</button>}>
        <p className="note" style={{ marginTop: 0 }}>
          Lo que le deben las facturas emitidas. Cuando un cliente pague, use «Registrar pago»: queda el ingreso en la cuenta donde llegó la plata y la factura se abona.
        </p>
        <div className="row">
          <label style={{ width: 220 }}>
            Mostrar
            <select value={filtro} onChange={(e) => setFiltro(e.target.value as FiltroCartera)}>
              <option value="pendientes">Con saldo por cobrar</option>
              <option value="vencidas">Solo vencidas</option>
              <option value="todas">Todas (también pagadas)</option>
            </select>
          </label>
        </div>
        <ErrorBox error={q.error} reintentar={q.reload} />
        {q.loading && !q.data ? (
          <Cargando />
        ) : filas.length === 0 ? (
          <p className="empty">{filtro === "todas" ? "Aún no hay facturas emitidas." : "No hay facturas con saldo. ¡Todo al día!"}</p>
        ) : (
          <div className="tabla-scroll">
            <table className="tabla-pronostico">
              <thead>
                <tr>
                  <th>Número</th>
                  <th>Cliente</th>
                  <th>Vence</th>
                  <th style={derecha}>Total</th>
                  <th style={derecha}>Abonado</th>
                  <th style={derecha}>Saldo</th>
                  <th>Edad</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pagFa.filas.map((f) => (
                  <tr key={f.id}>
                    <td>{f.numero_completo}{f.tipo === "cuenta_cobro" && <span className="note"> cuenta de cobro</span>}</td>
                    <td>{f.entidad_id ? <Link to={`/entidades/${f.entidad_id}`}>{f.cliente}</Link> : f.cliente}</td>
                    <td>{fecha(f.fecha_vencimiento)}{f.dias_vencida > 0 && f.saldo > 0 && <div className="note">hace {f.dias_vencida} días</div>}</td>
                    <td style={derecha}>{cop(f.total)}</td>
                    <td style={derecha}>
                      {cop(Number(f.pagado) + Number(f.retenido))}
                      {Number(f.retenido) > 0 && <div className="note">retención {cop(f.retenido)}</div>}
                    </td>
                    <td style={derecha}><b>{cop(f.saldo)}</b></td>
                    <td><Pill estado={EDADES[f.edad].pill}>{EDADES[f.edad].titulo}</Pill></td>
                    <td>{f.saldo > 0 && puede("tesoreria") && <button type="button" className="small primary" onClick={() => setPagando(f)}>Registrar pago</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pagFa.control}
          </div>
        )}
      </Panel>
      {porCliente.length > 0 && (
        <Panel titulo="Edad de la cartera por cliente">
          <div className="tabla-scroll">
            <table className="tabla-pronostico">
              <thead>
                <tr>
                  <th>Cliente</th>
                  {edades.map((e) => <th key={e} style={derecha}>{EDADES[e].titulo}</th>)}
                  <th style={derecha}>Total</th>
                </tr>
              </thead>
              <tbody>
                {pagPc.filas.map((c) => (
                  <tr key={c.cliente}>
                    <td>{c.cliente}</td>
                    {edades.map((e) => <td key={e} style={derecha}>{c.edades[e] ? cop(c.edades[e]) : "—"}</td>)}
                    <td style={derecha}><b>{cop(c.total)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pagPc.control}
          </div>
        </Panel>
      )}
      <PagoFactura factura={pagando} onCerrar={() => setPagando(null)} onGuardado={() => { setPagando(null); q.reload(); }} />
    </>
  );
}

function PagoFactura({ factura, onCerrar, onGuardado }: { factura: FacturaCartera | null; onCerrar: () => void; onGuardado: () => void }) {
  const abierto = !!factura;
  const cuentas = useCuentas([abierto]);
  const activas = ((cuentas.data as CuentaTesoreria[] | null) ?? []).filter((c) => c.activa);
  const [cuenta, setCuenta] = useState("");
  const [dia, setDia] = useState(hoyISO());
  const [valor, setValor] = useState(0);
  const [retencion, setRetencion] = useState(0);
  const [referencia, setReferencia] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [para, setPara] = useState<string | null>(null);
  if (factura && para !== factura.id) {
    setPara(factura.id);
    setValor(Number(factura.saldo));
    setRetencion(0);
    setReferencia("");
    setDia(hoyISO());
    setError("");
  }
  const cuentaElegida = cuenta || activas[0]?.id || "";
  const queda = factura ? Number(factura.saldo) - valor - retencion : 0;

  const guardar = async () => {
    if (!factura) return;
    if (!cuentaElegida) return setError("Elija la cuenta donde llegó la plata.");
    if (valor <= 0) return setError("Escriba el valor recibido.");
    if (queda < 0) return setError(`El pago supera el saldo (${cop(factura.saldo)}).`);
    setOcupado(true);
    const { error: e } = await supabase.from("tesoreria_movimientos").insert({
      cuenta_id: cuentaElegida, fecha: dia, tipo: "ingreso", categoria: "recaudo", valor, retencion,
      factura_id: factura.id, referencia: referencia.trim(), descripcion: `Pago ${factura.numero_completo}`,
    });
    setOcupado(false);
    if (e) return setError(errorText(e));
    onGuardado();
  };

  return (
    <Modal titulo={`Registrar pago de ${factura?.numero_completo ?? ""}`} abierto={abierto} onCerrar={onCerrar} onEnviar={guardar} ocupado={ocupado} error={error || cuentas.error} textoEnviar="Registrar pago">
      {factura && (
        <p className="note" style={{ marginTop: 0 }}>
          {factura.cliente} · total {cop(factura.total)} · saldo <b>{cop(factura.saldo)}</b>
        </p>
      )}
      <div className="row">
        <label className="grow">
          Llegó a la cuenta
          <select value={cuentaElegida} onChange={(e) => setCuenta(e.target.value)}>
            {activas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </label>
        <label style={{ width: 170 }}>
          Fecha
          <input type="date" value={dia} max={hoyISO()} onChange={(e) => setDia(e.target.value)} />
        </label>
      </div>
      <div className="row">
        <label className="grow">
          Valor recibido
          <NumeroInput tipo="pesos" value={valor} onChange={(n) => setValor(n ?? 0)} />
        </label>
        <label className="grow">
          <span>Retención descontada <Ayuda id="tesoreria.retencion" /></span>
          <NumeroInput tipo="pesos" value={retencion} onChange={(n) => setRetencion(n ?? 0)} />
        </label>
      </div>
      <label>
        Referencia (número de la transferencia, opcional)
        <input value={referencia} maxLength={80} onChange={(e) => setReferencia(e.target.value)} />
      </label>
      <p className="note">
        {queda > 0 ? <>Queda un saldo de <b>{cop(queda)}</b> por cobrar.</> : queda === 0 ? <>La factura queda <b>pagada</b>.</> : <>El pago supera el saldo.</>}
      </p>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Tesorería: cuentas y movimientos
// ---------------------------------------------------------------------------
export function Tesoreria() {
  const { puede } = useSession();
  const { confirmar } = useConfirmar();
  const [version, setVersion] = useState(0);
  const cuentas = useCuentas([version]);
  const [cuentaFiltro, setCuentaFiltro] = useState("");
  const [mes, setMes] = useState(hoyISO().slice(0, 7));
  const [tipoFiltro, setTipoFiltro] = useState<"" | TipoMovimiento>("");
  const movs = useQuery(
    () =>
      supabase
        .from("tesoreria_movimientos_lista")
        .select("*")
        .gte("fecha", `${mes}-01`)
        .lte("fecha", finMes(`${mes}-01`))
        .order("fecha", { ascending: false })
        .order("creado_en", { ascending: false }),
    [mes, version],
  );
  const [nuevo, setNuevo] = useState<TipoMovimiento | null>(null);
  const [editando, setEditando] = useState<Movimiento | null>(null);
  const [traslado, setTraslado] = useState(false);
  const [cuentaForm, setCuentaForm] = useState<CuentaTesoreria | "nueva" | null>(null);
  const [error, setError] = useState("");
  const editable = puede("tesoreria");
  const lista = (cuentas.data as CuentaTesoreria[] | null) ?? [];
  const filas = ((movs.data as Movimiento[] | null) ?? []).filter((m) => (!cuentaFiltro || m.cuenta_id === cuentaFiltro) && (!tipoFiltro || m.tipo === tipoFiltro));
  const pagM = usePaginacion(filas);
  const recargar = () => setVersion((v) => v + 1);
  const total = lista.filter((c) => c.activa).reduce((s, c) => s + Number(c.saldo ?? 0), 0);
  const ingresos = filas.filter((m) => m.tipo === "ingreso" && m.categoria !== "traslado").reduce((s, m) => s + Number(m.valor), 0);
  const egresos = filas.filter((m) => m.tipo === "egreso" && m.categoria !== "traslado").reduce((s, m) => s + Number(m.valor), 0);

  const eliminar = async (m: Movimiento) => {
    const ok = await confirmar({
      titulo: "Eliminar movimiento",
      mensaje: m.traslado_id
        ? "Es un traslado: se eliminan los dos movimientos (salida y entrada)."
        : m.factura_id
          ? `Es un pago de la factura ${m.factura_numero}: la factura vuelve a quedar con ese saldo por cobrar.`
          : `¿Eliminar ${m.tipo === "ingreso" ? "el ingreso" : "el egreso"} de ${cop(m.valor)} del ${fecha(m.fecha)}?`,
      peligro: true,
      textoAceptar: "Eliminar",
    });
    if (!ok) return;
    const { error: e } = await supabase.from("tesoreria_movimientos").delete().eq("id", m.id);
    if (e) return setError(errorText(e));
    recargar();
  };

  const exportar = () =>
    descargarCSV(`movimientos-${mes}`, [
      ["Fecha", "Cuenta", "Tipo", "Categoría", "Tercero", "Descripción", "Referencia", "Factura", "Valor", "Retención", "Conciliado"],
      ...filas.map((m) => [m.fecha, m.cuenta, m.tipo, nombreCategoria(m.tipo, m.categoria), m.tercero ?? "", m.descripcion, m.referencia, m.factura_numero ?? "", conSigno(m), m.retencion, m.conciliado ? "sí" : "no"]),
    ]);

  return (
    <>
      <div className="seg-kpis" style={{ marginBottom: 16 }}>
        <button type="button" className="seg-kpi" aria-pressed={!cuentaFiltro} onClick={() => setCuentaFiltro("")}>
          <b>{cop(total)}</b><span>Total en cuentas activas</span>
        </button>
        {lista.filter((c) => c.activa).map((c) => (
          <button key={c.id} type="button" className="seg-kpi" aria-pressed={cuentaFiltro === c.id} style={{ ["--c" as string]: c.tipo === "caja" ? "#7a5c2e" : c.tipo === "billetera" ? "#7b3fa0" : "#1b5f8a" }}
            onClick={() => setCuentaFiltro(cuentaFiltro === c.id ? "" : c.id)}>
            <b>{cop(c.saldo)}</b>
            <span>{c.nombre}{c.sin_conciliar ? ` · ${c.sin_conciliar} sin conciliar` : ""}</span>
          </button>
        ))}
      </div>
      <Panel
        titulo="Ingresos y egresos"
        color="teal"
        accion={
          editable && (
            <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button type="button" className="small" onClick={() => setNuevo("ingreso")}>+ Ingreso</button>
              <button type="button" className="small" onClick={() => setNuevo("egreso")}>− Egreso</button>
              <button type="button" className="small" onClick={() => setTraslado(true)}>Traslado</button>
            </span>
          )
        }
      >
        <p className="note" style={{ marginTop: 0 }}>
          Registre aquí cada movimiento de plata. Los pagos de las facturas se registran desde Cartera. El sistema solo anota: nunca mueve dinero.
        </p>
        <div className="row">
          <label style={{ width: 180 }}>
            Mes
            <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} />
          </label>
          <label style={{ width: 200 }}>
            Cuenta
            <select value={cuentaFiltro} onChange={(e) => setCuentaFiltro(e.target.value)}>
              <option value="">Todas</option>
              {lista.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
          </label>
          <label style={{ width: 160 }}>
            Tipo
            <select value={tipoFiltro} onChange={(e) => setTipoFiltro(e.target.value as typeof tipoFiltro)}>
              <option value="">Todos</option>
              <option value="ingreso">Ingresos</option>
              <option value="egreso">Egresos</option>
            </select>
          </label>
          <span className="note" style={{ alignSelf: "end" }}>
            {nombreMes(`${mes}-01`)}: ingresos <b>{cop(ingresos)}</b> · egresos <b>{cop(egresos)}</b> · neto <b>{cop(ingresos - egresos)}</b>
          </span>
          <button type="button" className="small" style={{ alignSelf: "end", marginLeft: "auto" }} onClick={exportar} disabled={!filas.length}>Exportar</button>
        </div>
        <ErrorBox error={movs.error || cuentas.error || error} reintentar={movs.reload} />
        {movs.loading && !movs.data ? (
          <Cargando />
        ) : filas.length === 0 ? (
          <p className="empty">No hay movimientos en {nombreMes(`${mes}-01`)}.</p>
        ) : (
          <div className="tabla-scroll">
            <table className="tabla-pronostico">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Cuenta</th>
                  <th>Concepto</th>
                  <th>Detalle</th>
                  <th style={derecha}>Valor</th>
                  <th>Extracto</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pagM.filas.map((m) => (
                  <tr key={m.id}>
                    <td>{fecha(m.fecha)}</td>
                    <td>{m.cuenta}</td>
                    <td>{nombreCategoria(m.tipo, m.categoria)}</td>
                    <td>
                      {m.tercero && <b>{m.tercero}</b>} {m.descripcion}
                      {m.factura_numero && <div className="note">Factura {m.factura_numero}{Number(m.retencion) > 0 && ` · retención ${cop(m.retencion)}`}</div>}
                      {m.referencia && <div className="note">Ref. {m.referencia}</div>}
                    </td>
                    <td style={{ ...derecha, whiteSpace: "nowrap", color: m.tipo === "ingreso" ? "#1e6b33" : "#9b2c2c", fontVariantNumeric: "tabular-nums" }}>
                      {m.tipo === "ingreso" ? "+" : "−"} {cop(m.valor)}
                    </td>
                    <td>{m.conciliado ? <Pill estado="ok">Conciliado</Pill> : <span className="note">Pendiente</span>}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {m.cerrado ? (
                        <span className="note">Mes cerrado</span>
                      ) : (
                        editable && (
                          <>
                            {!m.traslado_id && !m.factura_id && <button type="button" className="small" onClick={() => setEditando(m)}>Editar</button>}{" "}
                            {puede("eliminar") && <button type="button" className="small danger" onClick={() => eliminar(m)}>Eliminar</button>}
                          </>
                        )
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pagM.control}
          </div>
        )}
      </Panel>
      <Panel titulo="Cuentas" color="adm" accion={editable && <button type="button" className="small" onClick={() => setCuentaForm("nueva")}>Nueva cuenta</button>}>
        <div className="tabla-scroll">
          <table className="tabla-pronostico">
            <thead>
              <tr>
                <th>Cuenta</th>
                <th>Tipo</th>
                <th>Cuenta contable</th>
                <th style={derecha}>Saldo inicial</th>
                <th style={derecha}>Saldo hoy</th>
                <th>Conciliada hasta</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lista.map((c) => (
                <tr key={c.id} style={c.activa ? undefined : { opacity: 0.55 }}>
                  <td>{c.nombre}{c.numero && <span className="note"> ···{c.numero}</span>}{!c.activa && <span className="note"> (inactiva)</span>}</td>
                  <td>{TIPOS_CUENTA[c.tipo]}</td>
                  <td>{c.cuenta_contable ? `${c.cuenta_contable} ${c.cuenta_contable_nombre ?? ""}` : "—"}</td>
                  <td style={derecha}>{cop(c.saldo_inicial)}<div className="note">al {fecha(c.fecha_saldo_inicial)}</div></td>
                  <td style={derecha}><b>{cop(c.saldo)}</b></td>
                  <td>{c.ultimo_mes_conciliado ? nombreMes(c.ultimo_mes_conciliado) : "—"}</td>
                  <td>{editable && <button type="button" className="small" onClick={() => setCuentaForm(c)}>Editar</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <MovimientoForm
        tipo={editando?.tipo ?? nuevo}
        movimiento={editando}
        cuentas={lista.filter((c) => c.activa || c.id === editando?.cuenta_id)}
        cuentaInicial={cuentaFiltro}
        onCerrar={() => { setNuevo(null); setEditando(null); }}
        onGuardado={() => { setNuevo(null); setEditando(null); recargar(); }}
      />
      <TrasladoForm abierto={traslado} cuentas={lista.filter((c) => c.activa)} onCerrar={() => setTraslado(false)} onGuardado={() => { setTraslado(false); recargar(); }} />
      <CuentaForm cuenta={cuentaForm} onCerrar={() => setCuentaForm(null)} onGuardado={() => { setCuentaForm(null); recargar(); }} />
    </>
  );
}

function MovimientoForm({ tipo, movimiento, cuentas, cuentaInicial, onCerrar, onGuardado }: {
  tipo: TipoMovimiento | null;
  movimiento: Movimiento | null;
  cuentas: CuentaTesoreria[];
  cuentaInicial: string;
  onCerrar: () => void;
  onGuardado: () => void;
}) {
  const abierto = !!tipo;
  const terceros = useQuery(() => supabase.from("terceros_lista").select("id,nombre,es_cliente,es_proveedor,es_empleado").eq("activo", true).order("nombre"), [abierto]);
  const [clave, setClave] = useState<string | null>(null);
  const [v, setV] = useState({ cuenta_id: "", fecha: hoyISO(), categoria: "", valor: 0, tercero_id: "", descripcion: "", referencia: "" });
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const k = tipo ? `${tipo}-${movimiento?.id ?? "nuevo"}` : null;
  if (k !== clave) {
    setClave(k);
    setError("");
    setV(movimiento
      ? { cuenta_id: movimiento.cuenta_id, fecha: movimiento.fecha, categoria: movimiento.categoria, valor: Number(movimiento.valor), tercero_id: movimiento.tercero_id ?? "", descripcion: movimiento.descripcion, referencia: movimiento.referencia }
      : { cuenta_id: cuentaInicial || cuentas[0]?.id || "", fecha: hoyISO(), categoria: "", valor: 0, tercero_id: "", descripcion: "", referencia: "" });
  }
  const categorias = tipo ? Object.entries(CATEGORIAS[tipo]).filter(([c]) => c !== "recaudo" && c !== "traslado") : [];
  const lista = (terceros.data as Pick<Tercero, "id" | "nombre" | "es_cliente" | "es_proveedor" | "es_empleado">[] | null) ?? [];

  const guardar = async () => {
    if (!tipo) return;
    const cuenta = v.cuenta_id || cuentas[0]?.id;
    if (!cuenta) return setError("Elija la cuenta.");
    if (!v.categoria) return setError("Elija el concepto.");
    if (v.valor <= 0) return setError("Escriba el valor.");
    setOcupado(true);
    const fila = { cuenta_id: cuenta, fecha: v.fecha, tipo, categoria: v.categoria, valor: v.valor, tercero_id: v.tercero_id || null, descripcion: v.descripcion.trim(), referencia: v.referencia.trim() };
    const r = movimiento
      ? await supabase.from("tesoreria_movimientos").update(fila).eq("id", movimiento.id)
      : await supabase.from("tesoreria_movimientos").insert(fila);
    setOcupado(false);
    if (r.error) return setError(errorText(r.error));
    onGuardado();
  };

  return (
    <Modal titulo={`${movimiento ? "Editar" : "Nuevo"} ${tipo === "ingreso" ? "ingreso" : "egreso"}`} abierto={abierto} onCerrar={onCerrar} onEnviar={guardar} ocupado={ocupado} error={error || terceros.error}>
      <div className="row">
        <label className="grow">
          Cuenta
          <select value={v.cuenta_id} onChange={(e) => setV({ ...v, cuenta_id: e.target.value })}>
            {cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </label>
        <label style={{ width: 170 }}>
          Fecha
          <input type="date" value={v.fecha} onChange={(e) => setV({ ...v, fecha: e.target.value })} />
        </label>
      </div>
      <div className="row">
        <label className="grow">
          Concepto
          <select value={v.categoria} onChange={(e) => setV({ ...v, categoria: e.target.value })}>
            <option value="">Seleccione…</option>
            {categorias.map(([c, t]) => <option key={c} value={c}>{t}</option>)}
          </select>
        </label>
        <label className="grow">
          Valor
          <NumeroInput tipo="pesos" value={v.valor} onChange={(n) => setV({ ...v, valor: n ?? 0 })} />
        </label>
      </div>
      <label>
        {tipo === "egreso" ? "Pagado a (opcional)" : "Recibido de (opcional)"}
        <select value={v.tercero_id} onChange={(e) => setV({ ...v, tercero_id: e.target.value })}>
          <option value="">—</option>
          {lista.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
        </select>
      </label>
      <label>
        Descripción
        <input value={v.descripcion} maxLength={300} onChange={(e) => setV({ ...v, descripcion: e.target.value })} placeholder={tipo === "egreso" ? "Ej.: licencias Power BI de diciembre" : ""} />
      </label>
      <label>
        Referencia (opcional)
        <input value={v.referencia} maxLength={80} onChange={(e) => setV({ ...v, referencia: e.target.value })} />
      </label>
      {tipo === "ingreso" && <p className="note">¿Es el pago de una factura? Regístrelo desde ERP › Cartera para que la factura quede abonada.</p>}
    </Modal>
  );
}

function TrasladoForm({ abierto, cuentas, onCerrar, onGuardado }: { abierto: boolean; cuentas: CuentaTesoreria[]; onCerrar: () => void; onGuardado: () => void }) {
  const [origen, setOrigen] = useState("");
  const [destino, setDestino] = useState("");
  const [dia, setDia] = useState(hoyISO());
  const [valor, setValor] = useState(0);
  const [descripcion, setDescripcion] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const guardar = async () => {
    if (!origen || !destino) return setError("Elija de qué cuenta sale y a cuál llega.");
    if (origen === destino) return setError("Las cuentas deben ser distintas.");
    if (valor <= 0) return setError("Escriba el valor.");
    setOcupado(true);
    const { error: e } = await supabase.rpc("registrar_traslado", { p_origen: origen, p_destino: destino, p_fecha: dia, p_valor: valor, p_descripcion: descripcion.trim(), p_referencia: "" });
    setOcupado(false);
    if (e) return setError(errorText(e));
    setValor(0);
    setDescripcion("");
    onGuardado();
  };
  return (
    <Modal titulo="Traslado entre cuentas" abierto={abierto} onCerrar={onCerrar} onEnviar={guardar} ocupado={ocupado} error={error} textoEnviar="Registrar traslado">
      <p className="note" style={{ marginTop: 0 }}>Por ejemplo, pasar plata de Nequi al Banco de Bogotá o consignar el efectivo de la caja. No es ingreso ni gasto.</p>
      <div className="row">
        <label className="grow">
          Sale de
          <select value={origen} onChange={(e) => setOrigen(e.target.value)}>
            <option value="">Seleccione…</option>
            {cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre} ({cop(c.saldo)})</option>)}
          </select>
        </label>
        <label className="grow">
          Llega a
          <select value={destino} onChange={(e) => setDestino(e.target.value)}>
            <option value="">Seleccione…</option>
            {cuentas.filter((c) => c.id !== origen).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </label>
      </div>
      <div className="row">
        <label className="grow">
          Valor
          <NumeroInput tipo="pesos" value={valor} onChange={(n) => setValor(n ?? 0)} />
        </label>
        <label style={{ width: 170 }}>
          Fecha
          <input type="date" value={dia} onChange={(e) => setDia(e.target.value)} />
        </label>
      </div>
      <label>
        Descripción (opcional)
        <input value={descripcion} maxLength={300} onChange={(e) => setDescripcion(e.target.value)} />
      </label>
    </Modal>
  );
}

function CuentaForm({ cuenta, onCerrar, onGuardado }: { cuenta: CuentaTesoreria | "nueva" | null; onCerrar: () => void; onGuardado: () => void }) {
  const abierto = !!cuenta;
  const c = cuenta === "nueva" ? null : cuenta;
  const contables = useQuery(() => supabase.from("cuentas_lista").select("codigo,nombre,recibe_movimientos").like("codigo", "11%").eq("activa", true).order("codigo"), [abierto]);
  const vacia = { nombre: "", tipo: "banco" as TipoCuenta, entidad_financiera: "", numero: "", cuenta_contable: "", saldo_inicial: 0, fecha_saldo_inicial: inicioMesDe(hoyISO()), activa: true, notas: "" };
  const [clave, setClave] = useState<string | null>(null);
  const [v, setV] = useState(vacia);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const k = cuenta ? (c?.id ?? "nueva") : null;
  if (k !== clave) {
    setClave(k);
    setError("");
    setV(c ? { nombre: c.nombre, tipo: c.tipo, entidad_financiera: c.entidad_financiera, numero: c.numero, cuenta_contable: c.cuenta_contable ?? "", saldo_inicial: Number(c.saldo_inicial), fecha_saldo_inicial: c.fecha_saldo_inicial, activa: c.activa, notas: c.notas } : vacia);
  }
  const opciones = ((contables.data as { codigo: string; nombre: string; recibe_movimientos: boolean }[] | null) ?? []).filter((x) => x.recibe_movimientos);
  const guardar = async () => {
    if (v.nombre.trim().length < 2) return setError("Escriba el nombre de la cuenta.");
    if (!/^\d{0,6}$/.test(v.numero)) return setError("Del número de cuenta escriba solo los últimos dígitos (hasta 6).");
    setOcupado(true);
    const fila = { ...v, nombre: v.nombre.trim(), cuenta_contable: v.cuenta_contable || null };
    const r = c ? await supabase.from("tesoreria_cuentas").update(fila).eq("id", c.id) : await supabase.from("tesoreria_cuentas").insert(fila);
    setOcupado(false);
    if (r.error) return setError(errorText(r.error));
    onGuardado();
  };
  return (
    <Modal titulo={c ? `Cuenta: ${c.nombre}` : "Nueva cuenta"} abierto={abierto} onCerrar={onCerrar} onEnviar={guardar} ocupado={ocupado} error={error || contables.error}>
      <div className="row">
        <label className="grow">
          Nombre
          <input value={v.nombre} maxLength={80} onChange={(e) => setV({ ...v, nombre: e.target.value })} placeholder="Ej.: Banco de Bogotá ahorros" />
        </label>
        <label style={{ width: 190 }}>
          Tipo
          <select value={v.tipo} onChange={(e) => setV({ ...v, tipo: e.target.value as TipoCuenta })}>
            {Object.entries(TIPOS_CUENTA).map(([id, t]) => <option key={id} value={id}>{t}</option>)}
          </select>
        </label>
      </div>
      <div className="row">
        <label className="grow">
          Entidad
          <input value={v.entidad_financiera} maxLength={80} onChange={(e) => setV({ ...v, entidad_financiera: e.target.value })} />
        </label>
        <label style={{ width: 190 }}>
          Últimos dígitos
          <input value={v.numero} maxLength={6} inputMode="numeric" onChange={(e) => setV({ ...v, numero: e.target.value.replace(/\D/g, "") })} />
        </label>
      </div>
      <label>
        Cuenta del plan de cuentas
        <select value={v.cuenta_contable} onChange={(e) => setV({ ...v, cuenta_contable: e.target.value })}>
          <option value="">—</option>
          {opciones.map((o) => <option key={o.codigo} value={o.codigo}>{o.codigo} {o.nombre}</option>)}
        </select>
      </label>
      <div className="row">
        <label className="grow">
          <span>Saldo inicial <Ayuda id="tesoreria.saldo_inicial" /></span>
          <NumeroInput tipo="pesos" value={v.saldo_inicial} onChange={(n) => setV({ ...v, saldo_inicial: n ?? 0 })} />
        </label>
        <label style={{ width: 190 }}>
          Desde el día
          <input type="date" value={v.fecha_saldo_inicial} onChange={(e) => setV({ ...v, fecha_saldo_inicial: e.target.value })} />
        </label>
      </div>
      {c && (
        <label className="check">
          <input type="checkbox" checked={v.activa} onChange={(e) => setV({ ...v, activa: e.target.checked })} /> Activa (si la desactiva, ya no recibe movimientos nuevos)
        </label>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Conciliación
// ---------------------------------------------------------------------------
export function Conciliacion() {
  const { puede } = useSession();
  const { confirmar } = useConfirmar();
  const cuentas = useCuentas();
  const lista = ((cuentas.data as CuentaTesoreria[] | null) ?? []).filter((c) => c.tipo !== "caja" || c.activa);
  const [cuentaId, setCuentaId] = useState("");
  const cuenta = lista.find((c) => c.id === cuentaId) ?? lista[0];
  const [mes, setMes] = useState(sumarMeses(inicioMesDe(hoyISO()), -1).slice(0, 7));
  const periodo = `${mes}-01`;
  const fin = finMes(periodo);
  const [version, setVersion] = useState(0);
  const datos = useQuery(async () => {
    if (!cuenta) return { data: null, error: null };
    const [movs, libros, hist] = await Promise.all([
      supabase.from("tesoreria_movimientos_lista").select("*").eq("cuenta_id", cuenta.id).lte("fecha", fin).gte("fecha", cuenta.fecha_saldo_inicial)
        .or(`conciliado.eq.false,conciliado_en.eq.${periodo}`).order("fecha"),
      supabase.rpc("saldo_cuenta", { p_cuenta: cuenta.id, p_hasta: fin }),
      supabase.from("tesoreria_conciliaciones").select("*").eq("cuenta_id", cuenta.id).order("periodo", { ascending: false }),
    ]);
    const error = movs.error || libros.error || hist.error;
    return { data: error ? null : { movs: movs.data as Movimiento[], libros: Number(libros.data ?? 0), hist: hist.data as FilaConciliacion[] }, error };
  }, [cuenta?.id, periodo, version]);
  const [extracto, setExtracto] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const editable = puede("tesoreria");
  const d = datos.data;
  const cerrada = d?.hist.find((h) => h.periodo === periodo && h.cerrada);
  const movs = d?.movs ?? [];
  const pagCo = usePaginacion(movs);
  const sinMarcar = movs.filter((m) => !m.conciliado);
  const cuadre = cuadreConciliacion(d?.libros ?? 0, sinMarcar, extracto);
  const terminado = fin < hoyISO();

  const marcar = async (m: Movimiento, si: boolean) => {
    setError("");
    const { error: e } = await supabase.from("tesoreria_movimientos").update({ conciliado: si, conciliado_en: si ? periodo : null }).eq("id", m.id);
    if (e) return setError(errorText(e));
    setVersion((x) => x + 1);
  };
  const marcarTodos = async () => {
    setError("");
    const ids = sinMarcar.filter((m) => m.fecha >= periodo).map((m) => m.id);
    if (!ids.length) return;
    const { error: e } = await supabase.from("tesoreria_movimientos").update({ conciliado: true, conciliado_en: periodo }).in("id", ids);
    if (e) return setError(errorText(e));
    setVersion((x) => x + 1);
  };
  const cerrar = async () => {
    if (!cuenta) return;
    const ok = await confirmar({ titulo: "Cerrar el mes", mensaje: `¿Cerrar ${nombreMes(periodo)} de ${cuenta.nombre}? Sus movimientos ya no se podrán cambiar.`, textoAceptar: "Cerrar mes" });
    if (!ok) return;
    setOcupado(true);
    const { error: e } = await supabase.rpc("cerrar_conciliacion", { p_cuenta: cuenta.id, p_periodo: periodo, p_saldo_extracto: extracto });
    setOcupado(false);
    if (e) return setError(errorText(e));
    setVersion((x) => x + 1);
  };
  const reabrir = async (h: FilaConciliacion) => {
    if (!cuenta) return;
    const ok = await confirmar({ titulo: "Reabrir el mes", mensaje: `¿Reabrir ${nombreMes(h.periodo)} de ${cuenta.nombre}? Sus movimientos se podrán cambiar de nuevo.`, peligro: true, textoAceptar: "Reabrir" });
    if (!ok) return;
    const { error: e } = await supabase.rpc("reabrir_conciliacion", { p_cuenta: cuenta.id, p_periodo: h.periodo });
    if (e) return setError(errorText(e));
    setVersion((x) => x + 1);
  };

  return (
    <>
      <Panel titulo={<>Conciliación <Ayuda id="tesoreria.conciliar" /></>} color="adm">
        <p className="note" style={{ marginTop: 0 }}>
          Con el extracto del mes a la mano: marque los movimientos que aparecen en él y escriba el saldo final del extracto. Cuando la diferencia sea cero, cierre el mes.
        </p>
        <div className="row">
          <label style={{ width: 220 }}>
            Cuenta
            <select value={cuenta?.id ?? ""} onChange={(e) => { setCuentaId(e.target.value); setExtracto(null); }}>
              {lista.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
          </label>
          <label style={{ width: 180 }}>
            Mes del extracto
            <input type="month" value={mes} max={hoyISO().slice(0, 7)} onChange={(e) => { setMes(e.target.value); setExtracto(null); }} />
          </label>
          {!cerrada && (
            <label style={{ width: 220 }}>
              Saldo final del extracto
              <NumeroInput tipo="pesos" value={extracto ?? 0} onChange={(n) => setExtracto(n ?? 0)} />
            </label>
          )}
        </div>
        <ErrorBox error={datos.error || cuentas.error || error} reintentar={datos.reload} />
        {!d ? (
          <Cargando />
        ) : cerrada ? (
          <p className="note">
            <Pill estado="ok">Cerrado</Pill> {nombreMes(periodo)} quedó conciliado el {fecha(cerrada.cerrada_en)}: extracto {cop(cerrada.saldo_extracto)}, libros {cop(cerrada.saldo_libros)},
            pendientes {cop(cerrada.pendientes)}.
          </p>
        ) : (
          <>
            <div className="kpis" style={{ margin: "12px 0" }}>
              <div className="kpi"><span>Saldo en libros al {fecha(fin)}</span><b>{cop(d.libros)}</b></div>
              <div className="kpi"><span>Sin marcar (aún no en el extracto)</span><b>{cop(cuadre.pendientes)}</b><small>{sinMarcar.length} movimiento(s)</small></div>
              <div className="kpi"><span>El extracto debería decir</span><b>{cop(cuadre.esperado)}</b></div>
              <div className="kpi" style={{ borderTopColor: cuadre.diferencia === 0 ? "#2e8b57" : "#c98a12" }}>
                <span>Diferencia</span><b>{cuadre.diferencia == null ? "—" : cop(cuadre.diferencia)}</b>
                <small>{cuadre.diferencia === 0 ? "Cuadra" : cuadre.diferencia == null ? "Escriba el saldo del extracto" : "Revise lo que falta"}</small>
              </div>
            </div>
            {movs.length === 0 ? (
              <p className="empty">No hay movimientos por conciliar hasta {nombreMes(periodo)}.</p>
            ) : (
              <div className="tabla-scroll">
                <table className="tabla-pronostico">
                  <thead>
                    <tr>
                      <th style={{ width: 90 }}>En extracto</th>
                      <th>Fecha</th>
                      <th>Concepto</th>
                      <th>Detalle</th>
                      <th style={derecha}>Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagCo.filas.map((m) => (
                      <tr key={m.id}>
                        <td><input type="checkbox" aria-label="Aparece en el extracto" checked={m.conciliado} disabled={!editable} onChange={(e) => marcar(m, e.target.checked)} /></td>
                        <td>{fecha(m.fecha)}{m.fecha < periodo && <div className="note">de un mes anterior</div>}</td>
                        <td>{nombreCategoria(m.tipo, m.categoria)}</td>
                        <td>{m.tercero && <b>{m.tercero}</b>} {m.descripcion}{m.referencia && <span className="note"> · Ref. {m.referencia}</span>}</td>
                        <td style={{ ...derecha, whiteSpace: "nowrap", color: m.tipo === "ingreso" ? "#1e6b33" : "#9b2c2c" }}>{m.tipo === "ingreso" ? "+" : "−"} {cop(m.valor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {pagCo.control}
              </div>
            )}
            {editable && (
              <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}>
                <button type="button" className="small" onClick={marcarTodos} disabled={!sinMarcar.some((m) => m.fecha >= periodo)}>Marcar todos los del mes</button>
                <button type="button" className="primary" disabled={ocupado || cuadre.diferencia !== 0 || !terminado} onClick={cerrar}
                  title={!terminado ? "Solo se cierran meses terminados" : undefined}>
                  {ocupado ? "Cerrando…" : `Cerrar ${nombreMes(periodo)}`}
                </button>
              </div>
            )}
          </>
        )}
      </Panel>
      {d && d.hist.length > 0 && (
        <Panel titulo={`Meses conciliados de ${cuenta?.nombre ?? ""}`}>
          <table className="tabla-pronostico">
            <thead>
              <tr><th>Mes</th><th style={derecha}>Extracto</th><th style={derecha}>Libros</th><th style={derecha}>Pendientes</th><th>Estado</th><th /></tr>
            </thead>
            <tbody>
              {d.hist.map((h, i) => (
                <tr key={h.id}>
                  <td>{nombreMes(h.periodo)}</td>
                  <td style={derecha}>{cop(h.saldo_extracto)}</td>
                  <td style={derecha}>{cop(h.saldo_libros)}</td>
                  <td style={derecha}>{cop(h.pendientes)}</td>
                  <td>{h.cerrada ? <Pill estado="ok">Cerrado</Pill> : <Pill estado="pendiente">Reabierto</Pill>}</td>
                  <td>{h.cerrada && i === d.hist.findIndex((x) => x.cerrada) && editable && puede("eliminar") && <button type="button" className="small" onClick={() => reabrir(h)}>Reabrir</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Flujo de caja
// ---------------------------------------------------------------------------
export function FlujoCaja() {
  const hoy = hoyISO();
  const desde = sumarMeses(inicioMesDe(hoy), -6);
  const q = useQuery(async () => {
    const [cuentas, movs, cartera, contratos] = await Promise.all([
      supabase.from("tesoreria_saldos").select("saldo,activa"),
      supabase.from("tesoreria_movimientos").select("fecha,tipo,valor,categoria").gte("fecha", desde),
      supabase.from("cartera_facturas").select("saldo"),
      supabase.from("contratos_lista").select("valor_mensual,iva_porcentaje,fecha_inicio,fecha_fin,estado").eq("estado", "activo"),
    ]);
    const error = cuentas.error || movs.error || cartera.error || contratos.error;
    if (error) return { data: null, error };
    return {
      data: flujoCaja({
        movimientos: movs.data as Movimiento[],
        saldoHoy: (cuentas.data as { saldo: number; activa: boolean }[]).filter((c) => c.activa).reduce((s, c) => s + Number(c.saldo), 0),
        carteraPendiente: (cartera.data as { saldo: number }[]).reduce((s, f) => s + Math.max(Number(f.saldo), 0), 0),
        contratos: contratos.data as ContratoFlujo[],
        hoy,
      }),
      error: null,
    };
  }, []);
  const meses = q.data ?? [];
  const max = Math.max(1, ...meses.map((m) => Math.max(m.ingresos, m.egresos)));
  const mesActual = inicioMesDe(hoy);
  const primerNegativo = meses.find((m) => !m.real && m.saldoFinal < 0);

  return (
    <Panel titulo={<>Flujo de caja <Ayuda id="tesoreria.flujo" /></>} color="teal">
      <p className="note" style={{ marginTop: 0 }}>
        Los últimos seis meses con lo que pasó de verdad y los próximos tres estimados. Los traslados entre sus cuentas no cuentan como ingreso ni gasto.
      </p>
      <ErrorBox error={q.error} reintentar={q.reload} />
      {primerNegativo && (
        <div className="error" role="alert">Con este ritmo, el saldo quedaría negativo en {nombreMes(primerNegativo.mes)}. Revise cobros pendientes y gastos.</div>
      )}
      {q.loading && !q.data ? (
        <Cargando />
      ) : (
        <div className="tabla-scroll">
          <table className="tabla-pronostico">
            <thead>
              <tr>
                <th>Mes</th>
                <th style={derecha}>Ingresos</th>
                <th style={derecha}>Egresos</th>
                <th style={derecha}>Neto</th>
                <th style={derecha}>Saldo al final</th>
                <th style={{ width: "30%" }} aria-label="Gráfico" />
              </tr>
            </thead>
            <tbody>
              {meses.map((m) => (
                <tr key={`${m.mes}-${m.real}`} style={m.real ? undefined : { background: "var(--surface-2, #f5f8fc)" }}>
                  <td>
                    {nombreMes(m.mes)}{" "}
                    {!m.real ? <span className="note">{m.mes === mesActual ? "lo que falta (estimado)" : "estimado"}</span> : m.mes === mesActual ? <span className="note">hasta hoy</span> : null}
                  </td>
                  <td style={derecha}>{cop(m.ingresos)}</td>
                  <td style={derecha}>{cop(m.egresos)}</td>
                  <td style={{ ...derecha, color: m.neto < 0 ? "#9b2c2c" : "#1e6b33" }}>{cop(m.neto)}</td>
                  <td style={{ ...derecha, fontWeight: 600, color: m.saldoFinal < 0 ? "#9b2c2c" : undefined }}>{cop(m.saldoFinal)}</td>
                  <td>
                    <div style={{ display: "grid", gap: 2 }} aria-hidden="true">
                      <div style={{ height: 8, borderRadius: 4, width: `${(m.ingresos / max) * 100}%`, background: "#2e8b57", opacity: m.real ? 1 : 0.45 }} />
                      <div style={{ height: 8, borderRadius: 4, width: `${(m.egresos / max) * 100}%`, background: "#c0504d", opacity: m.real ? 1 : 0.45 }} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note">Barra verde: ingresos · barra roja: egresos · más clara: estimado.</p>
        </div>
      )}
    </Panel>
  );
}
