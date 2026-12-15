import { useEffect, useState, type ReactNode } from "react";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import type { Perfil, Rol } from "../lib/types";
import { ROLES, ROLES_AYUDA } from "../lib/permisos";
import { gestionarUsuario, generarClaveTemporal, problemaClave, servidorConfigurado, type AccionUsuario } from "../lib/identidad";
import { nombreCompletoValido } from "./CompletarPerfil";
import { Interruptor, Modal, Panel, Pestanas } from "./ui";

const ORDEN_ROLES: Rol[] = ["admin", "director", "comercial"];
const CORREO = /^[^@\s<>"]+@[^@\s<>"]+\.[a-z]{2,}$/i;

function iniciales(p: Perfil) {
  const base = (p.nombre || p.correo).trim();
  return base.split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase() ?? "").join("") || "?";
}
const quien = (p: Perfil) => p.nombre || p.correo;

function RolChip({ rol }: { rol: Rol }) {
  return <span className={`rol-chip rol-${rol}`}>{ROLES[rol]}</span>;
}

/** Contraseña temporal con botones Generar y Copiar. */
function CampoClave({ valor, onCambio }: { valor: string; onCambio: (v: string) => void }) {
  const [copiada, setCopiada] = useState(false);
  return (
    <div className="row" style={{ alignItems: "end" }}>
      <label className="grow">
        Contraseña inicial
        <input value={valor} onChange={(e) => onCambio(e.target.value)} autoComplete="off" spellCheck={false} maxLength={72} placeholder="Mínimo 8, con letras y números" />
      </label>
      <button type="button" onClick={() => onCambio(generarClaveTemporal())}>Generar</button>
      <button
        type="button"
        disabled={!valor}
        onClick={() => navigator.clipboard?.writeText(valor).then(() => { setCopiada(true); setTimeout(() => setCopiada(false), 1500); })}
      >
        {copiada ? "Copiada" : "Copiar"}
      </button>
    </div>
  );
}

/** Confirmación propia del CRM (en lugar del aviso del navegador). */
type Confirmacion = { titulo: string; mensaje: ReactNode; boton: string; accion: () => Promise<string | void> };

function Confirmar({ c, onCerrar }: { c: Confirmacion | null; onCerrar: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setError(""), [c]);
  return (
    <Modal
      titulo={c?.titulo ?? ""}
      abierto={!!c}
      onCerrar={onCerrar}
      textoEnviar={c?.boton ?? "Aceptar"}
      ocupado={ocupado}
      error={error}
      onEnviar={async () => {
        if (!c) return;
        setOcupado(true);
        const e = await c.accion();
        setOcupado(false);
        if (e) setError(e);
        else onCerrar();
      }}
    >
      <div>{c?.mensaje}</div>
    </Modal>
  );
}

/* ------------------------------------------------------------ Nuevo usuario */
function NuevoUsuario({ abierto, onCerrar, onListo }: { abierto: boolean; onCerrar: () => void; onListo: (msg: string) => void }) {
  const vacio = { correo: "", nombre: "", cargo: "", rol: "comercial" as Rol, modo: "invitacion" as "invitacion" | "clave", clave: "" };
  const [f, setF] = useState(vacio);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    if (abierto) {
      setF(vacio);
      setError("");
    }
  }, [abierto]); // eslint-disable-line react-hooks/exhaustive-deps

  const crear = async () => {
    setError("");
    const correo = f.correo.trim().toLowerCase();
    if (!CORREO.test(correo)) return setError("Escriba un correo válido.");
    if (!nombreCompletoValido(f.nombre, correo)) return setError("Escriba el nombre completo: nombre y apellido.");
    if (!f.cargo.trim()) return setError("Escriba el cargo.");
    if (f.modo === "clave") {
      const p = problemaClave(f.clave);
      if (p) return setError(p);
    }
    setOcupado(true);
    const r = await gestionarUsuario({ accion: "crear", correo, nombre: f.nombre, cargo: f.cargo, rol: f.rol, modo: f.modo, clave: f.modo === "clave" ? f.clave : undefined });
    setOcupado(false);
    if (r.error) return setError(r.error);
    const base =
      f.modo === "clave"
        ? `Cuenta creada para ${r.correo}. Entréguele la contraseña inicial por un medio seguro (en persona o por teléfono): al entrar, el CRM le pedirá crear la suya.`
        : `Invitación enviada a ${r.correo}. Al abrir el correo creará su contraseña y entrará como ${ROLES[f.rol]}.`;
    onListo(r.aviso ? `${base} ${r.aviso}` : base);
    onCerrar();
  };

  return (
    <Modal titulo="Nuevo usuario" abierto={abierto} onCerrar={onCerrar} onEnviar={crear} ocupado={ocupado} error={error} textoEnviar={f.modo === "clave" ? "Crear usuario" : "Enviar invitación"}>
      <div className="segmento" role="group" aria-label="Cómo entra la persona">
        <button type="button" className={f.modo === "invitacion" ? "activo" : ""} onClick={() => setF({ ...f, modo: "invitacion" })}>Con invitación por correo</button>
        <button type="button" className={f.modo === "clave" ? "activo" : ""} onClick={() => setF({ ...f, modo: "clave", clave: f.clave || generarClaveTemporal() })}>Con contraseña inicial</button>
      </div>
      <p className="note" style={{ margin: 0 }}>
        {f.modo === "invitacion"
          ? "Le llega un correo con un enlace; al abrirlo crea su contraseña."
          : "Usted le entrega una contraseña inicial; al entrar por primera vez el CRM le pide cambiarla. Útil si el correo de invitación no llega."}
      </p>
      <label>Correo<input type="email" required maxLength={254} value={f.correo} onChange={(e) => setF({ ...f, correo: e.target.value })} placeholder="nombre@empresa.co" autoFocus /></label>
      <div className="row">
        <label className="grow">Nombre completo<input value={f.nombre} maxLength={150} onChange={(e) => setF({ ...f, nombre: e.target.value })} placeholder="Nombre y apellido" /></label>
        <label className="grow">Cargo<input value={f.cargo} maxLength={120} onChange={(e) => setF({ ...f, cargo: e.target.value })} placeholder="Ej.: Ejecutivo comercial" /></label>
      </div>
      <label>
        Rol
        <select value={f.rol} onChange={(e) => setF({ ...f, rol: e.target.value as Rol })}>
          {ORDEN_ROLES.map((k) => <option key={k} value={k}>{ROLES[k]}</option>)}
        </select>
      </label>
      <p className="note" style={{ margin: 0 }}>{ROLES_AYUDA[f.rol]}</p>
      {f.modo === "clave" && <CampoClave valor={f.clave} onCambio={(v) => setF({ ...f, clave: v })} />}
    </Modal>
  );
}

/* ------------------------------------------------------------ Editar usuario */
type PestanaEditar = "datos" | "acceso" | "clave" | "eliminar";
type Datos = { oportunidades: number; oportunidades_abiertas: number; entidades: number; tareas_pendientes: number; propuestas: number };

function EditarUsuario({ p, onCerrar, onListo }: { p: Perfil | null; onCerrar: () => void; onListo: (msg: string) => void }) {
  const { perfil: yo, perfiles } = useSession();
  const [pestana, setPestana] = useState<PestanaEditar>("datos");
  const [f, setF] = useState({ nombre: "", cargo: "", correo: "", rol: "comercial" as Rol });
  const [activo, setActivo] = useState(true);
  const [modoClave, setModoClave] = useState<"enlace" | "temporal">("enlace");
  const [clave, setClave] = useState("");
  const [datos, setDatos] = useState<Datos | null>(null);
  const [destino, setDestino] = useState("");
  const [entiendo, setEntiendo] = useState(false);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const esYo = !!p && p.id === yo?.id;

  useEffect(() => {
    if (!p) return;
    setPestana("datos");
    setF({ nombre: p.nombre, cargo: p.cargo, correo: p.correo, rol: p.rol });
    setActivo(p.activo);
    setModoClave("enlace");
    setClave("");
    setDatos(null);
    setDestino("");
    setEntiendo(false);
    setError("");
  }, [p]);

  useEffect(() => {
    setError("");
    if (pestana === "eliminar" && p && !datos) {
      supabase.rpc("datos_de_usuario", { p_id: p.id }).then(({ data, error }) => {
        if (error) setError(errorText(error));
        else setDatos(data as Datos);
      });
    }
  }, [pestana, p, datos]);

  if (!p) return <Modal titulo="" abierto={false} onCerrar={onCerrar} onEnviar={() => undefined}><span /></Modal>;

  const enviar = async (accion: AccionUsuario, ok: string) => {
    setError("");
    setOcupado(true);
    const r = await gestionarUsuario(accion);
    setOcupado(false);
    if (r.error) return setError(r.error);
    onListo(r.aviso ? `${ok} ${r.aviso}` : ok);
    onCerrar();
  };

  const guardarDatos = () => {
    const nombre = f.nombre.trim().replace(/\s+/g, " ");
    const correo = f.correo.trim().toLowerCase();
    if (!nombreCompletoValido(nombre, correo)) return setError("Escriba el nombre completo: nombre y apellido.");
    if (!f.cargo.trim()) return setError("Escriba el cargo.");
    if (!CORREO.test(correo)) return setError("Escriba un correo válido.");
    const cambios: AccionUsuario = { accion: "editar", id: p.id };
    if (nombre !== p.nombre) cambios.nombre = nombre;
    if (f.cargo.trim() !== p.cargo) cambios.cargo = f.cargo.trim();
    if (f.rol !== p.rol) cambios.rol = f.rol;
    if (correo !== p.correo.toLowerCase()) cambios.correo = correo;
    if (Object.keys(cambios).length === 2) return setError("No hay cambios por guardar.");
    enviar(cambios, `Datos de ${nombre} guardados.${cambios.correo ? ` Desde ahora entra con ${correo}.` : ""}`);
  };

  const otrosActivos = perfiles.filter((x) => x.activo && x.id !== p.id);
  const aCargo = datos ? datos.oportunidades + datos.entidades + datos.tareas_pendientes : 0;

  const acciones: Record<PestanaEditar, { texto: string; enviar: () => void }> = {
    datos: { texto: "Guardar datos", enviar: guardarDatos },
    acceso: {
      texto: activo ? "Activar" : "Desactivar",
      enviar: () =>
        activo === p.activo
          ? setError(activo ? "Ya puede entrar." : "Ya está desactivado.")
          : enviar({ accion: "editar", id: p.id, activo }, activo ? `${quien(p)} puede entrar de nuevo.` : `${quien(p)} quedó desactivado: ya no puede entrar y conserva su historial.`),
    },
    clave: {
      texto: modoClave === "enlace" ? "Enviar enlace" : "Poner contraseña temporal",
      enviar: () => {
        if (modoClave === "temporal") {
          const pr = problemaClave(clave);
          if (pr) return setError(pr);
        }
        enviar(
          { accion: "clave", id: p.id, modo: modoClave, clave: modoClave === "temporal" ? clave : undefined },
          modoClave === "enlace"
            ? `Enlace enviado a ${p.correo} para crear una contraseña nueva.`
            : `Contraseña temporal de ${quien(p)} lista: ${clave}. Entréguesela por un medio seguro; al entrar el CRM le pedirá cambiarla.`,
        );
      },
    },
    eliminar: {
      texto: "Eliminar definitivamente",
      enviar: () => {
        if (!datos) return setError("Espere a que carguen sus datos.");
        if (aCargo > 0 && !destino) return setError("Elija a quién pasar sus oportunidades, entidades y tareas.");
        if (!entiendo) return setError("Marque la casilla para confirmar.");
        enviar({ accion: "eliminar", id: p.id, reasignar_a: destino || null }, `${quien(p)} fue eliminado.${destino ? ` Sus datos pasaron a ${quien(perfiles.find((x) => x.id === destino)!)}.` : ""}`);
      },
    },
  };

  return (
    <Modal titulo={`Usuario: ${quien(p)}`} abierto onCerrar={onCerrar} onEnviar={acciones[pestana].enviar} ocupado={ocupado} error={error} textoEnviar={acciones[pestana].texto}>
      <Pestanas<PestanaEditar>
        etiqueta="Opciones del usuario"
        activa={pestana}
        onCambio={setPestana}
        pestanas={[
          { id: "datos", titulo: "Datos" },
          ...(esYo ? [] : ([{ id: "acceso", titulo: "Acceso" }, { id: "clave", titulo: "Contraseña" }, { id: "eliminar", titulo: "Eliminar" }] as { id: PestanaEditar; titulo: string }[])),
        ]}
      />

      {pestana === "datos" && (
        <>
          <div className="row">
            <label className="grow">Nombre completo<input value={f.nombre} maxLength={150} onChange={(e) => setF({ ...f, nombre: e.target.value })} /></label>
            <label className="grow">Cargo<input value={f.cargo} maxLength={120} onChange={(e) => setF({ ...f, cargo: e.target.value })} /></label>
          </div>
          <label>
            Correo para entrar
            <input type="email" value={f.correo} maxLength={254} disabled={esYo} onChange={(e) => setF({ ...f, correo: e.target.value })} />
          </label>
          <label>
            Rol
            <select value={f.rol} disabled={esYo} onChange={(e) => setF({ ...f, rol: e.target.value as Rol })}>
              {ORDEN_ROLES.map((k) => <option key={k} value={k}>{ROLES[k]}</option>)}
            </select>
          </label>
          <p className="note" style={{ margin: 0 }}>
            {esYo
              ? "Su propio correo y rol los cambia otro administrador. Su contraseña la cambia en Configuración › Mi perfil."
              : f.rol === "admin" && p.rol !== "admin"
                ? "Atención: el Administrador puede cambiar usuarios, permisos y todo el sistema."
                : ROLES_AYUDA[f.rol]}
          </p>
        </>
      )}

      {pestana === "acceso" && (
        <>
          <label className="check">
            <Interruptor checked={activo} onChange={setActivo} etiqueta={`${quien(p)} puede entrar`} /> {activo ? "Puede entrar al CRM" : "No puede entrar al CRM"}
          </label>
          <p className="note" style={{ margin: 0 }}>
            Desactivar es lo recomendado cuando alguien deja de trabajar con PAIH: pierde el acceso de inmediato, su historial y su nombre se
            conservan en oportunidades, propuestas y auditoría, y puede volver a activarlo cuando quiera.
          </p>
        </>
      )}

      {pestana === "clave" && (
        <>
          <div className="segmento" role="group" aria-label="Cómo restablecer">
            <button type="button" className={modoClave === "enlace" ? "activo" : ""} onClick={() => setModoClave("enlace")}>Enviarle un enlace</button>
            <button type="button" className={modoClave === "temporal" ? "activo" : ""} onClick={() => { setModoClave("temporal"); setClave(clave || generarClaveTemporal()); }}>Poner una temporal</button>
          </div>
          {modoClave === "enlace" ? (
            <p className="note" style={{ margin: 0 }}>Le llega a <b>{p.correo}</b> un correo con un enlace para crear una contraseña nueva. La actual sigue sirviendo hasta que la cambie.</p>
          ) : (
            <>
              <CampoClave valor={clave} onCambio={setClave} />
              <p className="note" style={{ margin: 0 }}>La contraseña actual deja de servir. Al entrar con la temporal, el CRM le pide crear la suya.</p>
            </>
          )}
          {!p.activo && <p className="error" style={{ margin: 0 }}>La cuenta está desactivada: actívela primero en la pestaña Acceso.</p>}
        </>
      )}

      {pestana === "eliminar" && (
        <>
          <div className="okbox" style={{ background: "var(--surface)" }}>
            <b>¿Mejor desactivar?</b> Desactivar quita el acceso y conserva todo. Eliminar borra la cuenta para siempre: su nombre deja de
            aparecer como autor en notas y propuestas (la Bitácora y la Auditoría sí lo conservan).
            {p.activo && (
              <div style={{ marginTop: 6 }}>
                <button type="button" className="small" onClick={() => { setActivo(false); setPestana("acceso"); }}>Desactivar en su lugar</button>
              </div>
            )}
          </div>
          {!datos && !error && <p className="note">Revisando qué tiene a su cargo…</p>}
          {datos && (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              <li>{datos.oportunidades} oportunidad(es) a su cargo ({datos.oportunidades_abiertas} abiertas)</li>
              <li>{datos.entidades} entidad(es) a su cargo</li>
              <li>{datos.tareas_pendientes} tarea(s) pendiente(s)</li>
              <li>{datos.propuestas} propuesta(s) que envió o revisó (quedan sin autor)</li>
            </ul>
          )}
          {datos && aCargo > 0 && (
            <label>
              Pasar sus oportunidades, entidades y tareas pendientes a
              <select value={destino} onChange={(e) => setDestino(e.target.value)}>
                <option value="">Elija una persona…</option>
                {otrosActivos.map((x) => <option key={x.id} value={x.id}>{quien(x)} · {ROLES[x.rol]}</option>)}
              </select>
            </label>
          )}
          <label className="check">
            <input type="checkbox" style={{ width: "auto" }} checked={entiendo} onChange={(e) => setEntiendo(e.target.checked)} />
            Entiendo que la cuenta de {p.correo} se borra y no se puede recuperar.
          </label>
        </>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ Lista */
export function UsuariosAdmin() {
  const { perfiles, perfil, recargarPerfiles } = useSession();
  const [buscar, setBuscar] = useState("");
  const [verInactivos, setVerInactivos] = useState(true);
  const [nuevo, setNuevo] = useState(false);
  const [editando, setEditando] = useState<Perfil | null>(null);
  const [confirmar, setConfirmar] = useState<Confirmacion | null>(null);
  const [msg, setMsg] = useState("");
  const [configurado, setConfigurado] = useState<boolean | null>(null);

  useEffect(() => {
    servidorConfigurado().then(setConfigurado);
  }, []);

  const listo = (m: string) => {
    setMsg(m);
    recargarPerfiles();
  };
  const accionRapida = async (accion: AccionUsuario, ok: string) => {
    const r = await gestionarUsuario(accion);
    if (r.error) return r.error;
    listo(r.aviso ? `${ok} ${r.aviso}` : ok);
  };

  const q = buscar.trim().toLowerCase();
  const lista = perfiles
    .filter((p) => verInactivos || p.activo)
    .filter((p) => !q || `${p.nombre} ${p.correo} ${p.cargo}`.toLowerCase().includes(q))
    .sort((a, b) => Number(b.activo) - Number(a.activo) || ORDEN_ROLES.indexOf(a.rol) - ORDEN_ROLES.indexOf(b.rol) || a.nombre.localeCompare(b.nombre));

  return (
    <div className="stack">
      {configurado === false && (
        <div className="error" role="alert">
          Falta la clave <code>SUPABASE_SERVICE_ROLE_KEY</code> en Cloudflare: sin ella no se pueden crear, editar ni eliminar usuarios desde aquí.
          Vea el README › Gestión de usuarios.
        </div>
      )}
      <Panel
        titulo={`Usuarios (${perfiles.filter((p) => p.activo).length} activos de ${perfiles.length})`}
        color="rad"
        accion={<button type="button" className="primary" onClick={() => { setMsg(""); setNuevo(true); }}>+ Nuevo usuario</button>}
      >
        <div className="toolbar" style={{ marginBottom: 10 }}>
          <label className="search grow">Buscar<input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Nombre, correo o cargo" /></label>
          <label className="check"><input type="checkbox" style={{ width: "auto" }} checked={verInactivos} onChange={(e) => setVerInactivos(e.target.checked)} /> Mostrar desactivados</label>
        </div>
        {msg && <div className="okbox" role="status" style={{ marginBottom: 10 }}>{msg}</div>}
        <div className="tablebox">
          <table style={{ minWidth: 640 }}>
            <thead><tr><th>Persona</th><th>Rol</th><th style={{ textAlign: "center" }}>Puede entrar</th><th /></tr></thead>
            <tbody>
              {lista.map((p) => {
                const yo = p.id === perfil?.id;
                return (
                  <tr key={p.id} className={p.activo ? "" : "inactiva"}>
                    <td>
                      <div className="persona">
                        <span className={`avatar rol-${p.rol}`} aria-hidden="true">{iniciales(p)}</span>
                        <div style={{ minWidth: 0 }}>
                          <b>{p.nombre || "(sin nombre)"}</b>
                          {yo && <span className="chip" style={{ marginLeft: 6 }}>Usted</span>}
                          {p.debe_cambiar_clave && <span className="chip" style={{ marginLeft: 6 }} title="Aún no ha creado su propia contraseña">Clave pendiente</span>}
                          <div className="note">{p.correo}{p.cargo ? " · " + p.cargo : " · sin cargo"}</div>
                        </div>
                      </div>
                    </td>
                    <td style={{ minWidth: 150, verticalAlign: "middle" }}><RolChip rol={p.rol} /></td>
                    <td style={{ textAlign: "center", verticalAlign: "middle" }}>
                      <Interruptor
                        checked={p.activo}
                        disabled={yo}
                        etiqueta={`${quien(p)} puede entrar`}
                        onChange={(v) =>
                          setConfirmar({
                            titulo: v ? "Activar usuario" : "Desactivar usuario",
                            boton: v ? "Activar" : "Desactivar",
                            mensaje: v ? (
                              <p>¿Permitir que <b>{quien(p)}</b> vuelva a entrar al CRM?</p>
                            ) : (
                              <p>¿Desactivar a <b>{quien(p)}</b>? Pierde el acceso de inmediato y conserva todo su historial.</p>
                            ),
                            accion: () => accionRapida({ accion: "editar", id: p.id, activo: v }, v ? `${quien(p)} puede entrar de nuevo.` : `${quien(p)} quedó desactivado.`),
                          })
                        }
                      />
                    </td>
                    <td style={{ textAlign: "right", verticalAlign: "middle" }}>
                      <button type="button" className="small" onClick={() => { setMsg(""); setEditando(p); }}>Editar</button>
                    </td>
                  </tr>
                );
              })}
              {!lista.length && <tr><td colSpan={4} className="empty">Nadie coincide con la búsqueda.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel titulo="Cómo funciona" color="teal">
        <ol style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 }}>
          <li><b>Nuevo usuario</b>: por invitación (le llega un correo) o con una contraseña inicial que usted le entrega. Al entrar crea la suya.</li>
          <li><b>Editar</b>: nombre, cargo, correo, rol, acceso, restablecer la contraseña o eliminar. Lo que ve cada rol se define en <b>Roles y permisos</b>.</li>
          <li>Desactive a quien ya no trabaje con PAIH: pierde el acceso de inmediato y conserva su historial. Elimine solo cuentas creadas por error.</li>
        </ol>
        <p className="note" style={{ marginTop: 8 }}>
          Nadie puede desactivarse, eliminarse ni cambiarse el rol a sí mismo, y siempre queda al menos un administrador activo. Cada acción queda
          en la Bitácora y en la Auditoría. El inicio de sesión (correo y contraseña) lo sigue guardando un servicio de autenticación por detrás
          (hoy Supabase Auth); usted lo administra desde aquí sin entrar a ese panel.
        </p>
      </Panel>
      <NuevoUsuario abierto={nuevo} onCerrar={() => setNuevo(false)} onListo={listo} />
      <EditarUsuario p={editando} onCerrar={() => setEditando(null)} onListo={listo} />
      <Confirmar c={confirmar} onCerrar={() => setConfirmar(null)} />
    </div>
  );
}
