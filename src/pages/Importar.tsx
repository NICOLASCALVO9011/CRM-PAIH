import { useState } from "react";
import { Paginada } from "../components/Paginacion";
import { Link, useNavigate } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { etapa as etapaDe, cop, fecha } from "../lib/format";
import { nitLegible } from "../lib/nit";
import { leerPlantilla, normalizarNombre, type FilaCliente, type Hoja, type Lectura } from "../lib/importar";
import { ubicacion } from "../lib/divipola";
import { ErrorBox, Panel } from "../components/ui";
import { useNombreEmpresa } from "../lib/nombreSistema";
import { buscarTratamiento, nombreConTratamiento, useTratamientos } from "../lib/tratamientos";

// Límites para que un archivo muy grande no bloquee el navegador ni la base de datos.
const MAX_MB = 5;
const MAX_FILAS = 2000;

/** Trae todas las filas de una consulta, de 1.000 en 1.000 (Supabase entrega máximo 1.000 por consulta). */
async function todas<T>(consulta: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const filas: T[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await consulta(desde, desde + 999);
    if (error) throw error;
    filas.push(...(data ?? []));
    if (!data || data.length < 1000 || filas.length >= 20000) return filas;
  }
}

type Resultado = { entidades: number; completadas: number; contactos: number; oportunidades: number; tareas: number; error?: string };

/** Lo que hay en el CRM de una entidad, para completar solo los datos vacíos. */
type Existente = {
  id: string;
  nombre: string;
  nit: string;
  municipio_codigo: string | null;
  ciudad: string;
  camas: number | null;
  sistema_informacion: string;
  sistema_version: string;
  informes_actuales: string;
  informes_vencen: string | null;
  mes_presupuesto: number | null;
  contactos: { id: string; nombre: string; tratamiento?: string; es_gerente: boolean }[];
};

const ETIQUETAS: Record<string, string> = {
  nit: "NIT",
  camas: "camas",
  sistema_informacion: "sistema",
  sistema_version: "versión",
  informes_actuales: "informes actuales",
  informes_vencen: "vencimiento del contrato",
  mes_presupuesto: "mes de presupuesto",
};

/** Campos vacíos en el CRM que el archivo sí trae. Nunca reemplaza un dato que ya existe. */
function camposPorCompletar(
  c: FilaCliente,
  e: Existente | undefined,
): { patch: Record<string, unknown>; gerente: boolean; tratamiento: { id: string; tratamiento: string } | null } {
  const patch: Record<string, unknown> = {};
  if (!e) return { patch, gerente: false, tratamiento: null };
  if (!e.nit && c.nit) patch.nit = c.nit;
  if (e.camas === null && c.camas !== null) patch.camas = c.camas;
  if (!e.sistema_informacion && c.sistemaInformacion) patch.sistema_informacion = c.sistemaInformacion;
  if (!e.sistema_version && c.sistemaVersion) patch.sistema_version = c.sistemaVersion;
  if (!e.informes_actuales && c.informesActuales) patch.informes_actuales = c.informesActuales;
  if (!e.informes_vencen && c.informesVencen) patch.informes_vencen = c.informesVencen;
  if (!e.mes_presupuesto && c.mesPresupuesto) patch.mes_presupuesto = c.mesPresupuesto;
  // Tratamiento del gerente que ya está, si no tiene y el archivo trae el de la misma persona.
  const g = e.contactos.find((x) => x.es_gerente);
  const tratamiento =
    g && !g.tratamiento && c.gerente?.tratamiento && normalizarNombre(g.nombre) === normalizarNombre(c.gerente.nombre) ? { id: g.id, tratamiento: c.gerente.tratamiento } : null;
  return { patch, gerente: !!c.gerente && !g, tratamiento };
}

export default function Importar() {
  const empresa = useNombreEmpresa();
  const { perfil, perfiles, puedeAprobar } = useSession();
  const tratamientos = useTratamientos();
  const nav = useNavigate();
  const [archivo, setArchivo] = useState("");
  const [lectura, setLectura] = useState<Lectura | null>(null);
  const [error, setError] = useState("");
  const [leyendo, setLeyendo] = useState(false);
  const [guardando, setGuardando] = useState("");
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [existentes, setExistentes] = useState<Map<string, Existente>>(new Map());
  const [completar, setCompletar] = useState(true);
  const [crearIgual, setCrearIgual] = useState<Set<number>>(new Set());

  const leer = async (f: File) => {
    setError("");
    setLectura(null);
    setResultado(null);
    setArchivo(f.name);
    if (!/\.xlsx$/i.test(f.name)) return setError("El archivo debe ser de Excel (.xlsx). Si lo tiene en .xls o .csv, ábralo en Excel y guárdelo como .xlsx.");
    if (f.size > MAX_MB * 1024 * 1024) return setError(`El archivo pesa más de ${MAX_MB} MB. Use la plantilla sin imágenes ni hojas adicionales.`);
    setLeyendo(true);
    try {
      const { default: readXlsxFile } = await import("read-excel-file/browser");
      const hojas = (await readXlsxFile(f)) as unknown as Hoja[];
      const filas = hojas.reduce((n, h) => n + (h.data?.length ?? 0), 0);
      if (filas > MAX_FILAS) throw new Error(`El archivo tiene ${filas} filas. Cárguelo en partes de máximo ${MAX_FILAS} filas.`);
      const ex = await todas<Existente>((a, b) =>
        supabase
          .from("entidades")
          .select("id,nombre,nit,municipio_codigo,ciudad,camas,sistema_informacion,sistema_version,informes_actuales,informes_vencen,mes_presupuesto,contactos(id,nombre,tratamiento,es_gerente)")
          .order("id")
          .range(a, b),
      );
      setExistentes(new Map(ex.map((e) => [e.id, e])));
      setCrearIgual(new Set());
      setLectura(
        leerPlantilla(hojas, {
          perfiles: perfiles.map((p) => ({ id: p.id, correo: p.correo })),
          yo: perfil!.id,
          puedeAsignar: puedeAprobar,
          existentes: ex,
          tratamientos,
        }),
      );
    } catch (e) {
      setError("No pude leer el archivo: " + errorText(e));
    } finally {
      setLeyendo(false);
    }
  };

  const parecidas = lectura?.clientes.filter((c) => !c.errores.length && !c.existente && c.parecida) ?? [];
  const validas = lectura?.clientes.filter((c) => !c.errores.length && !c.existente && (!c.parecida || crearIgual.has(c.fila))) ?? [];
  const porCompletar = (lectura?.clientes ?? [])
    .filter((c) => c.existente && !c.errores.length)
    .map((c) => ({ c, ...camposPorCompletar(c, existentes.get(c.existenteId ?? "")) }))
    .filter((x) => Object.keys(x.patch).length || x.gerente || x.tratamiento);
  const conError = lectura?.clientes.filter((c) => c.errores.length && !c.existente) ?? [];
  const omitidas = lectura?.clientes.filter((c) => c.existente) ?? [];
  const contactosValidos = lectura?.contactos.filter((c) => !c.errores.length) ?? [];
  const contactosError = lectura?.contactos.filter((c) => c.errores.length) ?? [];

  const guardar = async () => {
    if (!lectura || (!validas.length && !contactosValidos.length && !(completar && porCompletar.length))) return;
    const r: Resultado = { entidades: 0, completadas: 0, contactos: 0, oportunidades: 0, tareas: 0 };
    try {
      // 1. Entidades
      setGuardando("Creando entidades…");
      const idPorNombre = new Map<string, string>();
      if (validas.length) {
        const { data, error } = await supabase
          .from("entidades")
          .insert(
            validas.map((c) => ({
              nombre: c.nombre,
              nit: c.nit,
              tipo: c.tipo,
              complejidad: c.complejidad,
              ciudad: c.ciudad,
              departamento: c.departamento,
              municipio_codigo: c.municipioCodigo,
              sedes: c.sedes,
              camas: c.camas,
              origen: c.origen,
              responsable_id: c.responsableId,
              notas: c.notas,
              sistema_informacion: c.sistemaInformacion,
              sistema_version: c.sistemaVersion,
              informes_actuales: c.informesActuales,
              informes_vencen: c.informesVencen,
              mes_presupuesto: c.mesPresupuesto,
            })),
          )
          .select("id,nombre");
        if (error) throw error;
        for (const e of data as { id: string; nombre: string }[]) idPorNombre.set(normalizarNombre(e.nombre), e.id);
        r.entidades = data.length;
      }
      // Entidades que ya estaban: se completan los datos vacíos (nunca se reemplaza uno que exista).
      if (completar && porCompletar.length) {
        setGuardando("Completando las que ya estaban…");
        for (const x of porCompletar) {
          if (Object.keys(x.patch).length) {
            const { error } = await supabase.from("entidades").update(x.patch).eq("id", x.c.existenteId!);
            if (error) throw error;
          }
          if (x.tratamiento) {
            const { error } = await supabase.from("contactos").update({ tratamiento: x.tratamiento.tratamiento }).eq("id", x.tratamiento.id).eq("tratamiento", "");
            if (error) throw error;
          }
          r.completadas++;
        }
      }
      // Entidades que ya estaban, para los contactos adicionales
      const faltan = contactosValidos.filter((c) => !idPorNombre.has(normalizarNombre(c.entidad)));
      if (faltan.length) {
        const data = await todas<{ id: string; nombre: string }>((a, b) => supabase.from("entidades").select("id,nombre").order("id").range(a, b));
        for (const e of data) {
          const k = normalizarNombre(e.nombre);
          if (!idPorNombre.has(k)) idPorNombre.set(k, e.id);
        }
      }
      const id = (nombre: string) => idPorNombre.get(normalizarNombre(nombre));

      // 2. Contactos: gerentes y otros contactos
      setGuardando("Agregando contactos…");
      const gerentesNuevos = completar
        ? porCompletar.filter((x) => x.gerente).map((x) => ({
            entidad_id: x.c.existenteId!,
            nombre: x.c.gerente!.nombre,
            tratamiento: x.c.gerente!.tratamiento,
            cargo: x.c.gerente!.cargo,
            correo: x.c.gerente!.correo,
            telefono: x.c.gerente!.telefono,
            rol_compra: "gerente",
            es_gerente: true,
          }))
        : [];
      const contactos = [
        ...gerentesNuevos,
        ...validas.filter((c) => c.gerente && id(c.nombre)).map((c) => ({
          entidad_id: id(c.nombre)!,
          nombre: c.gerente!.nombre,
          tratamiento: c.gerente!.tratamiento,
          cargo: c.gerente!.cargo,
          correo: c.gerente!.correo,
          telefono: c.gerente!.telefono,
          rol_compra: "gerente",
          es_gerente: true,
        })),
        ...contactosValidos.filter((c) => id(c.entidad)).map((c) => ({
          entidad_id: id(c.entidad)!,
          nombre: c.nombre,
          tratamiento: c.tratamiento,
          cargo: c.cargo,
          correo: c.correo,
          telefono: c.telefono,
          rol_compra: c.rol,
          es_gerente: false,
        })),
      ];
      if (contactos.length) {
        const { error } = await supabase.from("contactos").insert(contactos);
        if (error) throw error;
        r.contactos = contactos.length;
      }

      // 3. Oportunidades (una por entidad nueva)
      setGuardando("Creando oportunidades…");
      const opps = validas
        .filter((c) => id(c.nombre))
        .map((c) => ({
          entidad_id: id(c.nombre)!,
          titulo: `Tableros ${empresa}`,
          etapa: c.etapa,
          valor_mensual: c.valorMensual,
          responsable_id: c.responsableId,
          motivo_perdida: c.etapa === "perdida" ? "otro" : "",
        }));
      const oppPorEntidad = new Map<string, string>();
      if (opps.length) {
        const { data, error } = await supabase.from("oportunidades").insert(opps).select("id,entidad_id");
        if (error) throw error;
        for (const o of data as { id: string; entidad_id: string }[]) oppPorEntidad.set(o.entidad_id, o.id);
        r.oportunidades = data.length;
      }

      // 4. Tareas de visita
      setGuardando("Agendando visitas…");
      const tareas = validas
        .filter((c) => c.proximaVisita && id(c.nombre))
        .map((c) => ({
          entidad_id: id(c.nombre)!,
          oportunidad_id: oppPorEntidad.get(id(c.nombre)!) ?? null,
          titulo: c.queHacer ? `Visita: ${c.queHacer}` : `Visitar a ${c.nombre}`,
          tipo: "reunion",
          vence: c.proximaVisita!,
          responsable_id: c.responsableId,
        }));
      if (tareas.length) {
        const { error } = await supabase.from("tareas").insert(tareas);
        if (error) throw error;
        r.tareas = tareas.length;
      }
    } catch (e) {
      r.error = errorText(e);
    }
    setGuardando("");
    setResultado(r);
    setLectura(null);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumbs"><Link to="/entidades">Entidades</Link></div>
          <h1>Importar clientes desde Excel</h1>
          <p className="sub">Cargue su base de clientes con la plantilla. Nada se guarda hasta que revise y confirme.</p>
        </div>
        <a className="btn" href="/plantilla-importar-clientes.xlsx" download>Descargar la plantilla</a>
      </div>

      <Panel titulo="1. Elija el archivo" color="teal">
        <label>
          Archivo de Excel (.xlsx)
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => e.target.files?.[0] && leer(e.target.files[0])} />
        </label>
        <p className="note">
          Use la plantilla: hoja <b>Clientes</b> (una fila por entidad con su gerente) y hoja <b>Otros contactos</b>. El NIT se guarda con el dígito de
          verificación calculado por el algoritmo de la DIAN.
        </p>
        {leyendo && <div className="okbox">Leyendo {archivo}…</div>}
        <ErrorBox error={error} />
      </Panel>

      {resultado && (
        <Panel titulo="Resultado" color={resultado.error ? "fact" : "rad"}>
          {resultado.error ? (
            <div className="error">
              La importación se detuvo: {resultado.error}. Se alcanzaron a crear {resultado.entidades} entidades, completar {resultado.completadas}, {resultado.contactos} contactos,{" "}
              {resultado.oportunidades} oportunidades y {resultado.tareas} visitas. Si vuelve a importar el mismo archivo, las entidades ya creadas se omiten.
            </div>
          ) : (
            <div className="okbox">
              Listo: {resultado.entidades} entidades nuevas{resultado.completadas ? `, ${resultado.completadas} completadas` : ""}, {resultado.contactos} contactos, {resultado.oportunidades} oportunidades y {resultado.tareas} visitas agendadas.
            </div>
          )}
          <div className="actions">
            <button type="button" className="primary" onClick={() => nav("/embudo")}>Ver el embudo</button>
            <button type="button" onClick={() => nav("/tareas")}>Ver las visitas</button>
          </div>
        </Panel>
      )}

      {lectura && (
        <>
          {lectura.erroresGenerales.map((e) => <div key={e} className="error">{e}</div>)}
          <div className="kpis">
            <div className="kpi" style={{ borderTopColor: "var(--m-rad)" }}><span>Entidades por crear</span><b>{validas.length}</b><small>{validas.filter((c) => c.proximaVisita).length} con visita agendada</small></div>
            <div className="kpi" style={{ borderTopColor: conError.length ? "var(--m-glo)" : "var(--line)" }}><span>Filas con errores</span><b>{conError.length}</b><small>No se importan hasta corregirlas</small></div>
            <div className="kpi" style={{ borderTopColor: "var(--m-fact)" }}><span>Ya estaban en el CRM</span><b>{omitidas.length}</b><small>{porCompletar.length ? `${porCompletar.length} con datos para completar` : "No se duplican"}</small></div>
            <div className="kpi"><span>Otros contactos</span><b>{contactosValidos.length}</b><small>{contactosError.length ? `${contactosError.length} con errores` : "Sin errores"}</small></div>
          </div>

          {(conError.length > 0 || contactosError.length > 0) && (
            <Panel titulo="Corrija estas filas en el Excel" color="fact">
              <p className="note">Puede importar ahora las filas válidas y después volver a subir el archivo corregido: las entidades que ya se crearon se omiten solas.</p>
              <div className="tablebox">
                <table style={{ minWidth: 560 }}>
                  <thead><tr><th>Hoja</th><th>Fila</th><th>Entidad</th><th>Qué corregir</th></tr></thead>
                  <tbody>
                    {conError.map((c) => (
                      <tr key={"c" + c.fila}><td>Clientes</td><td>{c.fila}</td><td>{c.nombre || "—"}</td><td>{c.errores.join(" ")}</td></tr>
                    ))}
                    {contactosError.map((c) => (
                      <tr key={"o" + c.fila}><td>Otros contactos</td><td>{c.fila}</td><td>{c.entidad || "—"}{c.nombre ? ` · ${c.nombre}` : ""}</td><td>{c.errores.join(" ")}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          {parecidas.length > 0 && (
            <Panel titulo={`Posibles duplicados (${parecidas.length})`} color="fact">
              <p className="note" style={{ marginTop: 0 }}>
                Estas filas tienen un nombre muy parecido a una entidad que ya está en el CRM. No se crean a menos que lo marque. Si es la misma, corrija el
                nombre en el Excel para que coincida y así se completan sus datos.
              </p>
              <Paginada filas={parecidas}>
                {(visibles) => (
                  <>
                  <div className="tablebox">
                    <table style={{ minWidth: 560 }}>
                      <thead><tr><th>Fila</th><th>En el archivo</th><th>Ya en el CRM</th><th>¿Crear de todas formas?</th></tr></thead>
                      <tbody>
                        {visibles.map((c) => (
                          <tr key={c.fila}>
                            <td>{c.fila}</td>
                            <td><b>{c.nombre}</b><div className="note">{ubicacion(c.ciudad, c.departamento)}</div></td>
                            <td><Link to={`/entidades/${c.parecida!.id}`} target="_blank">{c.parecida!.nombre}</Link></td>
                            <td>
                              <label className="check">
                                <input
                                  type="checkbox"
                                  checked={crearIgual.has(c.fila)}
                                  onChange={(e) => {
                                    const s = new Set(crearIgual);
                                    if (e.target.checked) s.add(c.fila);
                                    else s.delete(c.fila);
                                    setCrearIgual(s);
                                  }}
                                />
                                Es otra entidad
                              </label>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  </>
                )}
              </Paginada>
            </Panel>
          )}

          {porCompletar.length > 0 && (
            <Panel titulo={`Completar las que ya estaban (${porCompletar.length})`} color="rad">
              <label className="check">
                <input type="checkbox" checked={completar} onChange={(e) => setCompletar(e.target.checked)} />
                Completar los datos que les faltan en el CRM con los del archivo (no se reemplaza ningún dato que ya tengan)
              </label>
              <Paginada filas={porCompletar}>
                {(visibles) => (
                  <>
                  <div className="tablebox">
                    <table style={{ minWidth: 560 }}>
                      <thead><tr><th>Fila</th><th>Entidad</th><th>Se completa</th></tr></thead>
                      <tbody>
                        {visibles.map((x) => (
                          <tr key={x.c.fila}>
                            <td>{x.c.fila}</td>
                            <td><Link to={`/entidades/${x.c.existenteId}`} target="_blank">{x.c.nombre}</Link></td>
                            <td>{[...Object.keys(x.patch).map((k) => ETIQUETAS[k] ?? k), ...(x.gerente ? ["gerente"] : []), ...(x.tratamiento ? [`tratamiento del gerente (${x.tratamiento.tratamiento})`] : [])].join(", ")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  </>
                )}
              </Paginada>
            </Panel>
          )}

          <Panel titulo={`2. Revise lo que se va a crear (${validas.length})`}>
            {validas.length ? (
              <Paginada filas={validas}>
                {(visibles) => (
                  <>
                  <div className="tablebox">
                    <table style={{ minWidth: 900 }}>
                      <thead>
                        <tr><th>Fila</th><th>Entidad</th><th>NIT</th><th>Ciudad</th><th>Gerente</th><th>Etapa</th><th className="r">Mensual</th><th>Visita</th><th>Avisos</th></tr>
                      </thead>
                      <tbody>
                        {visibles.map((c) => (
                          <tr key={c.fila}>
                            <td>{c.fila}</td>
                            <td><b>{c.nombre}</b><div className="note">{c.tipo === "ese" ? "ESE" : "Privada"} · {c.complejidad}</div></td>
                            <td className="money">{nitLegible(c.nit) || "—"}</td>
                            <td>{ubicacion(c.ciudad, c.departamento) || "—"}</td>
                            <td>{c.gerente ? nombreConTratamiento(c.gerente.nombre, buscarTratamiento(c.gerente.tratamiento, tratamientos)) : <span className="note">Sin gerente</span>}</td>
                            <td>{etapaDe(c.etapa).nombre}</td>
                            <td className="r money">{c.valorMensual ? cop(c.valorMensual) : "—"}</td>
                            <td>{c.proximaVisita ? fecha(c.proximaVisita) : "—"}</td>
                            <td className="note">{c.avisos.join(" ")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  </>
                )}
              </Paginada>
            ) : (
              <p className="empty">No hay entidades nuevas para crear.</p>
            )}
            {omitidas.length > 0 && <p className="note">No se crean porque ya existen: {omitidas.map((c) => `${c.nombre} (fila ${c.fila})`).join(", ")}.</p>}
            <div className="actions">
              <button type="button" className="primary" disabled={!!guardando || (!validas.length && !contactosValidos.length && !(completar && porCompletar.length))} onClick={guardar}>
                {guardando ||
                  `Importar ${validas.length} ${validas.length === 1 ? "entidad" : "entidades"}${completar && porCompletar.length ? `, completar ${porCompletar.length}` : ""}${contactosValidos.length ? ` y ${contactosValidos.length} ${contactosValidos.length === 1 ? "contacto adicional" : "contactos adicionales"}` : ""}`}
              </button>
              <button type="button" disabled={!!guardando} onClick={() => setLectura(null)}>Cancelar</button>
            </div>
          </Panel>
        </>
      )}
    </>
  );
}
