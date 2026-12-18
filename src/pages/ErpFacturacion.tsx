import { useEffect, useMemo, useState, type ReactNode } from "react";
import { usePaginacion } from "../components/Paginacion";
import { Link } from "react-router-dom";
import { errorText, supabase } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { useSession } from "../lib/session";
import { cop, fecha } from "../lib/format";
import { DEPARTAMENTOS, municipioPorCodigo, municipiosDe } from "../lib/divipola";
import { correoValido } from "../lib/validar";
import { RESPONSABILIDADES, documentoLegible, type Tercero } from "../lib/erp/terceros";
import {
  ESTADOS_CONTRATO,
  ESTADOS_FACTURA,
  MODOS_EMISION,
  cufeValido,
  cuotasImplementacion,
  inicioMes,
  mesActual,
  nombreMes,
  totalesFactura,
  type Contrato,
  type Emisor,
  type EstadoContrato,
  type Factura,
  type ItemFactura,
  type ModoEmision,
} from "../lib/erp/facturacion";
import { NumeroInput } from "../components/NumeroInput";
import { Cargando, ErrorBox, Modal, Panel, Pill } from "../components/ui";
import { useConfirmar } from "../components/Confirmar";
import { useNombreEmpresa } from "../lib/nombreSistema";

const GUIA_DIAN = "https://micrositios.dian.gov.co/sistema-de-facturacion-electronica/facturacion-gratuita-dian/";
const PILL_CONTRATO: Record<EstadoContrato, string> = { borrador: "pendiente", activo: "aprobada", suspendido: "rechazada", terminado: "perdido" };
const PILL_FACTURA = { borrador: "pendiente", emitida: "aprobada", anulada: "rechazada" } as const;

function useEmisor() {
  const q = useQuery(() => supabase.from("erp_emisor").select("*").eq("id", 1).single(), []);
  return { emisor: q.data as Emisor | null, ...q };
}

// ---------------------------------------------------------------------------
// Contratos
// ---------------------------------------------------------------------------
export function Contratos() {
  const { puede } = useSession();
  const { confirmar } = useConfirmar();
  const q = useQuery(() => supabase.from("contratos_lista").select("*").order("creado_en", { ascending: false }), []);
  const { emisor } = useEmisor();
  const [editando, setEditando] = useState<Contrato | "nuevo" | null>(null);
  const [error, setError] = useState("");
  const contratos = (q.data as Contrato[] | null) ?? [];
  const pagK = usePaginacion(contratos);
  const porRevisar = contratos.filter((c) => c.estado === "borrador").length;
  const mensual = contratos.filter((c) => c.estado === "activo").reduce((s, c) => s + Number(c.valor_mensual), 0);

  const eliminar = async (c: Contrato) => {
    if (!(await confirmar({ titulo: "Eliminar contrato", mensaje: `¿Eliminar el contrato en borrador de «${c.cliente}»?`, peligro: true, textoAceptar: "Eliminar" }))) return;
    const { error: e } = await supabase.from("contratos").delete().eq("id", c.id);
    if (e) setError(errorText(e));
    else q.reload();
  };

  return (
    <Panel
      titulo={`Contratos (${contratos.length})`}
      color="teal"
      accion={puede("facturacion") && <button type="button" className="small primary" onClick={() => setEditando("nuevo")}>Nuevo contrato</button>}
    >
      <p className="note" style={{ marginTop: 0 }}>
        Cuando una oportunidad pasa a «Ganada», su contrato aparece aquí «Por revisar» con los valores de la propuesta aceptada. Revise la fecha de
        inicio y la duración del acompañamiento y actívelo: desde ese mes el ERP prepara la factura mensual anticipada y las cuotas de implementación.
      </p>
      <div className="kpis" style={{ display: "flex", gap: 24, marginBottom: 12 }}>
        <span><b>{porRevisar}</b> por revisar</span>
        <span><b>{cop(mensual)}</b> facturación mensual activa (sin IVA)</span>
      </div>
      <ErrorBox error={q.error || error} reintentar={q.reload} />
      {q.loading && !q.data ? (
        <Cargando />
      ) : contratos.length === 0 ? (
        <p className="empty">Todavía no hay contratos. Se crean solos al ganar una oportunidad, o con «Nuevo contrato».</p>
      ) : (
        <div className="tabla-scroll">
          <table className="tabla-pronostico">
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Concepto</th>
                <th style={{ textAlign: "right" }}>Mensual</th>
                <th style={{ textAlign: "right" }}>Implementación</th>
                <th>Vigencia</th>
                <th>Estado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pagK.filas.map((c) => (
                <tr key={c.id}>
                  <td>{c.entidad_id ? <Link to={`/entidades/${c.entidad_id}`}>{c.cliente}</Link> : c.cliente}</td>
                  <td>{c.concepto}</td>
                  <td style={{ textAlign: "right" }}>{cop(c.valor_mensual)}{Number(c.iva_porcentaje) > 0 && <span className="note"> + IVA</span>}</td>
                  <td style={{ textAlign: "right" }}>{Number(c.valor_implementacion) > 0 ? `${cop(c.valor_implementacion)}${c.cuotas_implementacion > 1 ? ` en ${c.cuotas_implementacion} cuotas` : ""}` : "—"}</td>
                  <td>{c.fecha_inicio ? `${nombreMes(c.fecha_inicio)} · ${c.meses} meses` : <span className="note">Sin fecha</span>}</td>
                  <td><Pill estado={PILL_CONTRATO[c.estado]}>{ESTADOS_CONTRATO[c.estado]}</Pill></td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {puede("facturacion") && <button type="button" className="small" onClick={() => setEditando(c)}>{c.estado === "borrador" ? "Revisar" : "Editar"}</button>}{" "}
                    {puede("facturacion") && puede("eliminar") && c.estado === "borrador" && <button type="button" className="small danger" onClick={() => eliminar(c)}>Eliminar</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pagK.control}
        </div>
      )}
      <ContratoForm contrato={editando} ivaEmisor={emisor?.iva_porcentaje ?? 19} onCerrar={() => setEditando(null)} onGuardado={() => { setEditando(null); q.reload(); }} />
    </Panel>
  );
}

function ContratoForm({ contrato, ivaEmisor, onCerrar, onGuardado }: { contrato: Contrato | "nuevo" | null; ivaEmisor: number; onCerrar: () => void; onGuardado: () => void }) {
  const empresa = useNombreEmpresa();
  const abierto = contrato !== null;
  const c = contrato === "nuevo" ? null : contrato;
  const clientes = useQuery(() => supabase.from("terceros_lista").select("id,nombre").eq("es_cliente", true).eq("activo", true).order("nombre"), [abierto]);
  const vacio = { tercero_id: "", concepto: `Suscripción tableros ${empresa}`, valor_mensual: 0, valor_implementacion: 0, cuotas_implementacion: 1, con_iva: false, mes_inicio: mesActual().slice(0, 7), meses: 12, estado: "borrador" as EstadoContrato, notas: "" };
  const [v, setV] = useState(vacio);
  const [abiertoAntes, setAbiertoAntes] = useState(false);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  if (abierto !== abiertoAntes) {
    setAbiertoAntes(abierto);
    if (abierto) {
      setV(c ? {
        tercero_id: c.tercero_id, concepto: c.concepto, valor_mensual: Number(c.valor_mensual), valor_implementacion: Number(c.valor_implementacion),
        cuotas_implementacion: c.cuotas_implementacion, con_iva: Number(c.iva_porcentaje) > 0, mes_inicio: (c.fecha_inicio ?? mesActual()).slice(0, 7),
        meses: c.meses, estado: c.estado, notas: c.notas,
      } : vacio);
      setError("");
      setOcupado(false);
    }
  }
  const set = <K extends keyof typeof vacio>(k: K, val: (typeof vacio)[K]) => setV((p) => ({ ...p, [k]: val }));
  const cuotas = v.valor_implementacion > 0 ? cuotasImplementacion(v.valor_implementacion, v.cuotas_implementacion) : [];

  const guardar = async (estado = v.estado) => {
    if (!v.tercero_id) return setError("Elija el cliente.");
    if (v.concepto.trim().length < 3) return setError("Escriba el concepto que verá el cliente en la factura.");
    if (estado !== "borrador" && v.valor_mensual <= 0 && v.valor_implementacion <= 0) return setError("Escriba la mensualidad o la implementación.");
    const fila = {
      tercero_id: v.tercero_id, concepto: v.concepto.trim(), valor_mensual: v.valor_mensual, valor_implementacion: v.valor_implementacion,
      cuotas_implementacion: v.cuotas_implementacion, iva_porcentaje: v.con_iva ? ivaEmisor : 0, fecha_inicio: v.mes_inicio ? `${v.mes_inicio}-01` : null,
      meses: v.meses, estado, notas: v.notas,
    };
    setOcupado(true);
    const r = c ? await supabase.from("contratos").update(fila).eq("id", c.id) : await supabase.from("contratos").insert(fila);
    setOcupado(false);
    if (r.error) return setError(errorText(r.error));
    onGuardado();
  };

  return (
    <Modal
      titulo={c ? `Contrato: ${c.cliente}` : "Nuevo contrato"}
      abierto={abierto}
      onCerrar={onCerrar}
      onEnviar={() => guardar()}
      ocupado={ocupado}
      error={error || clientes.error}
      extra={c?.estado === "borrador" && <button type="button" className="primary" disabled={ocupado} onClick={() => guardar("activo")}>Activar contrato</button>}
    >
      <label>
        Cliente
        <select value={v.tercero_id} disabled={!!c} onChange={(e) => set("tercero_id", e.target.value)}>
          <option value="">Seleccione…</option>
          {((clientes.data as Pick<Tercero, "id" | "nombre">[] | null) ?? []).map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
        </select>
      </label>
      <label>
        Concepto (así aparece en la factura)
        <input value={v.concepto} maxLength={200} onChange={(e) => set("concepto", e.target.value)} />
      </label>
      <div className="row">
        <label className="grow">
          Mensualidad (sin IVA)
          <NumeroInput tipo="pesos" value={v.valor_mensual} onChange={(n) => set("valor_mensual", n ?? 0)} />
        </label>
        <label className="grow">
          Implementación (sin IVA)
          <NumeroInput tipo="pesos" value={v.valor_implementacion} onChange={(n) => set("valor_implementacion", n ?? 0)} />
        </label>
        <label style={{ width: 120 }}>
          Cuotas
          <select value={v.cuotas_implementacion} onChange={(e) => set("cuotas_implementacion", Number(e.target.value))}>
            {[1, 2, 3, 4, 6, 12].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
      {cuotas.length > 1 && <p className="note">Cuotas de implementación: {cuotas.map(cop).join(" · ")}</p>}
      <div className="row">
        <label style={{ width: 170 }}>
          Mes de inicio
          <input type="month" value={v.mes_inicio} onChange={(e) => set("mes_inicio", e.target.value)} />
        </label>
        <label style={{ width: 200 }}>
          Acompañamiento (meses)
          <NumeroInput tipo="entero" value={v.meses} onChange={(n) => set("meses", Math.min(120, Math.max(1, n ?? 12)))} />
        </label>
        <label className="check" style={{ alignSelf: "end" }}>
          <input type="checkbox" checked={v.con_iva} onChange={(e) => set("con_iva", e.target.checked)} /> Cobra IVA ({ivaEmisor} %)
        </label>
      </div>
      {c && c.estado !== "borrador" && (
        <label>
          Estado
          <select value={v.estado} onChange={(e) => set("estado", e.target.value as EstadoContrato)}>
            {(["activo", "suspendido", "terminado"] as EstadoContrato[]).map((s) => <option key={s} value={s}>{ESTADOS_CONTRATO[s]}</option>)}
          </select>
        </label>
      )}
      <label>
        Notas
        <textarea value={v.notas} maxLength={2000} rows={2} onChange={(e) => set("notas", e.target.value)} />
      </label>
      <p className="note" style={{ marginBottom: 0 }}>
        La mensualidad se factura por mes anticipado, cada mes desde el inicio hasta completar el acompañamiento. Suspendido o terminado, deja de facturarse.
      </p>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Facturas
// ---------------------------------------------------------------------------
export function Facturas({ onPendientes }: { onPendientes?: (n: number) => void }) {
  const { puede } = useSession();
  const { confirmar, avisar } = useConfirmar();
  const [mes, setMes] = useState(mesActual().slice(0, 7));
  const [estado, setEstado] = useState<"" | Factura["estado"]>("");
  const q = useQuery(() => supabase.from("facturas_lista").select("*").order("fecha_emision", { ascending: false }).order("creado_en", { ascending: false }), []);
  const { emisor } = useEmisor();
  const [emitiendo, setEmitiendo] = useState<Factura | null>(null);
  const [anulando, setAnulando] = useState<Factura | null>(null);
  const [nueva, setNueva] = useState(false);
  const [error, setError] = useState("");
  const [generando, setGenerando] = useState(false);
  const facturas = useMemo(() => (q.data as Factura[] | null) ?? [], [q.data]);
  const pendientes = facturas.filter((f) => f.estado === "borrador").length;
  useEffect(() => onPendientes?.(pendientes), [pendientes, onPendientes]);
  const filas = facturas.filter((f) => (estado ? f.estado === estado : true) && (estado === "borrador" || !mes || f.fecha_emision.startsWith(mes)));
  const pagF = usePaginacion(filas);
  const emitidasMes = facturas.filter((f) => f.estado === "emitida" && f.fecha_emision.startsWith(mes));

  const generar = async () => {
    setGenerando(true);
    const { data, error: e } = await supabase.rpc("generar_facturas", { p_periodo: `${mes}-01` });
    setGenerando(false);
    if (e) return setError(errorText(e));
    await avisar(data ? `Se prepararon ${data} factura(s) de ${nombreMes(`${mes}-01`)}.` : `No había nada nuevo para ${nombreMes(`${mes}-01`)}: los contratos activos ya tienen su factura.`, "Facturas del mes");
    q.reload();
  };

  const eliminar = async (f: Factura) => {
    if (!(await confirmar({ titulo: "Eliminar borrador", mensaje: `¿Eliminar el borrador de «${f.cliente}» por ${cop(f.total)}? Si es del contrato, se vuelve a crear al generar el mes.`, peligro: true, textoAceptar: "Eliminar" }))) return;
    const { error: e } = await supabase.from("facturas").delete().eq("id", f.id);
    if (e) setError(errorText(e));
    else q.reload();
  };

  const verPdf = async (f: Factura) => {
    const { data, error: e } = await supabase.storage.from("facturas").createSignedUrl(f.pdf_ruta, 300);
    if (e || !data) return setError(errorText(e) || "No se pudo abrir el PDF.");
    const a = document.createElement("a");
    a.href = data.signedUrl;
    a.target = "_blank";
    a.rel = "noopener";
    a.click();
  };

  return (
    <Panel
      titulo={`Facturas${pendientes ? ` · ${pendientes} por emitir` : ""}`}
      color="fact"
      accion={
        puede("facturacion") && (
          <span style={{ display: "flex", gap: 8 }}>
            <button type="button" className="small" onClick={() => setNueva(true)}>Factura suelta</button>
            <button type="button" className="small primary" disabled={generando} onClick={generar}>
              {generando ? "Preparando…" : `Preparar facturas de ${nombreMes(`${mes}-01`)}`}
            </button>
          </span>
        )
      }
    >
      {emisor && emisor.modo_emision !== "cuenta_cobro" && (
        <p className="note" style={{ marginTop: 0 }}>
          Cada mes, desde el día {emisor.dia_facturacion}, el ERP prepara las facturas de los contratos activos. Para cada una: «Emitir» le muestra los
          datos listos para copiar en el <a href={GUIA_DIAN} target="_blank" rel="noopener noreferrer">portal gratuito de la DIAN</a>; después escriba aquí el
          número, el CUFE y suba el PDF.
        </p>
      )}
      {emisor && !emisor.nombre && (
        <div className="error" role="alert">Falta completar los datos del emisor (pestaña Emisor) antes de emitir.</div>
      )}
      <div className="row">
        <label style={{ width: 180 }}>
          Mes
          <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} />
        </label>
        <label style={{ width: 200 }}>
          Estado
          <select value={estado} onChange={(e) => setEstado(e.target.value as typeof estado)}>
            <option value="">Todas</option>
            <option value="borrador">Por emitir (todos los meses)</option>
            <option value="emitida">Emitidas</option>
            <option value="anulada">Anuladas</option>
          </select>
        </label>
        <span className="note" style={{ alignSelf: "end" }}>
          Emitido en {nombreMes(`${mes}-01`)}: <b>{cop(emitidasMes.reduce((s, f) => s + Number(f.total), 0))}</b> en {emitidasMes.length} documento(s)
        </span>
      </div>
      <ErrorBox error={q.error || error} reintentar={q.reload} />
      {q.loading && !q.data ? (
        <Cargando />
      ) : filas.length === 0 ? (
        <p className="empty">No hay facturas con ese filtro.</p>
      ) : (
        <div className="tabla-scroll">
          <table className="tabla-pronostico">
            <thead>
              <tr>
                <th>Número</th>
                <th>Cliente</th>
                <th>Detalle</th>
                <th>Fecha</th>
                <th>Vence</th>
                <th style={{ textAlign: "right" }}>Total</th>
                <th>Estado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pagF.filas.map((f) => (
                <tr key={f.id}>
                  <td>{f.numero_completo || "—"}{f.tipo === "cuenta_cobro" && <span className="note"> cuenta de cobro</span>}</td>
                  <td>{f.cliente}</td>
                  <td>{f.concepto === "mensualidad" ? `Mensualidad ${nombreMes(f.periodo)}` : f.concepto === "implementacion" ? `Implementación${f.cuota ? ` cuota ${f.cuota}` : ""}` : "Otro"}</td>
                  <td>{fecha(f.fecha_emision)}</td>
                  <td>{fecha(f.fecha_vencimiento)}</td>
                  <td style={{ textAlign: "right" }}>{cop(f.total)}</td>
                  <td><Pill estado={PILL_FACTURA[f.estado]}>{ESTADOS_FACTURA[f.estado]}</Pill></td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {f.estado === "borrador" && puede("facturacion") && <button type="button" className="small primary" onClick={() => setEmitiendo(f)}>Emitir</button>}{" "}
                    {f.estado === "borrador" && puede("facturacion") && <button type="button" className="small danger" onClick={() => eliminar(f)}>Eliminar</button>}
                    {f.estado === "emitida" && (f.pdf_ruta ? <button type="button" className="small" onClick={() => verPdf(f)}>PDF</button> : puede("facturacion") && <button type="button" className="small" onClick={() => setEmitiendo(f)}>Subir PDF</button>)}{" "}
                    {f.estado === "emitida" && puede("facturacion") && <button type="button" className="small danger" onClick={() => setAnulando(f)}>Anular</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pagF.control}
        </div>
      )}
      <EmitirFactura factura={emitiendo} emisor={emisor} onCerrar={() => setEmitiendo(null)} onGuardado={() => { setEmitiendo(null); q.reload(); }} />
      <AnularFactura factura={anulando} onCerrar={() => setAnulando(null)} onGuardado={() => { setAnulando(null); q.reload(); }} />
      <FacturaSuelta abierto={nueva} emisor={emisor} onCerrar={() => setNueva(false)} onGuardado={() => { setNueva(false); q.reload(); }} />
    </Panel>
  );
}

/** Un dato con su botón «Copiar», para pegarlo en el portal de la DIAN. */
function Copiable({ etiqueta, valor }: { etiqueta: string; valor: ReactNode; texto?: string }) {
  const [copiado, setCopiado] = useState(false);
  const texto = typeof valor === "string" || typeof valor === "number" ? String(valor) : "";
  return (
    <tr>
      <th style={{ textAlign: "left", fontWeight: 500, paddingRight: 12, whiteSpace: "nowrap" }}>{etiqueta}</th>
      <td style={{ width: "100%" }}>{valor || <span className="note">—</span>}</td>
      <td>
        {texto && (
          <button
            type="button"
            className="small"
            onClick={() => navigator.clipboard?.writeText(texto).then(() => { setCopiado(true); setTimeout(() => setCopiado(false), 1500); })}
          >
            {copiado ? "Copiado" : "Copiar"}
          </button>
        )}
      </td>
    </tr>
  );
}

function EmitirFactura({ factura, emisor, onCerrar, onGuardado }: { factura: Factura | null; emisor: Emisor | null; onCerrar: () => void; onGuardado: () => void }) {
  const abierto = factura !== null;
  const f = factura;
  const items = useQuery(() => supabase.from("factura_items").select("*").eq("factura_id", f?.id ?? "00000000-0000-0000-0000-000000000000").order("orden"), [f?.id]);
  const [numero, setNumero] = useState("");
  const [cufe, setCufe] = useState("");
  const [pdf, setPdf] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [abiertoAntes, setAbiertoAntes] = useState(false);
  if (abierto !== abiertoAntes) {
    setAbiertoAntes(abierto);
    setNumero("");
    setCufe("");
    setPdf(null);
    setError("");
    setOcupado(false);
  }
  const yaEmitida = f?.estado === "emitida";
  const cuentaCobro = f?.tipo === "cuenta_cobro";
  const lineas = (items.data as ItemFactura[] | null) ?? [];

  const guardar = async () => {
    if (!f) return;
    if (!yaEmitida && !cuentaCobro) {
      if (!/^\d{1,10}$/.test(numero.trim())) return setError("Escriba el número de la factura sin el prefijo (solo dígitos).");
      if (!cufeValido(cufe)) return setError("El CUFE debe tener 96 caracteres (letras a-f y números). Cópielo completo del portal de la DIAN.");
    }
    if (pdf && (pdf.type !== "application/pdf" || pdf.size > 5 * 1024 * 1024)) return setError("Suba el PDF de la factura (máximo 5 MB).");
    if (yaEmitida && !pdf) return setError("Elija el PDF.");
    setOcupado(true);
    let ruta = f.pdf_ruta;
    if (pdf) {
      const nombre = `${(f.prefijo || "") + (numero.trim() || f.numero || "factura")}`.replace(/[^A-Za-z0-9._-]/g, "") || "factura";
      ruta = `${f.id}/${nombre}.pdf`;
      const up = await supabase.storage.from("facturas").upload(ruta, pdf, { contentType: "application/pdf", upsert: true });
      if (up.error) {
        setOcupado(false);
        return setError(errorText(up.error));
      }
    }
    const cambios = yaEmitida ? { pdf_ruta: ruta } : { estado: "emitida", numero: cuentaCobro ? "" : numero.trim(), cufe: cuentaCobro ? "" : cufe.trim(), pdf_ruta: ruta };
    const { error: e } = await supabase.from("facturas").update(cambios).eq("id", f.id);
    setOcupado(false);
    if (e) {
      const m = errorText(e);
      return setError(/facturas_numero_idx|duplicate/i.test(m) ? "Ese número ya está registrado en otra factura." : m);
    }
    onGuardado();
  };

  return (
    <Modal
      titulo={yaEmitida ? `Subir PDF de ${f?.numero_completo}` : cuentaCobro ? "Emitir cuenta de cobro" : "Emitir en el portal de la DIAN"}
      abierto={abierto}
      onCerrar={onCerrar}
      onEnviar={guardar}
      ocupado={ocupado}
      error={error || items.error}
      textoEnviar={yaEmitida ? "Guardar PDF" : "Registrar emisión"}
    >
      {f && !yaEmitida && (
        <>
          {!cuentaCobro && (
            <p className="note" style={{ marginTop: 0 }}>
              1. Abra el <a href={GUIA_DIAN} target="_blank" rel="noopener noreferrer">portal gratuito de la DIAN</a> y cree la factura con estos datos.
              2. Al emitirla, la DIAN le da el número y el CUFE: escríbalos abajo y suba el PDF.
            </p>
          )}
          <fieldset className="grupo">
            <legend>Cliente</legend>
            <table style={{ width: "100%" }}>
              <tbody>
                <Copiable etiqueta="Nombre" valor={f.cliente} />
                <Copiable etiqueta={f.tipo_documento === "nit" ? "NIT" : "Documento"} valor={f.numero_documento} />
                {f.tipo_documento === "nit" && <Copiable etiqueta="DV" valor={f.dv === null ? "" : String(f.dv)} />}
                <Copiable etiqueta="Correo de facturación" valor={f.correo_facturacion} />
                <Copiable etiqueta="Dirección" valor={f.direccion} />
                <Copiable etiqueta="Ciudad" valor={[f.ciudad, f.departamento].filter(Boolean).join(", ")} />
              </tbody>
            </table>
            {!f.correo_facturacion && <p className="note" style={{ marginBottom: 0 }}>Falta el correo de facturación del cliente: complételo en ERP › Terceros.</p>}
          </fieldset>
          <fieldset className="grupo">
            <legend>Detalle</legend>
            <table style={{ width: "100%" }}>
              <tbody>
                {lineas.map((it) => (
                  <Copiable key={it.id ?? it.orden} etiqueta={`Línea ${it.orden}`} valor={it.descripcion} />
                ))}
                {lineas.map((it) => (
                  <Copiable key={"v" + (it.id ?? it.orden)} etiqueta={`Valor línea ${it.orden}`} valor={String(Math.round(it.valor_unitario))} />
                ))}
                <Copiable etiqueta="Subtotal" valor={cop(f.subtotal)} />
                <Copiable etiqueta="IVA" valor={Number(f.iva) > 0 ? `${cop(f.iva)} (${lineas[0]?.iva_porcentaje ?? 0} %)` : "Sin IVA"} />
                <Copiable etiqueta="Total" valor={cop(f.total)} />
                <Copiable etiqueta="Vence" valor={fecha(f.fecha_vencimiento)} />
              </tbody>
            </table>
          </fieldset>
          {!cuentaCobro && (
            <div className="row">
              <label style={{ width: 160 }}>
                Número {emisor?.prefijo && <span className="note">(sin «{emisor.prefijo}»)</span>}
                <input value={numero} inputMode="numeric" maxLength={10} onChange={(e) => setNumero(e.target.value.replace(/\D/g, ""))} />
              </label>
              <label className="grow">
                CUFE
                <input value={cufe} maxLength={120} onChange={(e) => setCufe(e.target.value.trim())} placeholder="96 caracteres" />
              </label>
            </div>
          )}
          {cuentaCobro && <p className="note">El ERP le asigna el siguiente número de cuenta de cobro al registrarla.</p>}
        </>
      )}
      <label>
        PDF {yaEmitida ? "" : "(puede subirlo después)"}
        <input type="file" accept="application/pdf" onChange={(e) => setPdf(e.target.files?.[0] ?? null)} />
      </label>
    </Modal>
  );
}

function AnularFactura({ factura, onCerrar, onGuardado }: { factura: Factura | null; onCerrar: () => void; onGuardado: () => void }) {
  const abierto = factura !== null;
  const [motivo, setMotivo] = useState("");
  const [nota, setNota] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [abiertoAntes, setAbiertoAntes] = useState(false);
  if (abierto !== abiertoAntes) {
    setAbiertoAntes(abierto);
    setMotivo("");
    setNota("");
    setError("");
  }
  const guardar = async () => {
    if (!factura) return;
    if (motivo.trim().length < 3) return setError("Escriba el motivo.");
    if (factura.tipo === "factura" && !nota.trim()) return setError("Escriba el número de la nota crédito que emitió en la DIAN.");
    setOcupado(true);
    const { error: e } = await supabase.from("facturas").update({ estado: "anulada", anulada_motivo: motivo.trim(), nota_credito: nota.trim() }).eq("id", factura.id);
    setOcupado(false);
    if (e) return setError(errorText(e));
    onGuardado();
  };
  return (
    <Modal titulo={`Anular ${factura?.numero_completo ?? ""}`} abierto={abierto} onCerrar={onCerrar} onEnviar={guardar} ocupado={ocupado} error={error} textoEnviar="Anular">
      <p className="note" style={{ marginTop: 0 }}>
        Una factura electrónica no se borra: primero emita la nota crédito en el portal de la DIAN y luego registre aquí su número. Si era de un
        contrato, al preparar el mes se crea un borrador nuevo.
      </p>
      <label>
        Motivo
        <input value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} />
      </label>
      {factura?.tipo === "factura" && (
        <label>
          Número de la nota crédito
          <input value={nota} maxLength={30} onChange={(e) => setNota(e.target.value)} />
        </label>
      )}
    </Modal>
  );
}

function FacturaSuelta({ abierto, emisor, onCerrar, onGuardado }: { abierto: boolean; emisor: Emisor | null; onCerrar: () => void; onGuardado: () => void }) {
  const clientes = useQuery(() => supabase.from("terceros_lista").select("id,nombre").eq("es_cliente", true).eq("activo", true).order("nombre"), [abierto]);
  const [tercero, setTercero] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [valor, setValor] = useState(0);
  const [conIva, setConIva] = useState(false);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const iva = emisor?.iva_porcentaje ?? 19;
  const t = totalesFactura([{ cantidad: 1, valor_unitario: valor, iva_porcentaje: conIva ? iva : 0 }]);
  const guardar = async () => {
    if (!tercero) return setError("Elija el cliente.");
    if (descripcion.trim().length < 2) return setError("Escriba la descripción.");
    if (valor <= 0) return setError("Escriba el valor.");
    setOcupado(true);
    const hoy = new Date().toISOString().slice(0, 10);
    const venc = new Date(Date.now() + (emisor?.dias_vencimiento ?? 10) * 86400000).toISOString().slice(0, 10);
    const ins = await supabase.from("facturas").insert({
      tipo: emisor?.modo_emision === "cuenta_cobro" ? "cuenta_cobro" : "factura", tercero_id: tercero, concepto: "otro",
      fecha_emision: hoy, fecha_vencimiento: venc,
    }).select("id").single();
    if (ins.error) {
      setOcupado(false);
      return setError(errorText(ins.error));
    }
    const it = await supabase.from("factura_items").insert({ factura_id: (ins.data as { id: string }).id, orden: 1, descripcion: descripcion.trim(), cantidad: 1, valor_unitario: valor, iva_porcentaje: conIva ? iva : 0 });
    setOcupado(false);
    if (it.error) return setError(errorText(it.error));
    setTercero("");
    setDescripcion("");
    setValor(0);
    onGuardado();
  };
  return (
    <Modal titulo="Factura suelta" abierto={abierto} onCerrar={onCerrar} onEnviar={guardar} ocupado={ocupado} error={error || clientes.error} textoEnviar="Crear borrador">
      <p className="note" style={{ marginTop: 0 }}>Para cobros que no salen de un contrato (ajustes, horas adicionales). Queda «Por emitir».</p>
      <label>
        Cliente
        <select value={tercero} onChange={(e) => setTercero(e.target.value)}>
          <option value="">Seleccione…</option>
          {((clientes.data as Pick<Tercero, "id" | "nombre">[] | null) ?? []).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
      </label>
      <label>
        Descripción
        <input value={descripcion} maxLength={300} onChange={(e) => setDescripcion(e.target.value)} />
      </label>
      <div className="row">
        <label className="grow">
          Valor (sin IVA)
          <NumeroInput tipo="pesos" value={valor} onChange={(n) => setValor(n ?? 0)} />
        </label>
        <label className="check" style={{ alignSelf: "end" }}>
          <input type="checkbox" checked={conIva} onChange={(e) => setConIva(e.target.checked)} /> Cobra IVA ({iva} %)
        </label>
      </div>
      <p className="note">Total: <b>{cop(t.total)}</b>{t.iva > 0 && ` (IVA ${cop(t.iva)})`}</p>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Emisor
// ---------------------------------------------------------------------------
export function EmisorConfig() {
  const { puede } = useSession();
  const { avisar } = useConfirmar();
  const q = useEmisor();
  const [v, setV] = useState<Emisor | null>(null);
  const [depto, setDepto] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  if (q.emisor && !v) {
    setV(q.emisor);
    setDepto(municipioPorCodigo(q.emisor.municipio_codigo ?? "")?.codigoDepartamento ?? "");
  }
  if (q.loading && !v) return <Cargando />;
  if (!v) return <ErrorBox error={q.error || "No se encontraron los datos del emisor."} reintentar={q.reload} />;
  const set = <K extends keyof Emisor>(k: K, val: Emisor[K]) => setV((p) => (p ? { ...p, [k]: val } : p));
  const editable = puede("facturacion");
  const venceEn = v.resolucion_vence ? Math.round((new Date(v.resolucion_vence + "T12:00:00").getTime() - Date.now()) / 86400000) : null;

  const guardar = async () => {
    if (v.nombre.trim().length < 2) return setError("Escriba el nombre o la razón social.");
    if (!/^\d{5,15}$/.test(v.numero_documento)) return setError("Escriba el número de documento (5 a 15 dígitos, sin DV).");
    if (v.correo && !correoValido(v.correo)) return setError("El correo no es válido.");
    if (v.rango_desde && v.rango_hasta && v.rango_hasta < v.rango_desde) return setError("El rango «hasta» debe ser mayor que «desde».");
    setOcupado(true);
    const { id: _id, dv: _dv, actualizado_en: _a, ...fila } = v as Emisor & { id?: number; actualizado_en?: string };
    void _id; void _dv; void _a;
    // .select() devuelve la fila guardada (con el DV calculado por la base). Si no vuelve ninguna fila, no se
    // guardó (por ejemplo, sin permiso): se avisa en vez de mostrar «guardados».
    const { data, error: e } = await supabase.from("erp_emisor").update(fila).eq("id", 1).select("*");
    setOcupado(false);
    if (e) return setError(errorText(e));
    const guardado = (data as Emisor[] | null)?.[0];
    if (!guardado) return setError("No se pudo guardar: su usuario no tiene el permiso «Facturación» o falta la actualización de la base 20270330.");
    setError("");
    // Se muestran los datos guardados directamente. Antes se vaciaba el formulario y se recargaba, y en ese
    // instante se volvía a llenar con los datos viejos que aún tenía la consulta.
    setV(guardado);
    q.reload();
    await avisar("Datos del emisor guardados.", "Emisor");
  };

  return (
    <Panel titulo="Emisor de las facturas" color="adm">
      <p className="note" style={{ marginTop: 0 }}>
        Quién factura. Hoy puede ser usted como persona natural; cuando cree la empresa, cambie estos datos y la resolución, y todo lo demás sigue igual.
        Las facturas ya emitidas conservan lo que se registró al emitirlas.
      </p>
      <fieldset className="grupo" disabled={!editable}>
        <legend>Cómo se emite</legend>
        {(Object.keys(MODOS_EMISION) as ModoEmision[]).map((m) => (
          <label key={m} className="check" style={{ alignItems: "flex-start", marginBottom: 6 }}>
            <input type="radio" name="modo" checked={v.modo_emision === m} onChange={() => set("modo_emision", m)} />
            <span><b>{MODOS_EMISION[m].titulo}</b><br /><span className="note">{MODOS_EMISION[m].ayuda}</span></span>
          </label>
        ))}
      </fieldset>
      <fieldset className="grupo" disabled={!editable}>
        <legend>Datos del emisor</legend>
        <div className="row">
          <label style={{ width: 170 }}>
            Tipo de persona
            <select value={v.tipo_persona} onChange={(e) => set("tipo_persona", e.target.value as Emisor["tipo_persona"])}>
              <option value="natural">Persona natural</option>
              <option value="juridica">Persona jurídica</option>
            </select>
          </label>
          <label className="grow">
            Nombre o razón social
            <input value={v.nombre} maxLength={200} onChange={(e) => set("nombre", e.target.value)} />
          </label>
        </div>
        <div className="row">
          <label style={{ width: 170 }}>
            Documento
            <select value={v.tipo_documento} onChange={(e) => set("tipo_documento", e.target.value as Emisor["tipo_documento"])}>
              <option value="cc">Cédula</option>
              <option value="nit">NIT</option>
              <option value="ce">Cédula de extranjería</option>
            </select>
          </label>
          <label className="grow">
            Número (sin DV)
            <input value={v.numero_documento} inputMode="numeric" maxLength={15} onChange={(e) => set("numero_documento", e.target.value.replace(/\D/g, ""))} />
          </label>
          <span className="note" style={{ alignSelf: "end" }}>{v.numero_documento && documentoLegible({ tipo_documento: "nit", numero_documento: v.numero_documento, dv: q.emisor?.numero_documento === v.numero_documento ? q.emisor.dv : null })}</span>
          <label style={{ width: 200 }}>
            IVA
            <select value={v.responsable_iva ? "si" : "no"} onChange={(e) => set("responsable_iva", e.target.value === "si")}>
              <option value="no">No responsable de IVA</option>
              <option value="si">Responsable de IVA</option>
            </select>
          </label>
        </div>
        <div className="row" role="group" aria-label="Responsabilidades del RUT">
          {RESPONSABILIDADES.map((r) => (
            <label key={r.codigo} className="check">
              <input
                type="checkbox"
                checked={v.responsabilidades.includes(r.codigo)}
                onChange={(e) => set("responsabilidades", e.target.checked ? [...v.responsabilidades, r.codigo] : v.responsabilidades.filter((x) => x !== r.codigo))}
              /> {r.codigo} {r.nombre}
            </label>
          ))}
        </div>
        <div className="row">
          <label className="grow">
            Departamento
            <select value={depto} onChange={(e) => { setDepto(e.target.value); set("municipio_codigo", null); }}>
              <option value="">Seleccione…</option>
              {DEPARTAMENTOS.map((d) => <option key={d.codigo} value={d.codigo}>{d.nombre}</option>)}
            </select>
          </label>
          <label className="grow">
            Municipio
            <select value={v.municipio_codigo ?? ""} disabled={!depto} onChange={(e) => set("municipio_codigo", e.target.value || null)}>
              <option value="">Seleccione…</option>
              {depto && municipiosDe(depto).map((m) => <option key={m.codigo} value={m.codigo}>{m.nombre}</option>)}
            </select>
          </label>
        </div>
        <div className="row">
          <label className="grow">
            Dirección
            <input value={v.direccion} maxLength={200} onChange={(e) => set("direccion", e.target.value)} />
          </label>
          <label className="grow">
            Correo
            <input type="email" value={v.correo} maxLength={120} onChange={(e) => set("correo", e.target.value)} />
          </label>
          <label style={{ width: 150 }}>
            Teléfono
            <input value={v.telefono} maxLength={30} onChange={(e) => set("telefono", e.target.value)} />
          </label>
        </div>
      </fieldset>
      <fieldset className="grupo" disabled={!editable}>
        <legend>Resolución de numeración de la DIAN</legend>
        <div className="row">
          <label style={{ width: 110 }}>
            Prefijo
            <input value={v.prefijo} maxLength={4} onChange={(e) => set("prefijo", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} />
          </label>
          <label className="grow">
            Número de resolución
            <input value={v.resolucion_numero} maxLength={30} onChange={(e) => set("resolucion_numero", e.target.value)} />
          </label>
          <label style={{ width: 170 }}>
            Fecha
            <input type="date" value={v.resolucion_fecha ?? ""} onChange={(e) => set("resolucion_fecha", e.target.value || null)} />
          </label>
        </div>
        <div className="row">
          <label style={{ width: 140 }}>
            Desde
            <NumeroInput tipo="entero" value={v.rango_desde} onChange={(n) => set("rango_desde", n)} />
          </label>
          <label style={{ width: 140 }}>
            Hasta
            <NumeroInput tipo="entero" value={v.rango_hasta} onChange={(n) => set("rango_hasta", n)} />
          </label>
          <label style={{ width: 170 }}>
            Vence
            <input type="date" value={v.resolucion_vence ?? ""} onChange={(e) => set("resolucion_vence", e.target.value || null)} />
          </label>
        </div>
        {venceEn !== null && venceEn <= 60 && (
          <p className="error" role="alert" style={{ marginBottom: 0 }}>
            {venceEn < 0 ? "La resolución ya venció: pida una nueva en la DIAN." : `La resolución vence en ${venceEn} días: pida la nueva a tiempo.`}
          </p>
        )}
      </fieldset>
      <fieldset className="grupo" disabled={!editable}>
        <legend>Facturación mensual</legend>
        <div className="row">
          <label style={{ width: 190 }}>
            Día de facturación
            <NumeroInput tipo="entero" value={v.dia_facturacion} onChange={(n) => set("dia_facturacion", Math.min(28, Math.max(1, n ?? 1)))} />
          </label>
          <label style={{ width: 190 }}>
            Días para pagar
            <NumeroInput tipo="entero" value={v.dias_vencimiento} onChange={(n) => set("dias_vencimiento", Math.min(90, Math.max(0, n ?? 10)))} />
          </label>
          <label style={{ width: 150 }}>
            IVA (%)
            <NumeroInput tipo="porcentaje" value={v.iva_porcentaje} onChange={(n) => set("iva_porcentaje", n ?? 19)} />
          </label>
          <label className="check" style={{ alignSelf: "end" }}>
            <input type="checkbox" checked={v.facturacion_automatica} onChange={(e) => set("facturacion_automatica", e.target.checked)} /> Preparar las facturas sola cada mes
          </label>
        </div>
        <label>
          Nota al pie (cuenta bancaria, Nequi, condiciones)
          <textarea value={v.nota_pie} maxLength={1000} rows={2} onChange={(e) => set("nota_pie", e.target.value)} />
        </label>
      </fieldset>
      <ErrorBox error={error} />
      {editable && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button type="button" className="primary" disabled={ocupado} onClick={guardar}>{ocupado ? "Guardando…" : "Guardar"}</button>
        </div>
      )}
      {v.modo_emision === "alegra" && <p className="note">La conexión con Alegra se activa en una fase siguiente; mientras tanto las facturas se emiten como en el portal de la DIAN.</p>}
      {q.emisor && <p className="note">Inicio de facturación: {inicioMes(mesActual()) && nombreMes(mesActual())} · {v.facturacion_automatica ? `cada mes desde el día ${v.dia_facturacion}` : "a mano"}.</p>}
    </Panel>
  );
}
