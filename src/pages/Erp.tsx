import { useMemo, useState } from "react";
import { usePaginacion } from "../components/Paginacion";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { errorText, supabase } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { useSession } from "../lib/session";
import { descargarCSV } from "../lib/format";
import { normalizar, DEPARTAMENTOS, municipioPorCodigo, municipiosDe } from "../lib/divipola";
import { correoValido } from "../lib/validar";
import { dvNit, nitLegible } from "../lib/nit";
import {
  RESPONSABILIDADES,
  TIPOS_DOCUMENTO,
  TIPOS_PERSONA,
  documentoLegible,
  rolesTercero,
  type Tercero,
  type TipoDocumento,
  type TipoPersona,
} from "../lib/erp/terceros";
import { NATURALEZAS, NIVELES, errorCodigo, naturalezaClase, nivelCuenta, padreCuenta, type Cuenta, type Naturaleza } from "../lib/erp/puc";
import { Cargando, ErrorBox, Modal, Panel, Pill } from "../components/ui";
import { useConfirmar } from "../components/Confirmar";
import { Contratos, EmisorConfig, Facturas } from "./ErpFacturacion";
import { Cartera, Conciliacion, FlujoCaja, Tesoreria } from "./ErpTesoreria";

type Seccion = "terceros" | "contratos" | "facturas" | "cartera" | "tesoreria" | "conciliacion" | "flujo" | "emisor" | "cuentas";

/**
 * Módulo ERP. Cada sección es una opción del menú del módulo (src/lib/modulos.ts) con su propia ruta: /erp/terceros,
 * /erp/contratos, /erp/facturas, /erp/cartera, /erp/tesoreria, /erp/conciliacion, /erp/flujo, /erp/emisor y /erp/cuentas. Quien no tiene permiso para una sección va a la primera
 * que sí puede ver.
 */
export default function Erp() {
  const { puede } = useSession();
  const { seccion } = useParams();
  const [params] = useSearchParams();
  const disponibles: { id: Seccion; titulo: string }[] = [
    ...(puede("terceros") || puede("contabilidad") ? [{ id: "terceros" as const, titulo: "Terceros" }] : []),
    ...(puede("facturacion") || puede("contabilidad")
      ? [
          { id: "contratos" as const, titulo: "Contratos" },
          { id: "facturas" as const, titulo: "Facturas" },
        ]
      : []),
    ...(puede("facturacion") || puede("tesoreria") || puede("contabilidad") ? [{ id: "cartera" as const, titulo: "Cartera" }] : []),
    ...(puede("tesoreria") || puede("contabilidad")
      ? [
          { id: "tesoreria" as const, titulo: "Tesorería" },
          { id: "conciliacion" as const, titulo: "Conciliación" },
          { id: "flujo" as const, titulo: "Flujo de caja" },
        ]
      : []),
    ...(puede("facturacion") || puede("contabilidad") ? [{ id: "emisor" as const, titulo: "Emisor" }] : []),
    ...(puede("contabilidad") ? [{ id: "cuentas" as const, titulo: "Plan de cuentas" }] : []),
  ];
  if (!disponibles.length)
    return (
      <Panel titulo="Sin acceso">
        <p>Su rol no tiene acceso al ERP. Si lo necesita, pídale al administrador que lo active en Seguridad › Roles y permisos.</p>
      </Panel>
    );
  // Enlaces viejos con ?pestana= siguen funcionando.
  const pedida = (seccion ?? params.get("pestana")) as Seccion | null;
  const activa = disponibles.find((p) => p.id === pedida);
  if (!activa) return <Navigate to={`/erp/${disponibles[0].id}`} replace />;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs">ERP</div>
          <h1>{activa.titulo}</h1>
        </div>
      </div>
      {activa.id === "terceros" && <Terceros />}
      {activa.id === "contratos" && <Contratos />}
      {activa.id === "facturas" && <Facturas />}
      {activa.id === "cartera" && <Cartera />}
      {activa.id === "tesoreria" && <Tesoreria />}
      {activa.id === "conciliacion" && <Conciliacion />}
      {activa.id === "flujo" && <FlujoCaja />}
      {activa.id === "emisor" && <EmisorConfig />}
      {activa.id === "cuentas" && <PlanCuentas />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Terceros
// ---------------------------------------------------------------------------
type Filtro = "" | "cliente" | "proveedor" | "empleado" | "inactivo";

function Terceros() {
  const { puede } = useSession();
  const { confirmar } = useConfirmar();
  const editable = puede("terceros");
  const q = useQuery(() => supabase.from("terceros_lista").select("*").order("nombre"), []);
  const [buscar, setBuscar] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("");
  const [editando, setEditando] = useState<Tercero | "nuevo" | null>(null);
  const [vincular, setVincular] = useState(false);
  const [error, setError] = useState("");
  const terceros = useMemo(() => (q.data as Tercero[] | null) ?? [], [q.data]);
  const n = normalizar(buscar);
  const filas = terceros.filter(
    (t) =>
      (!n || normalizar(t.nombre).includes(n) || t.numero_documento.includes(buscar.replace(/\D/g, "") || "~")) &&
      (filtro === "inactivo" ? !t.activo : t.activo) &&
      (!filtro || filtro === "inactivo" || (filtro === "cliente" ? t.es_cliente : filtro === "proveedor" ? t.es_proveedor : t.es_empleado)),
  );
  const pagT = usePaginacion(filas);

  const eliminar = async (t: Tercero) => {
    const ok = await confirmar({
      titulo: "Eliminar tercero",
      mensaje: t.origen === "crm"
        ? `¿Quitar a «${t.nombre}» de los terceros del ERP? La entidad sigue en el CRM.`
        : `¿Eliminar a «${t.nombre}»? Si ya tiene movimientos, mejor márquelo como inactivo.`,
      peligro: true,
      textoAceptar: "Eliminar",
    });
    if (!ok) return;
    const { error: e } = await supabase.from("terceros").delete().eq("id", t.id);
    if (e) setError(errorText(e));
    else q.reload();
  };

  const exportar = () =>
    descargarCSV(
      "terceros.csv",
      [["Nombre", "Tipo de documento", "Documento", "DV", "Tipo de persona", "Roles", "Responsable de IVA", "Responsabilidades", "Correo de facturación", "Teléfono", "Dirección", "Ciudad", "Departamento", "Origen"],
      ...filas.map((t) => [t.nombre, TIPOS_DOCUMENTO[t.tipo_documento], t.numero_documento, t.dv ?? "", TIPOS_PERSONA[t.tipo_persona], rolesTercero(t), t.responsable_iva ? "Sí" : "No", t.responsabilidades.join(" "), t.correo_facturacion, t.telefono, t.direccion, t.ciudad, t.departamento, t.origen === "crm" ? "CRM" : "ERP"])],
    );

  return (
    <Panel
      titulo={`Terceros (${filas.length})`}
      color="teal"
      accion={
        <span style={{ display: "flex", gap: 8 }}>
          {puede("exportar") && <button type="button" className="small" onClick={exportar}>Exportar</button>}
          {editable && <button type="button" className="small" onClick={() => setVincular(true)}>Vincular entidad del CRM</button>}
          {editable && <button type="button" className="small primary" onClick={() => setEditando("nuevo")}>Nuevo tercero</button>}
        </span>
      }
    >
      <p className="note" style={{ marginTop: 0 }}>
        Los clientes del CRM no se copian: su nombre, NIT y ciudad vienen de la entidad y se cambian en Entidades. Aquí se guarda lo que pide la
        facturación (tipo de persona, IVA, responsabilidades del RUT, correo de facturación). Cuando una entidad pasa a «Cliente», aparece aquí sola.
      </p>
      <div className="row">
        <label className="grow">
          Buscar
          <input value={buscar} placeholder="Nombre o documento" onChange={(e) => setBuscar(e.target.value)} />
        </label>
        <label style={{ width: 200 }}>
          Mostrar
          <select value={filtro} onChange={(e) => setFiltro(e.target.value as Filtro)}>
            <option value="">Todos los activos</option>
            <option value="cliente">Clientes</option>
            <option value="proveedor">Proveedores</option>
            <option value="empleado">Empleados</option>
            <option value="inactivo">Inactivos</option>
          </select>
        </label>
      </div>
      <ErrorBox error={q.error || error} reintentar={q.reload} />
      {q.loading && !q.data ? (
        <Cargando />
      ) : filas.length === 0 ? (
        <p className="empty">No hay terceros con ese filtro.</p>
      ) : (
        <div className="tabla-scroll">
          <table className="tabla-pronostico">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Documento</th>
                <th>Roles</th>
                <th>Ciudad</th>
                <th>IVA</th>
                <th>Origen</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pagT.filas.map((t) => (
                <tr key={t.id}>
                  <td>{t.origen === "crm" && t.entidad_id ? <Link to={`/entidades/${t.entidad_id}`}>{t.nombre}</Link> : t.nombre}</td>
                  <td>{documentoLegible(t) || <span className="note">Sin NIT en el CRM</span>}</td>
                  <td>{rolesTercero(t)}</td>
                  <td>{t.ciudad}</td>
                  <td>{t.responsable_iva ? "Responsable" : "No responsable"}</td>
                  <td><Pill estado={t.origen === "crm" ? "cliente" : "prospecto"}>{t.origen === "crm" ? "CRM" : "ERP"}</Pill></td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {editable && <button type="button" className="small" onClick={() => setEditando(t)}>Editar</button>}{" "}
                    {editable && puede("eliminar") && <button type="button" className="small danger" onClick={() => eliminar(t)}>Eliminar</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pagT.control}
        </div>
      )}
      <TerceroForm tercero={editando} onCerrar={() => setEditando(null)} onGuardado={() => { setEditando(null); q.reload(); }} />
      <VincularEntidad abierto={vincular} yaVinculadas={new Set(terceros.map((t) => t.entidad_id ?? ""))} onCerrar={() => setVincular(false)} onGuardado={() => { setVincular(false); q.reload(); }} />
    </Panel>
  );
}

const VACIO = {
  nombre: "",
  tipo_documento: "nit" as TipoDocumento,
  numero_documento: "",
  depto: "",
  municipio_codigo: "",
  tipo_persona: "juridica" as TipoPersona,
  es_cliente: false,
  es_proveedor: true,
  es_empleado: false,
  responsable_iva: false,
  responsabilidades: [] as string[],
  correo_facturacion: "",
  telefono: "",
  direccion: "",
  activo: true,
  notas: "",
};

function TerceroForm({ tercero, onCerrar, onGuardado }: { tercero: Tercero | "nuevo" | null; onCerrar: () => void; onGuardado: () => void }) {
  const abierto = tercero !== null;
  const t = tercero === "nuevo" ? null : tercero;
  const delCrm = t?.origen === "crm";
  const [v, setV] = useState(VACIO);
  const [abiertoAntes, setAbiertoAntes] = useState(false);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  if (abierto !== abiertoAntes) {
    setAbiertoAntes(abierto);
    if (abierto) {
      const m = municipioPorCodigo(t?.municipio_codigo ?? "");
      setV(t ? {
        nombre: t.nombre, tipo_documento: t.tipo_documento, numero_documento: t.numero_documento, depto: m?.codigoDepartamento ?? "",
        municipio_codigo: t.municipio_codigo ?? "", tipo_persona: t.tipo_persona, es_cliente: t.es_cliente, es_proveedor: t.es_proveedor,
        es_empleado: t.es_empleado, responsable_iva: t.responsable_iva, responsabilidades: t.responsabilidades, correo_facturacion: t.correo_facturacion,
        telefono: t.telefono, direccion: t.direccion, activo: t.activo, notas: t.notas,
      } : VACIO);
      setError("");
      setOcupado(false);
    }
  }
  const set = <K extends keyof typeof VACIO>(k: K, val: (typeof VACIO)[K]) => setV((p) => ({ ...p, [k]: val }));
  const doc = v.numero_documento.replace(/[.\s,-]/g, "");
  const dv = v.tipo_documento === "nit" && /^\d{5,15}$/.test(doc) ? dvNit(doc) : null;

  const guardar = async () => {
    if (!delCrm && v.nombre.trim().length < 2) return setError("Escriba el nombre o la razón social.");
    if (!delCrm && !doc) return setError("Escriba el número de documento.");
    if (!delCrm && v.tipo_documento === "nit" && dv === null) return setError("El NIT debe tener entre 5 y 15 dígitos, sin el dígito de verificación.");
    if (!v.es_cliente && !v.es_proveedor && !v.es_empleado && !delCrm) return setError("Marque si es cliente, proveedor o empleado.");
    if (v.correo_facturacion && !correoValido(v.correo_facturacion)) return setError("El correo de facturación no es válido.");
    const comunes = {
      tipo_persona: v.tipo_persona, es_proveedor: v.es_proveedor, es_empleado: v.es_empleado, responsable_iva: v.responsable_iva,
      responsabilidades: v.responsabilidades, correo_facturacion: v.correo_facturacion, telefono: v.telefono.trim(), direccion: v.direccion.trim(),
      activo: v.activo, notas: v.notas,
    };
    const m = municipioPorCodigo(v.municipio_codigo);
    const fila = delCrm ? comunes : {
      ...comunes, es_cliente: v.es_cliente, nombre: v.nombre, tipo_documento: v.tipo_documento, numero_documento: doc,
      municipio_codigo: m?.codigo ?? null, ciudad: m?.nombre ?? "", departamento: m?.departamento ?? "",
    };
    setOcupado(true);
    const r = t ? await supabase.from("terceros").update(fila).eq("id", t.id) : await supabase.from("terceros").insert(fila);
    setOcupado(false);
    if (r.error) {
      const msg = errorText(r.error);
      return setError(/terceros_documento_idx|duplicate key/i.test(msg) ? "Ya existe un tercero con ese documento." : msg);
    }
    onGuardado();
  };

  return (
    <Modal titulo={t ? `Tercero: ${t.nombre}` : "Nuevo tercero"} abierto={abierto} onCerrar={onCerrar} onEnviar={guardar} ocupado={ocupado} error={error}>
      {delCrm ? (
        <fieldset className="grupo">
          <legend>Datos del CRM</legend>
          <p style={{ margin: 0 }}>
            <b>{t?.nombre}</b> · NIT {t?.numero_documento ? nitLegible(`${t.numero_documento}-${t.dv ?? ""}`) : "sin registrar"} · {[t?.ciudad, t?.departamento].filter(Boolean).join(", ")}
          </p>
          <p className="note" style={{ marginBottom: 0 }}>
            Estos datos se cambian en la entidad, para no tenerlos dos veces. <Link to={`/entidades/${t?.entidad_id}`}>Abrir la entidad</Link>
          </p>
        </fieldset>
      ) : (
        <>
          <div className="row">
            <label className="grow">
              Nombre o razón social
              <input value={v.nombre} maxLength={200} onChange={(e) => set("nombre", e.target.value)} />
            </label>
          </div>
          <div className="row">
            <label style={{ width: 190 }}>
              Tipo de documento
              <select value={v.tipo_documento} onChange={(e) => set("tipo_documento", e.target.value as TipoDocumento)}>
                {Object.entries(TIPOS_DOCUMENTO).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
              </select>
            </label>
            <label className="grow">
              Número
              <input value={v.numero_documento} maxLength={25} inputMode={v.tipo_documento === "pasaporte" ? "text" : "numeric"} onChange={(e) => set("numero_documento", e.target.value)} />
            </label>
            {v.tipo_documento === "nit" && (
              <label style={{ width: 52 }} title="Dígito de verificación calculado con el algoritmo de la DIAN">
                DV
                <input value={doc ? (dv === null ? "!" : String(dv)) : ""} readOnly tabIndex={-1} aria-label="Dígito de verificación" style={{ textAlign: "center", background: "var(--chip)", fontWeight: 600 }} />
              </label>
            )}
          </div>
          <div className="row">
            <label className="grow">
              Departamento
              <select value={v.depto} onChange={(e) => { set("depto", e.target.value); set("municipio_codigo", ""); }}>
                <option value="">Seleccione…</option>
                {DEPARTAMENTOS.map((d) => <option key={d.codigo} value={d.codigo}>{d.nombre}</option>)}
              </select>
            </label>
            <label className="grow">
              Municipio
              <select value={v.municipio_codigo} disabled={!v.depto} onChange={(e) => set("municipio_codigo", e.target.value)}>
                <option value="">{v.depto ? "Seleccione…" : "Primero el departamento"}</option>
                {v.depto && municipiosDe(v.depto).map((m) => <option key={m.codigo} value={m.codigo}>{m.nombre}</option>)}
              </select>
            </label>
          </div>
        </>
      )}
      <fieldset className="grupo">
        <legend>Roles</legend>
        <div className="row">
          <label className="check"><input type="checkbox" checked={delCrm || v.es_cliente} disabled={delCrm} onChange={(e) => set("es_cliente", e.target.checked)} /> Cliente</label>
          <label className="check"><input type="checkbox" checked={v.es_proveedor} onChange={(e) => set("es_proveedor", e.target.checked)} /> Proveedor</label>
          <label className="check"><input type="checkbox" checked={v.es_empleado} onChange={(e) => set("es_empleado", e.target.checked)} /> Empleado</label>
          <label className="check"><input type="checkbox" checked={v.activo} onChange={(e) => set("activo", e.target.checked)} /> Activo</label>
        </div>
      </fieldset>
      <fieldset className="grupo">
        <legend>Datos para facturar</legend>
        <div className="row">
          <label className="grow">
            Tipo de persona
            <select value={v.tipo_persona} onChange={(e) => set("tipo_persona", e.target.value as TipoPersona)}>
              {Object.entries(TIPOS_PERSONA).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select>
          </label>
          <label className="grow">
            IVA
            <select value={v.responsable_iva ? "si" : "no"} onChange={(e) => set("responsable_iva", e.target.value === "si")}>
              <option value="no">No responsable de IVA</option>
              <option value="si">Responsable de IVA</option>
            </select>
          </label>
        </div>
        <div className="row" role="group" aria-label="Responsabilidades del RUT">
          {RESPONSABILIDADES.map((r) => (
            <label key={r.codigo} className="check" title={r.nombre}>
              <input
                type="checkbox"
                checked={v.responsabilidades.includes(r.codigo)}
                onChange={(e) => set("responsabilidades", e.target.checked ? [...v.responsabilidades, r.codigo] : v.responsabilidades.filter((x) => x !== r.codigo))}
              />{" "}
              {r.codigo} {r.nombre}
            </label>
          ))}
        </div>
        <div className="row">
          <label className="grow">
            Correo de facturación
            <input type="email" value={v.correo_facturacion} maxLength={120} onChange={(e) => set("correo_facturacion", e.target.value)} />
          </label>
          <label style={{ width: 160 }}>
            Teléfono
            <input value={v.telefono} maxLength={30} onChange={(e) => set("telefono", e.target.value)} />
          </label>
        </div>
        <label>
          Dirección
          <input value={v.direccion} maxLength={200} onChange={(e) => set("direccion", e.target.value)} />
        </label>
      </fieldset>
      <label>
        Notas
        <textarea value={v.notas} maxLength={2000} rows={2} onChange={(e) => set("notas", e.target.value)} />
      </label>
    </Modal>
  );
}

function VincularEntidad({ abierto, yaVinculadas, onCerrar, onGuardado }: { abierto: boolean; yaVinculadas: Set<string>; onCerrar: () => void; onGuardado: () => void }) {
  const ents = useQuery(() => supabase.from("entidades").select("id,nombre,nit,ciudad,estado").order("nombre"), [abierto]);
  const [buscar, setBuscar] = useState("");
  const [elegida, setElegida] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const n = normalizar(buscar);
  const lista = ((ents.data as { id: string; nombre: string; nit: string; ciudad: string; estado: string }[] | null) ?? [])
    .filter((e) => !yaVinculadas.has(e.id) && (!n || normalizar(e.nombre).includes(n) || e.nit.includes(buscar)))
    .slice(0, 50);
  const guardar = async () => {
    if (!elegida) return setError("Elija la entidad.");
    setOcupado(true);
    const { error: e } = await supabase.from("terceros").insert({ entidad_id: elegida, es_cliente: true });
    setOcupado(false);
    if (e) return setError(errorText(e));
    setElegida("");
    setBuscar("");
    onGuardado();
  };
  return (
    <Modal titulo="Vincular entidad del CRM" abierto={abierto} onCerrar={onCerrar} onEnviar={guardar} ocupado={ocupado} error={error || ents.error} textoEnviar="Vincular">
      <p className="note" style={{ marginTop: 0 }}>Para facturarle a una entidad que todavía no está marcada como cliente. Sus datos se siguen leyendo del CRM.</p>
      <label>
        Buscar entidad
        <input value={buscar} placeholder="Nombre o NIT" onChange={(e) => setBuscar(e.target.value)} />
      </label>
      <label>
        Entidad
        <select value={elegida} onChange={(e) => setElegida(e.target.value)} size={8}>
          {lista.map((e) => (
            <option key={e.id} value={e.id}>
              {e.nombre} {e.nit ? `· ${nitLegible(e.nit)}` : "· sin NIT"} {e.ciudad ? `· ${e.ciudad}` : ""}
            </option>
          ))}
        </select>
      </label>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Plan de cuentas
// ---------------------------------------------------------------------------
function PlanCuentas() {
  const { puede } = useSession();
  const { confirmar } = useConfirmar();
  const q = useQuery(() => supabase.from("cuentas_lista").select("*").order("codigo"), []);
  const [buscar, setBuscar] = useState("");
  const [inactivas, setInactivas] = useState(false);
  const [editando, setEditando] = useState<Cuenta | "nueva" | null>(null);
  const [error, setError] = useState("");
  const cuentas = useMemo(() => (q.data as Cuenta[] | null) ?? [], [q.data]);
  const n = normalizar(buscar);
  const filas = cuentas.filter((c) => (inactivas || c.activa) && (!n || c.codigo.startsWith(buscar.trim()) || normalizar(c.nombre).includes(n)));
  const pagC = usePaginacion(filas);
  const conHijas = new Set(cuentas.map((c) => c.padre ?? ""));
  const sangria: Record<string, number> = { clase: 0, grupo: 1, cuenta: 2, subcuenta: 3, auxiliar: 4 };

  const eliminar = async (c: Cuenta) => {
    if (!(await confirmar({ titulo: "Eliminar cuenta", mensaje: `¿Eliminar la cuenta ${c.codigo} ${c.nombre}?`, peligro: true, textoAceptar: "Eliminar" }))) return;
    const { error: e } = await supabase.from("cuentas_contables").delete().eq("codigo", c.codigo);
    if (e) setError(/foreign key|23503/i.test(String(e.message)) ? "Esa cuenta tiene cuentas que dependen de ella." : errorText(e));
    else q.reload();
  };

  return (
    <Panel
      titulo={`Plan de cuentas (${filas.length})`}
      color="adm"
      accion={puede("contabilidad") && <button type="button" className="small primary" onClick={() => setEditando("nueva")}>Nueva cuenta</button>}
    >
      <p className="note" style={{ marginTop: 0 }}>
        Base de referencia con la estructura del PUC (clase, grupo, cuenta, subcuenta y auxiliar). Revísela con su contador y cree las subcuentas y
        auxiliares que necesite: solo esas reciben movimientos. Una cuenta con otras que dependen de ella no se borra; se desactiva.
      </p>
      <div className="row">
        <label className="grow">
          Buscar
          <input value={buscar} placeholder="Código o nombre" onChange={(e) => setBuscar(e.target.value)} />
        </label>
        <label className="check" style={{ alignSelf: "end" }}>
          <input type="checkbox" checked={inactivas} onChange={(e) => setInactivas(e.target.checked)} /> Ver inactivas
        </label>
      </div>
      <ErrorBox error={q.error || error} reintentar={q.reload} />
      {q.loading && !q.data ? (
        <Cargando />
      ) : (
        <div className="tabla-scroll">
          <table className="tabla-pronostico">
            <thead>
              <tr>
                <th>Código</th>
                <th>Nombre</th>
                <th>Nivel</th>
                <th>Naturaleza</th>
                <th>Movimientos</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pagC.filas.map((c) => (
                <tr key={c.codigo} style={{ opacity: c.activa ? 1 : 0.55 }}>
                  <td style={{ fontVariantNumeric: "tabular-nums" }}>{c.codigo}</td>
                  <td style={{ paddingLeft: 8 + 16 * (sangria[c.nivel] ?? 0), fontWeight: c.nivel === "clase" || c.nivel === "grupo" ? 600 : 400 }}>
                    {c.nombre}
                    {c.exige_tercero && <span className="note"> · pide tercero</span>}
                  </td>
                  <td>{NIVELES[c.nivel]}</td>
                  <td>{NATURALEZAS[c.naturaleza]}</td>
                  <td>{c.recibe_movimientos ? "Sí" : ""}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {puede("contabilidad") && <button type="button" className="small" onClick={() => setEditando(c)}>Editar</button>}{" "}
                    {puede("contabilidad") && puede("eliminar") && !conHijas.has(c.codigo) && (
                      <button type="button" className="small danger" onClick={() => eliminar(c)}>Eliminar</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pagC.control}
        </div>
      )}
      <CuentaForm cuenta={editando} existentes={new Set(cuentas.map((c) => c.codigo))} nombres={new Map(cuentas.map((c) => [c.codigo, c.nombre]))} onCerrar={() => setEditando(null)} onGuardado={() => { setEditando(null); q.reload(); }} />
    </Panel>
  );
}

function CuentaForm({ cuenta, existentes, nombres, onCerrar, onGuardado }: {
  cuenta: Cuenta | "nueva" | null; existentes: Set<string>; nombres: Map<string, string>; onCerrar: () => void; onGuardado: () => void;
}) {
  const abierto = cuenta !== null;
  const c = cuenta === "nueva" ? null : cuenta;
  const vacio = { codigo: "", nombre: "", naturaleza: "" as Naturaleza | "", exige_tercero: false, activa: true, descripcion: "" };
  const [v, setV] = useState(vacio);
  const [abiertoAntes, setAbiertoAntes] = useState(false);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  if (abierto !== abiertoAntes) {
    setAbiertoAntes(abierto);
    if (abierto) {
      setV(c ? { codigo: c.codigo, nombre: c.nombre, naturaleza: c.naturaleza, exige_tercero: c.exige_tercero, activa: c.activa, descripcion: c.descripcion } : vacio);
      setError("");
      setOcupado(false);
    }
  }
  const set = <K extends keyof typeof vacio>(k: K, val: (typeof vacio)[K]) => setV((p) => ({ ...p, [k]: val }));
  const codigo = v.codigo.trim();
  const padre = codigo ? padreCuenta(codigo) : null;
  const nivel = nivelCuenta(codigo);
  const natur: Naturaleza = v.naturaleza || (codigo ? naturalezaClase(codigo) : "debito");

  const guardar = async () => {
    if (!c) {
      const e = errorCodigo(codigo, existentes);
      if (e) return setError(e);
    }
    if (v.nombre.trim().length < 2) return setError("Escriba el nombre de la cuenta.");
    const fila = { nombre: v.nombre.trim(), naturaleza: natur, exige_tercero: v.exige_tercero, activa: v.activa, descripcion: v.descripcion };
    setOcupado(true);
    const r = c
      ? await supabase.from("cuentas_contables").update(fila).eq("codigo", c.codigo)
      : await supabase.from("cuentas_contables").insert({ ...fila, codigo });
    setOcupado(false);
    if (r.error) return setError(errorText(r.error));
    onGuardado();
  };

  return (
    <Modal titulo={c ? `Cuenta ${c.codigo}` : "Nueva cuenta"} abierto={abierto} onCerrar={onCerrar} onEnviar={guardar} ocupado={ocupado} error={error}>
      <div className="row">
        <label style={{ width: 150 }}>
          Código
          <input value={v.codigo} disabled={!!c} inputMode="numeric" maxLength={12} onChange={(e) => { set("codigo", e.target.value.replace(/\D/g, "")); set("naturaleza", ""); }} />
        </label>
        <label className="grow">
          Nombre
          <input value={v.nombre} maxLength={150} onChange={(e) => set("nombre", e.target.value)} />
        </label>
      </div>
      {!c && codigo && (
        <p className="note">
          {nivel ? NIVELES[nivel] : "Código no válido"}
          {padre && (existentes.has(padre) ? ` dentro de ${padre} ${nombres.get(padre)}` : ` · falta la cuenta ${padre}`)}
        </p>
      )}
      <div className="row">
        <label className="grow">
          Naturaleza
          <select value={natur} onChange={(e) => set("naturaleza", e.target.value as Naturaleza)}>
            <option value="debito">Débito</option>
            <option value="credito">Crédito</option>
          </select>
        </label>
        <label className="check" style={{ alignSelf: "end" }}>
          <input type="checkbox" checked={v.exige_tercero} onChange={(e) => set("exige_tercero", e.target.checked)} /> Cada movimiento pide tercero
        </label>
        {c && (
          <label className="check" style={{ alignSelf: "end" }}>
            <input type="checkbox" checked={v.activa} onChange={(e) => set("activa", e.target.checked)} /> Activa
          </label>
        )}
      </div>
      <label>
        Descripción o uso
        <textarea value={v.descripcion} maxLength={500} rows={2} onChange={(e) => set("descripcion", e.target.value)} />
      </label>
    </Modal>
  );
}
