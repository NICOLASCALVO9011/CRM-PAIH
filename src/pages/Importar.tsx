import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { etapa as etapaDe, cop, fecha } from "../lib/format";
import { nitLegible } from "../lib/nit";
import { leerPlantilla, normalizarNombre, type Hoja, type Lectura } from "../lib/importar";
import { ubicacion } from "../lib/divipola";
import { ErrorBox, Panel } from "../components/ui";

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

type Resultado = { entidades: number; contactos: number; oportunidades: number; tareas: number; error?: string };

export default function Importar() {
  const { perfil, perfiles, puedeAprobar } = useSession();
  const nav = useNavigate();
  const [archivo, setArchivo] = useState("");
  const [lectura, setLectura] = useState<Lectura | null>(null);
  const [error, setError] = useState("");
  const [leyendo, setLeyendo] = useState(false);
  const [guardando, setGuardando] = useState("");
  const [resultado, setResultado] = useState<Resultado | null>(null);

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
      const ex = await todas<{ nombre: string; nit: string }>((a, b) => supabase.from("entidades").select("nombre,nit").order("id").range(a, b));
      setLectura(
        leerPlantilla(hojas, {
          perfiles: perfiles.map((p) => ({ id: p.id, correo: p.correo })),
          yo: perfil!.id,
          puedeAsignar: puedeAprobar,
          existentes: ex,
        }),
      );
    } catch (e) {
      setError("No pude leer el archivo: " + errorText(e));
    } finally {
      setLeyendo(false);
    }
  };

  const validas = lectura?.clientes.filter((c) => !c.errores.length && !c.existente) ?? [];
  const conError = lectura?.clientes.filter((c) => c.errores.length && !c.existente) ?? [];
  const omitidas = lectura?.clientes.filter((c) => c.existente) ?? [];
  const contactosValidos = lectura?.contactos.filter((c) => !c.errores.length) ?? [];
  const contactosError = lectura?.contactos.filter((c) => c.errores.length) ?? [];

  const guardar = async () => {
    if (!lectura || !validas.length && !contactosValidos.length) return;
    const r: Resultado = { entidades: 0, contactos: 0, oportunidades: 0, tareas: 0 };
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
            })),
          )
          .select("id,nombre");
        if (error) throw error;
        for (const e of data as { id: string; nombre: string }[]) idPorNombre.set(normalizarNombre(e.nombre), e.id);
        r.entidades = data.length;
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
      const contactos = [
        ...validas.filter((c) => c.gerente && id(c.nombre)).map((c) => ({
          entidad_id: id(c.nombre)!,
          nombre: c.gerente!.nombre,
          cargo: c.gerente!.cargo,
          correo: c.gerente!.correo,
          telefono: c.gerente!.telefono,
          rol_compra: "gerente",
          es_gerente: true,
        })),
        ...contactosValidos.filter((c) => id(c.entidad)).map((c) => ({
          entidad_id: id(c.entidad)!,
          nombre: c.nombre,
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
          titulo: "Tableros PAIH",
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
              La importación se detuvo: {resultado.error}. Se alcanzaron a crear {resultado.entidades} entidades, {resultado.contactos} contactos,{" "}
              {resultado.oportunidades} oportunidades y {resultado.tareas} visitas. Si vuelve a importar el mismo archivo, las entidades ya creadas se omiten.
            </div>
          ) : (
            <div className="okbox">
              Listo: {resultado.entidades} entidades, {resultado.contactos} contactos, {resultado.oportunidades} oportunidades y {resultado.tareas} visitas agendadas.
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
            <div className="kpi" style={{ borderTopColor: "var(--m-fact)" }}><span>Ya estaban en el CRM</span><b>{omitidas.length}</b><small>Se omiten para no duplicarlas</small></div>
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

          <Panel titulo={`2. Revise lo que se va a crear (${validas.length})`}>
            {validas.length ? (
              <div className="tablebox">
                <table style={{ minWidth: 900 }}>
                  <thead>
                    <tr><th>Fila</th><th>Entidad</th><th>NIT</th><th>Ciudad</th><th>Gerente</th><th>Etapa</th><th className="r">Mensual</th><th>Visita</th><th>Avisos</th></tr>
                  </thead>
                  <tbody>
                    {validas.map((c) => (
                      <tr key={c.fila}>
                        <td>{c.fila}</td>
                        <td><b>{c.nombre}</b><div className="note">{c.tipo === "ese" ? "ESE" : "Privada"} · {c.complejidad}</div></td>
                        <td className="money">{nitLegible(c.nit) || "—"}</td>
                        <td>{ubicacion(c.ciudad, c.departamento) || "—"}</td>
                        <td>{c.gerente ? c.gerente.nombre : <span className="note">Sin gerente</span>}</td>
                        <td>{etapaDe(c.etapa).nombre}</td>
                        <td className="r money">{c.valorMensual ? cop(c.valorMensual) : "—"}</td>
                        <td>{c.proximaVisita ? fecha(c.proximaVisita) : "—"}</td>
                        <td className="note">{c.avisos.join(" ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty">No hay entidades nuevas para crear.</p>
            )}
            {omitidas.length > 0 && <p className="note">Se omiten porque ya existen: {omitidas.map((c) => `${c.nombre} (fila ${c.fila})`).join(", ")}.</p>}
            <div className="actions">
              <button type="button" className="primary" disabled={!!guardando || (!validas.length && !contactosValidos.length)} onClick={guardar}>
                {guardando || `Importar ${validas.length} ${validas.length === 1 ? "entidad" : "entidades"}${contactosValidos.length ? ` y ${contactosValidos.length} ${contactosValidos.length === 1 ? "contacto adicional" : "contactos adicionales"}` : ""}`}
              </button>
              <button type="button" disabled={!!guardando} onClick={() => setLectura(null)}>Cancelar</button>
            </div>
          </Panel>
        </>
      )}
    </>
  );
}
