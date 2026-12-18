import { useEffect, useMemo, useState } from "react";
import { usePaginacion } from "../components/Paginacion";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { fecha, fechaHora } from "../lib/format";
import { DEPARTAMENTOS, municipiosDe, ubicacion } from "../lib/divipola";
import { masParecida } from "../lib/similares";
import { telefonoNormalizado } from "../lib/validar";
import {
  NATURALEZAS,
  complejidadPara,
  leerArchivo,
  nitDe,
  nombrePresentable,
  resumir,
  tipoDeTabla,
  type ArchivoLeido,
  type InformeCalidad,
  type Prestador,
  type Tabla,
  type TipoArchivo,
} from "../lib/reps";
import { ErrorBox, Modal, Panel } from "../components/ui";
import { Ayuda } from "../components/Ayuda";

const MAX_MB = 80;
const TIPOS: Record<TipoArchivo, string> = { prestadores: "Prestadores", capacidad: "Capacidad instalada", servicios: "Servicios" };

type Resumen = { prestadores: number; con_camas: number; corte: string | null; cargado_en: string | null };

/** Entidad del CRM con lo necesario para compararla con el REPS. */
type EntidadCRM = {
  id: string;
  nombre: string;
  nit: string;
  tipo: "privada" | "ese";
  complejidad: "Baja" | "Mediana" | "Alta";
  ciudad: string;
  departamento: string;
  municipio_codigo: string | null;
  sedes: number;
  camas: number | null;
  reps_codigo: string | null;
  contactos: { es_gerente: boolean }[];
};

type Cambio = { campo: string; etiqueta: string; antes: string; despues: string; vacio: boolean; valor: Record<string, unknown> };
type Coincidencia = { e: EntidadCRM; r: Prestador; por: "codigo" | "nit" | "nombre"; cambios: Cambio[]; gerente: boolean };

const CAMPOS_ENTIDAD = "id,nombre,nit,tipo,complejidad,ciudad,departamento,municipio_codigo,sedes,camas,reps_codigo,contactos(es_gerente)";

/** Trae todas las filas de una consulta, de 1.000 en 1.000. */
async function todas<T>(consulta: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const filas: T[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await consulta(desde, desde + 999);
    if (error) throw error;
    filas.push(...(data ?? []));
    if (!data || data.length < 1000 || filas.length >= 20000) return filas;
  }
}

/** Qué cambiaría en la entidad con los datos del REPS. «vacio» = el CRM no tiene ese dato. */
function cambiosDe(e: EntidadCRM, r: Prestador): Cambio[] {
  const c: Cambio[] = [];
  const nit = nitDe(r);
  if (!e.nit && nit) c.push({ campo: "nit", etiqueta: "NIT", antes: "", despues: nit, vacio: true, valor: { nit } });
  if (r.camas !== null && r.camas !== e.camas)
    c.push({ campo: "camas", etiqueta: "Camas", antes: e.camas === null ? "" : String(e.camas), despues: String(r.camas), vacio: e.camas === null, valor: { camas: r.camas } });
  if (r.sedes && r.sedes !== e.sedes)
    c.push({ campo: "sedes", etiqueta: "Sedes", antes: String(e.sedes), despues: String(r.sedes), vacio: e.sedes <= 1, valor: { sedes: r.sedes } });
  const tipo = r.es_ese ? "ese" : r.naturaleza === "privada" ? "privada" : null;
  if (tipo && tipo !== e.tipo)
    c.push({ campo: "tipo", etiqueta: "Tipo", antes: e.tipo === "ese" ? "ESE" : "Privada", despues: tipo === "ese" ? "ESE" : "Privada", vacio: false, valor: { tipo } });
  if (r.complejidad && r.complejidad !== e.complejidad)
    c.push({ campo: "complejidad", etiqueta: "Complejidad", antes: e.complejidad, despues: r.complejidad, vacio: false, valor: { complejidad: r.complejidad } });
  if (!e.municipio_codigo && r.municipio_codigo)
    c.push({
      campo: "municipio",
      etiqueta: "Municipio",
      antes: ubicacion(e.ciudad, e.departamento),
      despues: ubicacion(r.municipio, r.departamento),
      vacio: true,
      valor: { municipio_codigo: r.municipio_codigo, ciudad: r.municipio, departamento: r.departamento },
    });
  return c;
}

export default function Reps() {
  const { perfil, perfiles, puede } = useSession();
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [error, setError] = useState("");

  const cargarResumen = () =>
    supabase.rpc("reps_resumen").then(({ data, error }) => {
      if (error) setError(/reps_resumen|schema cache/.test(error.message) ? "Falta ejecutar en Supabase la migración 20270115000000_reps.sql." : errorText(error));
      else setResumen(data as Resumen);
    });
  type Carga = { cargado_en: string; informe: InformeCalidad };
  const [ultima, setUltima] = useState<Carga | null>(null);
  const cargarUltima = () =>
    supabase.from("reps_cargas").select("cargado_en,informe").order("id", { ascending: false }).limit(1)
      .then(({ data }) => setUltima((data?.[0] as Carga | undefined) ?? null));
  useEffect(() => { cargarResumen(); cargarUltima(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs"><Link to="/entidades">Entidades</Link></div>
          <h1>REPS: prestadores de salud</h1>
          <p className="sub">
            Complete camas, sedes, complejidad y gerente de sus entidades con el registro oficial del Ministerio de Salud, y encuentre las clínicas y
            hospitales que aún no están en el CRM.
          </p>
        </div>
      </div>
      <ErrorBox error={error} />
      {resumen && (
        <div className="kpis">
          <div className="kpi"><span>Prestadores cargados</span><b>{resumen.prestadores.toLocaleString("es-CO")}</b><small>{resumen.con_camas.toLocaleString("es-CO")} con camas</small></div>
          <div className="kpi" style={{ borderTopColor: "var(--m-fact)" }}><span>Fecha de corte del REPS</span><b style={{ fontSize: "1.1rem" }}>{resumen.corte ? fecha(resumen.corte) : "—"}</b><small>{resumen.cargado_en ? `Cargado el ${fechaHora(resumen.cargado_en)}` : "Aún no se ha cargado"}</small></div>
        </div>
      )}
      <div className="stack" style={{ marginTop: 16 }}>
        {resumen && puede("importar") && <Cargar onListo={() => { cargarResumen(); cargarUltima(); }} vacio={!resumen.prestadores} />}
        {ultima && (
          <details className="panel-detalle">
            <summary>Calidad de la última carga ({fechaHora(ultima.cargado_en)}) <Ayuda id="reps.calidad" /></summary>
            <Informe informe={ultima.informe} />
          </details>
        )}
        {!!resumen?.prestadores && (
          <>
            <Completar />
            <Prospectar yo={perfil!.id} perfiles={perfiles.filter((p) => p.activo)} puedeAsignar={puede("reasignar")} />
          </>
        )}
        {resumen && !resumen.prestadores && !puede("importar") && (
          <Panel titulo="Aún no hay datos del REPS">
            <p className="note">Pídale al administrador que cargue los archivos del REPS en esta página.</p>
          </Panel>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// 1. Cargar los archivos del REPS (permiso «importar»)
// ---------------------------------------------------------------------------
function Cargar({ onListo, vacio }: { onListo: () => void; vacio: boolean }) {
  const [archivos, setArchivos] = useState<ArchivoLeido[]>([]);
  const [tablas, setTablas] = useState<{ tipo: TipoArchivo; datos: Tabla }[]>([]);
  const [soloIPS, setSoloIPS] = useState(true);
  const [reemplazar, setReemplazar] = useState(false);
  const [leyendo, setLeyendo] = useState(false);
  const [guardando, setGuardando] = useState("");
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [abierto, setAbierto] = useState(vacio);

  const resultado = useMemo(() => (tablas.some((t) => t.tipo === "prestadores") ? resumir(tablas, { soloIPS }) : null), [tablas, soloIPS]);

  const leer = async (lista: FileList) => {
    setError("");
    setOk("");
    setLeyendo(true);
    const leidos: ArchivoLeido[] = [];
    const nuevas: { tipo: TipoArchivo; datos: Tabla }[] = [];
    for (const f of [...lista]) {
      if (f.size > MAX_MB * 1024 * 1024) {
        leidos.push({ nombre: f.name, tipo: null, filas: 0, error: `pesa más de ${MAX_MB} MB; descárguelo por departamento` });
        continue;
      }
      try {
        const datos = await leerArchivo(f);
        const tipo = tipoDeTabla(datos);
        leidos.push({ nombre: f.name, tipo, filas: Math.max(0, datos.length - 1), error: tipo ? undefined : "no encontré la columna «código de habilitación»" });
        if (tipo) nuevas.push({ tipo, datos });
      } catch (e) {
        leidos.push({ nombre: f.name, tipo: null, filas: 0, error: errorText(e) });
      }
    }
    setArchivos(leidos);
    setTablas(nuevas);
    setLeyendo(false);
  };

  const guardar = async () => {
    if (!resultado?.prestadores.length) return;
    setError("");
    const carga = crypto.randomUUID();
    const filas = resultado.prestadores.map((p) => ({ ...p, carga }));
    try {
      for (let i = 0; i < filas.length; i += 500) {
        setGuardando(`Guardando ${Math.min(i + 500, filas.length).toLocaleString("es-CO")} de ${filas.length.toLocaleString("es-CO")}…`);
        const { error } = await supabase.from("reps_prestadores").upsert(filas.slice(i, i + 500), { onConflict: "codigo_habilitacion" });
        if (error) throw error;
      }
      let quitados = 0;
      if (reemplazar) {
        setGuardando("Quitando los que ya no están en el REPS…");
        const { data, error } = await supabase.rpc("reps_quitar_antiguos", { p_carga: carga });
        if (error) throw error;
        quitados = Number(data) || 0;
      }
      await supabase.rpc("reps_registrar_carga", { p_informe: resultado.informe }); // el informe es un extra: si falla, la carga ya quedó
      setOk(`Listo: ${filas.length.toLocaleString("es-CO")} prestadores guardados${quitados ? ` y ${quitados.toLocaleString("es-CO")} quitados porque ya no aparecen` : ""}.`);
      setTablas([]);
      setArchivos([]);
      onListo();
    } catch (e) {
      setError("No se terminó de guardar: " + errorText(e) + ". Puede volver a intentarlo; lo ya guardado se actualiza, no se duplica.");
    } finally {
      setGuardando("");
    }
  };

  if (!abierto)
    return (
      <div className="actions">
        <button type="button" onClick={() => setAbierto(true)}>Actualizar los datos del REPS</button>
      </div>
    );

  return (
    <Panel titulo="Cargar los archivos del REPS" color="teal">
      <ol className="note" style={{ margin: "0 0 10px", paddingLeft: 18, lineHeight: 1.6 }}>
        <li>
          Entre al portal del REPS del Ministerio de Salud (
          <a href="https://prestadores.minsalud.gov.co/habilitacion/" target="_blank" rel="noreferrer">prestadores.minsalud.gov.co/habilitacion</a>) y, en las
          consultas de prestadores, descargue el listado de <b>Prestadores</b>. Para tener camas y complejidad descargue también <b>Capacidad instalada</b> y{" "}
          <b>Servicios</b>. Puede bajar todo el país o solo los departamentos donde vende.
        </li>
        <li>Elija los archivos aquí, todos a la vez. Sirven en .xlsx, .csv o el .xls que entrega el portal.</li>
        <li>Revise el resumen y guarde. Nada se guarda antes.</li>
      </ol>
      <label>
        Archivos del REPS
        <input type="file" multiple accept=".xlsx,.xls,.csv,.txt,.html" onChange={(e) => e.target.files?.length && leer(e.target.files)} />
      </label>
      {leyendo && <div className="okbox" style={{ marginTop: 8 }}>Leyendo los archivos… los grandes pueden tardar un minuto.</div>}
      {archivos.length > 0 && (
        <ul className="note" style={{ margin: "10px 0", paddingLeft: 18 }}>
          {archivos.map((a) => (
            <li key={a.nombre}>
              <b>{a.nombre}</b>: {a.error ? <span style={{ color: "var(--bad)" }}>{a.error}</span> : `${TIPOS[a.tipo!]}, ${a.filas.toLocaleString("es-CO")} filas`}
            </li>
          ))}
        </ul>
      )}
      {tablas.length > 0 && !resultado && <div className="warnbox">Falta el archivo de Prestadores: es el que trae el nombre, el NIT y el municipio de cada uno.</div>}
      {resultado && (
        <>
          <div className="okbox" style={{ margin: "8px 0" }}>
            {resultado.prestadores.length.toLocaleString("es-CO")} prestadores listos para guardar, {resultado.conCamas.toLocaleString("es-CO")} con camas.
            Revise el informe de calidad antes de guardar. <Ayuda id="reps.calidad" />
          </div>
          <Informe informe={resultado.informe} conCapacidad={tablas.some((t) => t.tipo === "capacidad")} />
          <div className="row" style={{ gap: 16 }}>
            <label className="check">
              <input type="checkbox" checked={soloIPS} onChange={(e) => setSoloIPS(e.target.checked)} />
              Solo instituciones (IPS y ESE), sin profesionales independientes ni transporte
            </label>
            <label className="check">
              <input type="checkbox" checked={reemplazar} onChange={(e) => setReemplazar(e.target.checked)} />
              Quitar los prestadores que no vienen en estos archivos (úselo solo si cargó el país completo)
            </label>
          </div>
          <div className="actions" style={{ marginTop: 10 }}>
            <button type="button" className="primary" disabled={!!guardando || !resultado.prestadores.length} onClick={guardar}>
              {guardando || `Guardar ${resultado.prestadores.length.toLocaleString("es-CO")} prestadores`}
            </button>
          </div>
        </>
      )}
      <ErrorBox error={error} />
      {ok && <div className="okbox" style={{ marginTop: 8 }}>{ok}</div>}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// 2. Completar las entidades del CRM con el REPS
// ---------------------------------------------------------------------------
function Completar() {
  const [lista, setLista] = useState<Coincidencia[] | null>(null);
  const [elegidas, setElegidas] = useState<Set<string>>(new Set());
  const [reemplazar, setReemplazar] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const [guardando, setGuardando] = useState("");
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");

  const aplicables = (c: Coincidencia) => c.cambios.filter((x) => x.vacio || reemplazar);
  const conAlgo = (c: Coincidencia) => aplicables(c).length > 0 || c.gerente || !c.e.reps_codigo;

  const buscar = async () => {
    setBuscando(true);
    setError("");
    setOk("");
    try {
      const [{ data: coinc, error: e1 }, entidades] = await Promise.all([
        supabase.rpc("reps_coincidencias"),
        todas<EntidadCRM>((a, b) => supabase.from("entidades").select(CAMPOS_ENTIDAD).order("id").range(a, b)),
      ]);
      if (e1) throw e1;
      const porId = new Map(entidades.map((e) => [e.id, e]));
      const out: Coincidencia[] = [];
      for (const { entidad_id, reps } of (coinc ?? []) as { entidad_id: string; reps: Prestador }[]) {
        const e = porId.get(entidad_id);
        if (!e) continue;
        out.push({ e, r: reps, por: e.reps_codigo === reps.codigo_habilitacion ? "codigo" : "nit", cambios: cambiosDe(e, reps), gerente: !!reps.gerente && !e.contactos.some((c) => c.es_gerente) });
      }
      // Sin NIT ni código: se busca por nombre parecido en el mismo municipio.
      const conCoincidencia = new Set(out.map((x) => x.e.id));
      const sueltas = entidades.filter((e) => !conCoincidencia.has(e.id) && !e.nit && !e.reps_codigo && e.municipio_codigo);
      const munis = [...new Set(sueltas.map((e) => e.municipio_codigo!))];
      const candidatos: Prestador[] = [];
      for (let i = 0; i < munis.length; i += 100) {
        const { data, error } = await supabase.from("reps_prestadores").select("*").in("municipio_codigo", munis.slice(i, i + 100)).limit(5000);
        if (error) throw error;
        candidatos.push(...((data ?? []) as Prestador[]));
      }
      const yaVinculados = new Set(entidades.map((e) => e.reps_codigo).filter(Boolean));
      const porMuni = new Map<string, (Prestador & { id: string })[]>();
      for (const r of candidatos) {
        if (yaVinculados.has(r.codigo_habilitacion)) continue;
        const l = porMuni.get(r.municipio_codigo!) ?? [];
        l.push({ ...r, id: r.codigo_habilitacion });
        porMuni.set(r.municipio_codigo!, l);
      }
      for (const e of sueltas) {
        const r = masParecida(e.nombre, e.municipio_codigo, porMuni.get(e.municipio_codigo!) ?? []);
        if (r) out.push({ e, r, por: "nombre", cambios: cambiosDe(e, r), gerente: !!r.gerente && !e.contactos.some((c) => c.es_gerente) });
      }
      out.sort((a, b) => (a.por === "nombre" ? 1 : 0) - (b.por === "nombre" ? 1 : 0) || a.e.nombre.localeCompare(b.e.nombre, "es"));
      setLista(out);
      // Por defecto se marcan las seguras (mismo NIT o código); las de nombre parecido se revisan una por una.
      setElegidas(new Set(out.filter((c) => c.por !== "nombre").map((c) => c.e.id)));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBuscando(false);
    }
  };

  const visibles = (lista ?? []).filter(conAlgo);
  const pagC = usePaginacion(visibles);

  const aplicar = async () => {
    const sel = visibles.filter((c) => elegidas.has(c.e.id));
    if (!sel.length) return;
    setError("");
    let hechas = 0;
    let gerentes = 0;
    const fallas: string[] = [];
    for (const c of sel) {
      setGuardando(`Actualizando ${hechas + 1} de ${sel.length}…`);
      const patch: Record<string, unknown> = { reps_codigo: c.r.codigo_habilitacion, reps_revisado: new Date().toISOString() };
      for (const x of aplicables(c)) Object.assign(patch, x.valor);
      const { error } = await supabase.from("entidades").update(patch).eq("id", c.e.id);
      if (error) { fallas.push(`${c.e.nombre}: ${errorText(error)}`); continue; }
      if (c.gerente) {
        const { error: eg } = await supabase.from("contactos").insert({
          entidad_id: c.e.id,
          nombre: nombrePresentable(c.r.gerente).slice(0, 150),
          cargo: "Gerente",
          correo: c.r.correo,
          telefono: telefonoNormalizado(c.r.telefono) ?? "",
          rol_compra: "gerente",
          es_gerente: true,
        });
        if (eg) fallas.push(`${c.e.nombre} (gerente): ${errorText(eg)}`);
        else gerentes++;
      }
      hechas++;
    }
    setGuardando("");
    setOk(`Listo: ${hechas} entidades actualizadas${gerentes ? ` y ${gerentes} gerentes agregados` : ""}.`);
    if (fallas.length) setError("No se pudieron actualizar: " + fallas.join(" · "));
    await buscar();
  };

  return (
    <Panel titulo="Completar mis entidades con el REPS" color="rad">
      <p className="note" style={{ marginTop: 0 }}>
        Busca cada entidad del CRM en el REPS por su NIT (o por nombre parecido en el mismo municipio si no tiene NIT) y propone los datos que le faltan.
        No cambia nada hasta que usted lo aplique.
      </p>
      <div className="actions" style={{ margin: "10px 0" }}>
        <button type="button" className={lista ? "" : "primary"} disabled={buscando} onClick={buscar}>{buscando ? "Buscando…" : lista ? "Buscar de nuevo" : "Buscar mis entidades en el REPS"}</button>
        {lista && (
          <label className="check">
            <input type="checkbox" checked={reemplazar} onChange={(e) => setReemplazar(e.target.checked)} />
            Reemplazar también los datos que ya tienen otro valor (tipo, complejidad, camas, sedes)
          </label>
        )}
      </div>
      <ErrorBox error={error} />
      {ok && <div className="okbox">{ok}</div>}
      {lista && !visibles.length && <p className="empty">No hay nada por completar: sus entidades ya tienen los datos del REPS.</p>}
      {visibles.length > 0 && (
        <>
          <div className="tablebox">
            <table style={{ minWidth: 720 }}>
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Marcar todas"
                      checked={visibles.every((c) => elegidas.has(c.e.id))}
                      onChange={(e) => setElegidas(new Set(e.target.checked ? visibles.map((c) => c.e.id) : []))}
                    />
                  </th>
                  <th>Entidad en el CRM</th>
                  <th>En el REPS</th>
                  <th>Qué se completa</th>
                </tr>
              </thead>
              <tbody>
                {pagC.filas.map((c) => {
                  const cambios = aplicables(c);
                  return (
                    <tr key={c.e.id}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Actualizar ${c.e.nombre}`}
                          checked={elegidas.has(c.e.id)}
                          onChange={(ev) => {
                            const s = new Set(elegidas);
                            if (ev.target.checked) s.add(c.e.id);
                            else s.delete(c.e.id);
                            setElegidas(s);
                          }}
                        />
                      </td>
                      <td><Link to={`/entidades/${c.e.id}`} target="_blank">{c.e.nombre}</Link><div className="note">{ubicacion(c.e.ciudad, c.e.departamento)}</div></td>
                      <td>
                        {c.r.nombre}
                        <div className="note">
                          Código {c.r.codigo_habilitacion} · {c.por === "nombre" ? <b style={{ color: "var(--warn)" }}>nombre parecido, revise</b> : c.por === "nit" ? "mismo NIT" : "vinculada"}
                        </div>
                      </td>
                      <td style={{ fontSize: ".85rem" }}>
                        {cambios.map((x) => (
                          <div key={x.campo}>
                            {x.etiqueta}: {x.antes ? <><s style={{ color: "var(--muted)" }}>{x.antes}</s> → </> : null}<b>{x.despues}</b>
                          </div>
                        ))}
                        {c.gerente && <div>Gerente: <b>{nombrePresentable(c.r.gerente)}</b></div>}
                        {!cambios.length && !c.gerente && <span className="note">Solo se vincula con el REPS</span>}
                        {!reemplazar && c.cambios.some((x) => !x.vacio) && (
                          <div className="note">Y {c.cambios.filter((x) => !x.vacio).length} dato(s) distinto(s) que no se cambian</div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {pagC.control}
          </div>
          <div className="actions" style={{ marginTop: 10 }}>
            <button type="button" className="primary" disabled={!!guardando || !visibles.some((c) => elegidas.has(c.e.id))} onClick={aplicar}>
              {guardando || `Actualizar ${visibles.filter((c) => elegidas.has(c.e.id)).length} entidades`}
            </button>
          </div>
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// 3. Prospectar: prestadores que todavía no están en el CRM
// ---------------------------------------------------------------------------
/** Prestador depurado: uno por NIT, con los otros códigos del mismo NIT y la entidad parecida que ya existe. */
type Fila = Prestador & {
  otros_codigos: { codigo: string; nombre: string; municipio: string; camas: number | null }[];
  camas_total: number | null;
  parecida: { id: string; nombre: string } | null;
};
type EntidadMuni = { id: string; nombre: string; municipio_codigo: string | null; ciudad: string; nit: string };

function Prospectar({ yo, perfiles, puedeAsignar }: { yo: string; perfiles: { id: string; nombre: string; correo: string }[]; puedeAsignar: boolean }) {
  const [depto, setDepto] = useState("");
  const [muni, setMuni] = useState("");
  const [naturaleza, setNaturaleza] = useState("");
  const [complejidad, setComplejidad] = useState("");
  const [minCamas, setMinCamas] = useState("");
  const [texto, setTexto] = useState("");
  const [conCamas, setConCamas] = useState(true);
  const [lista, setLista] = useState<Fila[] | null>(null);
  const pagP = usePaginacion(lista ?? []);
  const [excluyendo, setExcluyendo] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [errorExcluir, setErrorExcluir] = useState("");
  const [version, setVersion] = useState(0);
  const { puede } = useSession();
  const [elegidos, setElegidos] = useState<Set<string>>(new Set());
  const [responsable, setResponsable] = useState(yo);
  const [buscando, setBuscando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");
  const [creadas, setCreadas] = useState<{ id: string; nombre: string }[]>([]);
  const LIMITE = 200;

  const buscar = async () => {
    setBuscando(true);
    setError("");
    const { data, error } = await supabase.rpc("reps_prospectos_depurados", {
      p_departamento: depto || null,
      p_municipio: muni || null,
      p_min_camas: minCamas ? Math.max(Number(minCamas), conCamas ? 1 : 0) : conCamas ? 1 : null,
      p_naturaleza: naturaleza || null,
      p_complejidad: complejidad || null,
      p_buscar: texto.trim() || null,
      p_limite: LIMITE,
    });
    if (error) {
      setBuscando(false);
      return setError(errorText(error));
    }
    const filas = (data ?? []) as Fila[];
    // La base compara el nombre clave exacto; aquí además se buscan nombres parecidos (mismo criterio de «Duplicados»).
    try {
      const munis = [...new Set(filas.map((f) => f.municipio_codigo).filter(Boolean))] as string[];
      const entidades: EntidadMuni[] = [];
      for (let i = 0; i < munis.length; i += 100) {
        const r = await supabase.from("entidades").select("id,nombre,municipio_codigo,ciudad,nit").in("municipio_codigo", munis.slice(i, i + 100)).limit(5000);
        if (r.error) throw r.error;
        entidades.push(...((r.data ?? []) as EntidadMuni[]));
      }
      for (const f of filas) {
        if (f.parecida) continue;
        const e = masParecida(f.nombre, f.municipio_codigo, entidades.filter((x) => !x.nit || !f.nit_base));
        if (e) f.parecida = { id: e.id, nombre: e.nombre };
      }
    } catch (e) {
      setError("No se pudo revisar si hay entidades parecidas: " + errorText(e));
    }
    setBuscando(false);
    setLista(filas);
    setElegidos(new Set());
  };

  const excluir = async () => {
    setErrorExcluir("");
    const { error } = await supabase.rpc("reps_excluir", { p_codigos: [...elegidos], p_motivo: motivo });
    if (error) return setErrorExcluir(errorText(error));
    setLista((l) => (l ?? []).filter((p) => !elegidos.has(p.codigo_habilitacion)));
    setElegidos(new Set());
    setExcluyendo(false);
    setMotivo("");
    setVersion((v) => v + 1);
  };

  const crear = async () => {
    const sel = (lista ?? []).filter((p) => elegidos.has(p.codigo_habilitacion));
    if (!sel.length) return;
    setGuardando(true);
    setError("");
    try {
      const ahora = new Date().toISOString();
      const { data, error } = await supabase
        .from("entidades")
        .insert(
          sel.map((p) => ({
            nombre: nombrePresentable(p.nombre).slice(0, 200),
            nit: nitDe(p),
            tipo: p.es_ese || p.naturaleza === "publica" ? "ese" : "privada",
            complejidad: complejidadPara(p),
            ciudad: p.municipio,
            departamento: p.departamento,
            municipio_codigo: p.municipio_codigo,
            sedes: p.sedes ?? 1,
            camas: p.camas,
            origen: "prospeccion",
            responsable_id: puedeAsignar ? responsable : yo,
            reps_codigo: p.codigo_habilitacion,
            reps_revisado: ahora,
            notas: [
              `Creada desde el REPS (código ${p.codigo_habilitacion}).`,
              p.razon_social && p.razon_social !== p.nombre ? `Razón social: ${p.razon_social}.` : "",
              p.direccion ? `Dirección: ${p.direccion}.` : "",
              p.telefono ? `Teléfono: ${p.telefono}.` : "",
              p.correo ? `Correo: ${p.correo}.` : "",
              p.servicios_clave.length ? `Servicios: ${p.servicios_clave.join(", ")}.` : "",
            ].filter(Boolean).join("\n"),
          })),
        )
        .select("id,nombre,reps_codigo");
      if (error) throw error;
      const nuevas = (data ?? []) as { id: string; nombre: string; reps_codigo: string }[];
      const porCodigo = new Map(sel.map((p) => [p.codigo_habilitacion, p]));
      const gerentes = nuevas
        .map((e) => ({ e, p: porCodigo.get(e.reps_codigo)! }))
        .filter(({ p }) => p?.gerente)
        .map(({ e, p }) => ({
          entidad_id: e.id,
          nombre: nombrePresentable(p.gerente).slice(0, 150),
          cargo: "Gerente",
          correo: p.correo,
          telefono: telefonoNormalizado(p.telefono) ?? "",
          rol_compra: "gerente",
          es_gerente: true,
        }));
      if (gerentes.length) {
        const { error: eg } = await supabase.from("contactos").insert(gerentes);
        if (eg) throw eg;
      }
      setCreadas(nuevas);
      setLista((l) => (l ?? []).filter((p) => !elegidos.has(p.codigo_habilitacion)));
      setElegidos(new Set());
    } catch (e) {
      setError("No se crearon: " + errorText(e));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Panel titulo="Prospectar: clínicas y hospitales que no están en el CRM" color="adm">
      <div className="toolbar">
        <label>
          Departamento
          <select value={depto} onChange={(e) => { setDepto(e.target.value); setMuni(""); }}>
            <option value="">Todos</option>
            {DEPARTAMENTOS.map((d) => <option key={d.codigo} value={d.codigo}>{d.nombre}</option>)}
          </select>
        </label>
        <label>
          Municipio
          <select value={muni} onChange={(e) => setMuni(e.target.value)} disabled={!depto}>
            <option value="">Todos</option>
            {depto && municipiosDe(depto).map((m) => <option key={m.codigo} value={m.codigo}>{m.nombre}</option>)}
          </select>
        </label>
        <label>
          Naturaleza
          <select value={naturaleza} onChange={(e) => setNaturaleza(e.target.value)}>
            <option value="">Todas</option>
            {Object.entries(NATURALEZAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label>
          Complejidad
          <select value={complejidad} onChange={(e) => setComplejidad(e.target.value)}>
            <option value="">Todas</option>
            <option>Baja</option><option>Mediana</option><option>Alta</option>
          </select>
        </label>
        <label style={{ maxWidth: 120 }}>
          Mínimo de camas
          <input inputMode="numeric" value={minCamas} onChange={(e) => setMinCamas(e.target.value.replace(/\D/g, ""))} placeholder="Ej. 20" />
        </label>
        <label className="check" style={{ alignSelf: "end" }}>
          <input type="checkbox" checked={conCamas} onChange={(e) => setConCamas(e.target.checked)} />
          Solo con camas <Ayuda id="reps.con_camas" />
        </label>
        <label className="search grow">
          Nombre o NIT
          <input value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => e.key === "Enter" && buscar()} />
        </label>
        <button type="button" className="primary" disabled={buscando} onClick={buscar}>{buscando ? "Buscando…" : "Buscar"}</button>
      </div>
      <ErrorBox error={error} />
      {creadas.length > 0 && (
        <div className="okbox" style={{ marginTop: 10 }}>
          Se crearon {creadas.length} entidades como prospectos{creadas.length <= 5 ? <>: {creadas.map((e, i) => <span key={e.id}>{i ? ", " : ""}<Link to={`/entidades/${e.id}`}>{e.nombre}</Link></span>)}</> : ""}.
          Ya aparecen en Entidades y en el plan de <Link to="/visitas">Visitas</Link>; abra cada una para crear la oportunidad.
        </div>
      )}
      {lista && !lista.length && <p className="empty">No hay prestadores con esos filtros que no estén ya en el CRM.</p>}
      {lista && lista.length > 0 && (
        <>
          <p className="note" style={{ margin: "10px 0 6px" }}>
            {lista.length === LIMITE ? `Las ${LIMITE} de más camas. Afine los filtros para ver otras.` : `${lista.length} prestadores, de más a menos camas.`}
          </p>
          <div className="tablebox">
            <table style={{ minWidth: 820 }}>
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Marcar todos"
                      checked={lista.every((p) => p.parecida || elegidos.has(p.codigo_habilitacion))}
                      onChange={(e) => setElegidos(new Set(e.target.checked ? lista.filter((p) => !p.parecida).map((p) => p.codigo_habilitacion) : []))}
                    />
                  </th>
                  <th>Prestador</th>
                  <th>Municipio</th>
                  <th>Naturaleza</th>
                  <th style={{ textAlign: "right" }}>Camas</th>
                  <th>Complejidad</th>
                  <th>Servicios</th>
                  <th>Gerente</th>
                </tr>
              </thead>
              <tbody>
                {pagP.filas.map((p) => (
                  <tr key={p.codigo_habilitacion} className={p.parecida ? "reps-aviso" : ""}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Elegir ${p.nombre}`}
                        checked={elegidos.has(p.codigo_habilitacion)}
                        onChange={(ev) => {
                          const s = new Set(elegidos);
                          if (ev.target.checked) s.add(p.codigo_habilitacion);
                          else s.delete(p.codigo_habilitacion);
                          setElegidos(s);
                        }}
                      />
                    </td>
                    <td>
                      <b>{nombrePresentable(p.nombre)}</b>
                      <div className="note">{p.nit_base ? `NIT ${nitDe(p)}` : "Sin NIT"}{p.telefono ? ` · ${p.telefono}` : ""}</div>
                      {p.otros_codigos.length > 0 && (
                        <div className="note" title={p.otros_codigos.map((o) => `${o.codigo} ${o.nombre} (${o.municipio}${o.camas ? `, ${o.camas} camas` : ""})`).join("\n")}>
                          Mismo NIT que {p.otros_codigos.length} código(s) más: se crea una sola entidad <Ayuda id="reps.mismo_nit" />
                        </div>
                      )}
                      {p.parecida && (
                        <div className="reps-parecida">
                          ⚠ ¿Ya está en el CRM como <Link to={`/entidades/${p.parecida.id}`}>{p.parecida.nombre}</Link>? <Ayuda id="reps.parecida" />
                        </div>
                      )}
                    </td>
                    <td>{ubicacion(p.municipio, p.departamento)}</td>
                    <td>{p.es_ese ? "ESE" : p.naturaleza ? NATURALEZAS[p.naturaleza] : "—"}</td>
                    <td className="money" style={{ textAlign: "right" }}>
                      {p.camas_total ?? p.camas ?? "—"}
                      {!!p.camas_uci && <div className="note">{p.camas_uci} UCI</div>}
                      {p.otros_codigos.length > 0 && p.camas_total !== p.camas && <div className="note">todo el NIT</div>}
                    </td>
                    <td>{p.complejidad || "—"}</td>
                    <td style={{ fontSize: ".8rem" }}>{p.servicios_clave.join(", ") || (p.servicios ? `${p.servicios} servicios` : "—")}</td>
                    <td style={{ fontSize: ".85rem" }}>{p.gerente ? nombrePresentable(p.gerente) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pagP.control}
          </div>
          <div className="actions" style={{ marginTop: 10 }}>
            {puedeAsignar && (
              <label>
                Responsable
                <select value={responsable} onChange={(e) => setResponsable(e.target.value)}>
                  {perfiles.map((p) => <option key={p.id} value={p.id}>{p.nombre || p.correo}</option>)}
                </select>
              </label>
            )}
            <button type="button" className="primary" disabled={guardando || !elegidos.size} onClick={crear}>
              {guardando ? "Creando…" : `Crear ${elegidos.size || ""} en el CRM como prospectos`}
            </button>
            <button type="button" disabled={!elegidos.size} onClick={() => setExcluyendo(true)}>
              Excluir {elegidos.size || ""}
            </button>
            <Ayuda id="reps.excluir" />
          </div>
        </>
      )}
      <Excluidos version={version} puedeRestaurar={puede("importar")} />
      <Modal titulo="Excluir del REPS" abierto={excluyendo} onCerrar={() => setExcluyendo(false)} onEnviar={excluir} textoEnviar={`Excluir ${elegidos.size}`} error={errorExcluir}>
        <p className="note">
          No volverán a salir aquí ni en el agente comercial, aunque se cargue el REPS otra vez. Si tienen NIT, se excluyen también sus otros códigos.
          Quien carga el REPS puede restaurarlos.
        </p>
        <label>
          Motivo
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={300} required minLength={3} placeholder="Ej. Es un consultorio, no una clínica" autoFocus />
        </label>
      </Modal>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Informe de calidad de una carga
// ---------------------------------------------------------------------------
function Informe({ informe: i, conCapacidad = true }: { informe: InformeCalidad; conCapacidad?: boolean }) {
  const n = (x: number | undefined) => (x ?? 0).toLocaleString("es-CO");
  const filas: [string, number | undefined, string, "fuera" | "aviso" | "dato"][] = [
    ["Filas leídas del archivo de Prestadores", i.filas, "", "dato"],
    ["Quedan para guardar", i.prestadores, "Son la copia del REPS; ninguno entra al CRM hasta que alguien lo elija.", "dato"],
    ["No son IPS", i.no_ips, "Profesionales independientes, transporte especial u objeto social diferente: se dejan fuera.", "fuera"],
    ["Cerrados o inactivos", i.inactivos, "Se dejan fuera.", "fuera"],
    ["Sin código de habilitación o sin nombre", i.sin_codigo, "Se dejan fuera.", "fuera"],
    ["Código repetido en varias filas", i.repetidos, "Se guarda una sola vez.", "fuera"],
    ["Correos mal escritos", i.correos_descartados, "No se guardan; el prestador sí.", "fuera"],
    ["Mismo NIT con varios códigos", i.nit_varios_codigos, "Al prospectar salen juntos, como una sola entidad.", "aviso"],
    ["Sin NIT", i.sin_nit, "Se pueden crear, pero revise que no estén ya en el CRM con otro nombre.", "aviso"],
    ["Municipio sin reconocer", i.sin_municipio, "No salen al filtrar por departamento o municipio.", "aviso"],
    ["Sin gerente ni representante legal", i.sin_gerente, "Se crean sin contacto. Si no hay gerente, se usa el representante legal.", "aviso"],
    ["Sin complejidad", i.sin_complejidad, "Se estima por las camas al crear la entidad.", "aviso"],
  ];
  if (conCapacidad)
    filas.push(["IPS sin camas", i.sin_camas, "Casi siempre consultorios, laboratorios u odontología. Al prospectar, «Solo con camas» los deja fuera.", "aviso"]);
  return (
    <div className="tablebox" style={{ margin: "8px 0" }}>
      <table className="reps-informe">
        <tbody>
          {filas.map(([t, v, que, tipo]) => (
            <tr key={t} className={(v ?? 0) > 0 && tipo !== "dato" ? `reps-${tipo}` : ""}>
              <td>{t}</td>
              <td className="money" style={{ textAlign: "right" }}>{n(v)}</td>
              <td className="note">{que}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Excluidos: no vuelven a salir al prospectar ni en el agente comercial
// ---------------------------------------------------------------------------
type Excluido = { codigo: string; nit_base: string; nombre: string; motivo: string; excluido_en: string; excluido_por: string };

function Excluidos({ version, puedeRestaurar }: { version: number; puedeRestaurar: boolean }) {
  const [lista, setLista] = useState<Excluido[] | null>(null);
  const [error, setError] = useState("");
  const cargar = () =>
    supabase.rpc("reps_excluidos_lista").then(({ data, error }) => (error ? setError(errorText(error)) : setLista((data ?? []) as Excluido[])));
  useEffect(() => { cargar(); }, [version]);
  const restaurar = async (c: string) => {
    const { error } = await supabase.rpc("reps_restaurar", { p_codigo: c });
    if (error) return setError(errorText(error));
    cargar();
  };
  const pagE = usePaginacion(lista ?? []);
  if (!lista?.length && !error) return null;
  return (
    <details className="panel-detalle">
      <summary>Excluidos del REPS ({lista?.length ?? 0}) <Ayuda id="reps.excluir" /></summary>
      <ErrorBox error={error} />
      <div className="tablebox">
        <table>
          <thead><tr><th>Prestador</th><th>Motivo</th><th>Quién y cuándo</th>{puedeRestaurar && <th />}</tr></thead>
          <tbody>
            {pagE.filas.map((x) => (
              <tr key={x.codigo}>
                <td><b>{nombrePresentable(x.nombre)}</b><div className="note">Código {x.codigo}{x.nit_base ? ` · NIT ${x.nit_base} (todos sus códigos)` : ""}</div></td>
                <td>{x.motivo}</td>
                <td className="note">{x.excluido_por || "—"} · {fecha(x.excluido_en)}</td>
                {puedeRestaurar && <td><button type="button" onClick={() => restaurar(x.codigo)}>Restaurar</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
        {pagE.control}
      </div>
    </details>
  );
}
