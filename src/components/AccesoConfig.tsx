import { useEffect, useState } from "react";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { ROLES } from "../lib/permisos";
import type { Rol } from "../lib/types";
import { gestionarUsuario } from "../lib/identidad";
import { ACCESO_POR_DEFECTO, avisarCambioAcceso, cargarAcceso, describirNavegador, guardarAcceso, type ConfigAcceso } from "../lib/acceso";
import { ErrorBox, Interruptor, Panel, Pestanas } from "./ui";
import { Ayuda } from "./Ayuda";
import { ActivarCodigo } from "./CodigoCelular";
import { NumeroInput } from "./NumeroInput";
import { Link } from "react-router-dom";
import { useConfirmar } from "./Confirmar";

type Sub = "inactividad" | "codigo" | "descargas" | "sesiones" | "entidades";
const MINUTOS = [10, 15, 20, 30, 45, 60, 90, 120, 240, 480];

/** Formulario común: carga las opciones, guarda solo lo que cambió y avisa a la sesión abierta. */
function useOpciones() {
  const [guardado, setGuardado] = useState<ConfigAcceso | null>(null);
  const [borrador, setBorrador] = useState<ConfigAcceso>(ACCESO_POR_DEFECTO);
  const [faltan, setFaltan] = useState<(keyof ConfigAcceso)[]>([]);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const recargar = async () => {
    const r = await cargarAcceso();
    setFaltan(r.faltan);
    setError(r.error);
    setGuardado(r.config);
    setBorrador(r.config);
  };
  useEffect(() => {
    recargar();
  }, []);
  const cambios = guardado
    ? (Object.keys(borrador) as (keyof ConfigAcceso)[]).filter((k) => !faltan.includes(k) && JSON.stringify(borrador[k]) !== JSON.stringify(guardado[k]))
    : [];
  const guardar = async () => {
    setError("");
    setMsg("");
    setOcupado(true);
    const parcial = Object.fromEntries(cambios.map((k) => [k, borrador[k]])) as Partial<ConfigAcceso>;
    const { error } = await guardarAcceso(parcial);
    setOcupado(false);
    if (error) return setError(errorText(error));
    setMsg("Guardado. Aplica de inmediato en esta sesión y en las demás en unos minutos. El cambio queda en Auditoría.");
    avisarCambioAcceso();
    recargar();
  };
  const poner = <K extends keyof ConfigAcceso>(k: K, v: ConfigAcceso[K]) => {
    setMsg("");
    setBorrador((b) => ({ ...b, [k]: v }));
  };
  return { borrador, poner, falta: (k: keyof ConfigAcceso) => faltan.includes(k), error, msg, ocupado, cambios, guardar, cargado: !!guardado, recargar };
}

function Guardar({ o }: { o: ReturnType<typeof useOpciones> }) {
  return (
    <>
      <ErrorBox error={o.error} />
      {o.msg && <div className="okbox" role="status">{o.msg}</div>}
      <div className="actions">
        <button type="button" className="primary" disabled={!o.cambios.length || o.ocupado} onClick={o.guardar}>
          {o.ocupado ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </>
  );
}

function FaltaMigracion({ archivo }: { archivo: string }) {
  return (
    <p className="note">
      Esta opción necesita la actualización de la base <code>{archivo}</code>. Se aplica sola al unir el cambio a main; mientras tanto, el
      sistema usa los valores por defecto.
    </p>
  );
}

/* --------------------------------------------------------------- Inactividad */
function Inactividad() {
  const o = useOpciones();
  const c = o.borrador;
  const minutos = MINUTOS.includes(c.inactividad_minutos) ? MINUTOS : [...MINUTOS, c.inactividad_minutos].sort((a, b) => a - b);
  return (
    <Panel titulo="Cierre de sesión por inactividad" color="adm">
      {o.falta("inactividad_activa") && <FaltaMigracion archivo="20270505000000_cierre_inactividad" />}
      <label className="check" style={{ gap: 10 }}>
        <Interruptor
          checked={c.inactividad_activa}
          disabled={o.falta("inactividad_activa") || !o.cargado}
          onChange={(v) => o.poner("inactividad_activa", v)}
          etiqueta="Cerrar la sesión por inactividad"
        />
        <span>Cerrar la sesión sola cuando no se usa<Ayuda id="acceso.inactividad" /></span>
      </label>
      <div className="grid2" style={{ marginTop: 12 }}>
        <label>
          <span>Tiempo sin uso</span>
          <select
            value={c.inactividad_minutos}
            disabled={!c.inactividad_activa || o.falta("inactividad_activa")}
            onChange={(e) => {
              const m = Number(e.target.value);
              o.poner("inactividad_minutos", m);
              if (c.inactividad_aviso >= m) o.poner("inactividad_aviso", Math.min(2, m - 1));
            }}
          >
            {minutos.map((m) => (
              <option key={m} value={m}>{m < 60 ? `${m} minutos` : m === 60 ? "1 hora" : `${m / 60} horas`}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Aviso previo<Ayuda id="acceso.aviso" /></span>
          <select
            value={c.inactividad_aviso}
            disabled={!c.inactividad_activa || o.falta("inactividad_activa")}
            onChange={(e) => o.poner("inactividad_aviso", Number(e.target.value))}
          >
            {Array.from({ length: 10 }, (_, i) => i + 1)
              .filter((m) => m < c.inactividad_minutos)
              .map((m) => <option key={m} value={m}>{m === 1 ? "1 minuto antes" : `${m} minutos antes`}</option>)}
          </select>
        </label>
      </div>
      <p className="note">
        {c.inactividad_activa
          ? `Si nadie usa el sistema durante ${c.inactividad_minutos} minutos, la sesión se cierra sola. ${c.inactividad_aviso} ${c.inactividad_aviso === 1 ? "minuto" : "minutos"} antes aparece un aviso con cuenta regresiva para seguir trabajando. Aplica a todos los roles, también al administrador, y cada cierre queda en la Bitácora.`
          : "La sesión queda abierta hasta que cada persona pulse «Salir»."}
      </p>
      <Guardar o={o} />
    </Panel>
  );
}

/* ------------------------------------------------------- Código del celular */
const ORDEN_ROLES: Rol[] = ["admin", "director", "comercial"];
type FilaCodigo = { id: string; activo: boolean; exigido: boolean };

function Codigo() {
  const o = useOpciones();
  const { perfil, perfiles } = useSession();
  const { confirmar, avisar } = useConfirmar();
  const [activando, setActivando] = useState(false);
  const [quitando, setQuitando] = useState("");
  const [errLista, setErrLista] = useState("");
  const lista = useQuery(() => supabase.rpc("usuarios_codigo"), []);
  const filas = (lista.data as FilaCodigo[] | null) ?? [];
  const mio = lista.data ? !!filas.find((f) => f.id === perfil?.id)?.activo : null;
  const roles = o.borrador.codigo_roles;
  const falta = o.falta("codigo_roles");
  const cambiarRol = (r: Rol, v: boolean) => o.poner("codigo_roles", v ? [...roles, r] : roles.filter((x) => x !== r));
  const adminSinCodigo = roles.includes("admin") && mio === false;

  const quitar = async (id: string) => {
    const quien = perfiles.find((p) => p.id === id);
    if (!quien) return;
    const ok = await confirmar({
      titulo: "Quitar el código del celular",
      mensaje: `¿Quitar el código del celular de ${quien.nombre || quien.correo}?`,
      puntos: [
        "Úselo si perdió o cambió el celular.",
        "Si su rol exige el código, al ingresar de nuevo tendrá que activar uno nuevo.",
        "Queda en la Bitácora de seguridad.",
      ],
      textoAceptar: "Quitar código",
      peligro: true,
    });
    if (!ok) return;
    setErrLista("");
    setQuitando(id);
    const r = await gestionarUsuario({ accion: "quitar_codigo", id });
    setQuitando("");
    if (r.error) return setErrLista(r.error);
    lista.reload();
    await avisar(`Listo: ${quien.nombre || quien.correo} ya no tiene código del celular.`, "Código quitado");
  };

  return (
    <div className="stack">
      <Panel titulo="Quién ingresa con el código del celular" color="adm">
        {falta && <FaltaMigracion archivo="20270510000000_codigo_celular" />}
        <p className="note" style={{ marginBottom: 10 }}>
          Después de la contraseña, el sistema pide un código de 6 números que genera una app en el celular de la persona. Así, aunque alguien
          conozca la contraseña, no puede entrar sin el celular.<Ayuda id="acceso.codigo" />
        </p>
        <div className="stack" style={{ gap: 8 }}>
          {ORDEN_ROLES.map((r) => (
            <label key={r} className="check" style={{ gap: 10 }}>
              <Interruptor
                checked={roles.includes(r)}
                disabled={falta || !o.cargado}
                onChange={(v) => cambiarRol(r, v)}
                etiqueta={`Exigir el código a ${ROLES[r]}`}
              />
              <span>Exigir a <b>{ROLES[r]}</b></span>
            </label>
          ))}
        </div>
        {adminSinCodigo && (
          <p className="note" style={{ marginTop: 8 }}>
            Para exigírselo al administrador, primero active su propio código (abajo). Así nunca queda por fuera.
          </p>
        )}
        <p className="note" style={{ marginTop: 8 }}>
          Quien no tenga código activo lo activará la próxima vez que ingrese. Las sesiones ya abiertas sin código dejan de ver datos de
          inmediato y se les pide el código. Cada cambio queda en Auditoría.
        </p>
        <Guardar o={o} />
      </Panel>

      <div className="grid2">
        <Panel titulo="Su código" color="teal">
          {mio === null ? (
            <p className="note">Revisando…</p>
          ) : activando ? (
            <ActivarCodigo
              onListo={() => {
                setActivando(false);
                lista.reload();
              }}
              onCancelar={() => setActivando(false)}
            />
          ) : mio ? (
            <p>✓ Usted ingresa con el código de su celular.</p>
          ) : (
            <>
              <p className="note">Aún no tiene código del celular. Actívelo en dos minutos con una app autenticadora.</p>
              <div className="actions"><button type="button" className="primary" onClick={() => setActivando(true)}>Activar mi código</button></div>
            </>
          )}
        </Panel>
        <Panel titulo="Si alguien pierde el celular" color="teal">
          <p className="note">
            Quítele el código en la lista de abajo; al ingresar de nuevo activará uno nuevo. Si el único administrador pierde el celular, se
            recupera desde el panel de Supabase (Authentication › Users › la persona › quitar el factor MFA).
          </p>
        </Panel>
      </div>

      <Panel titulo="Usuarios" color="adm">
        <ErrorBox error={lista.error || errLista} reintentar={lista.error ? lista.reload : undefined} />
        <div className="tablebox">
          <table>
            <thead>
              <tr><th>Persona</th><th>Rol</th><th>Código del celular</th><th /></tr>
            </thead>
            <tbody>
              {perfiles.filter((p) => p.activo).map((p) => {
                const f = filas.find((x) => x.id === p.id);
                const exigido = roles.includes(p.rol);
                return (
                  <tr key={p.id}>
                    <td>{p.nombre || p.correo}<div className="note">{p.correo}</div></td>
                    <td>{ROLES[p.rol]}</td>
                    <td>
                      {f?.activo ? <span className="chip ok">Activo</span> : exigido ? <span className="chip aviso">Lo activará al ingresar</span> : <span className="note">No se le exige</span>}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {f?.activo && p.id !== perfil?.id && (
                        <button type="button" className="small" disabled={quitando === p.id} onClick={() => quitar(p.id)}>
                          {quitando === p.id ? "Quitando…" : "Quitar código"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

/* ---------------------------------------------------- Descargas y consultas */
const VENTANAS = [15, 30, 60, 120, 240, 480, 1440];

function Descargas() {
  const o = useOpciones();
  const c = o.borrador;
  const falta = o.falta("registro_accesos_activo");
  const apagado = !c.registro_accesos_activo || falta;
  const ventana = (m: number) => (m < 60 ? `${m} minutos` : m === 60 ? "1 hora" : m === 1440 ? "1 día" : `${m / 60} horas`);
  const filasMal = c.alerta_filas < 10 || c.alerta_filas > 1000000;
  const consultasMal = c.alerta_consultas < 5 || c.alerta_consultas > 100000;
  return (
    <Panel titulo="Registro de descargas y consultas" color="adm">
      {falta && <FaltaMigracion archivo="20270515000000_registro_descargas" />}
      <label className="check" style={{ gap: 10 }}>
        <Interruptor
          checked={c.registro_accesos_activo}
          disabled={falta || !o.cargado}
          onChange={(v) => o.poner("registro_accesos_activo", v)}
          etiqueta="Registrar descargas y consultas"
        />
        <span>Registrar quién descarga archivos y quién abre fichas<Ayuda id="acceso.registro" /></span>
      </label>
      <h3 style={{ margin: "16px 0 6px", fontSize: "1rem" }}>Alerta por descarga masiva<Ayuda id="acceso.alerta" /></h3>
      <div className="grid3">
        <label>
          <span>Filas descargadas</span>
          <NumeroInput tipo="entero" value={c.alerta_filas} disabled={apagado} onChange={(v) => o.poner("alerta_filas", v ?? 0)} />
          {filasMal && <span className="note" style={{ color: "var(--bad)" }}>Entre 10 y 1.000.000.</span>}
        </label>
        <label>
          <span>Fichas abiertas</span>
          <NumeroInput tipo="entero" value={c.alerta_consultas} disabled={apagado} onChange={(v) => o.poner("alerta_consultas", v ?? 0)} />
          {consultasMal && <span className="note" style={{ color: "var(--bad)" }}>Entre 5 y 100.000.</span>}
        </label>
        <label>
          <span>En un lapso de</span>
          <select value={c.alerta_minutos} disabled={apagado} onChange={(e) => o.poner("alerta_minutos", Number(e.target.value))}>
            {(VENTANAS.includes(c.alerta_minutos) ? VENTANAS : [...VENTANAS, c.alerta_minutos].sort((a, b) => a - b)).map((m) => (
              <option key={m} value={m}>{ventana(m)}</option>
            ))}
          </select>
        </label>
      </div>
      <label className="check" style={{ gap: 10, marginTop: 10 }}>
        <Interruptor checked={c.alerta_correo} disabled={apagado} onChange={(v) => o.poner("alerta_correo", v)} etiqueta="Avisar por correo a los administradores" />
        <span>Avisar por correo a los administradores</span>
      </label>
      <p className="note">
        {apagado
          ? "No se registran descargas ni consultas."
          : `Si una persona descarga más de ${c.alerta_filas.toLocaleString("es-CO")} filas o abre más de ${c.alerta_consultas.toLocaleString("es-CO")} fichas en ${ventana(c.alerta_minutos)}, queda una alerta en la Bitácora${c.alerta_correo ? " y les llega un correo a los administradores" : ""}. La alerta se da una vez por lapso y no bloquea la descarga.`}{" "}
        <Link to="/seguridad?pestana=auditoria&vista=accesos">Ver el registro</Link>
      </p>
      {!filasMal && !consultasMal && <Guardar o={o} />}
    </Panel>
  );
}

/* --------------------------------------------------------- Sesiones abiertas */
type Sesion = { id: string; usuario_id: string; creada: string; actividad: string; nivel: string; ip: string; navegador: string; actual: boolean };

function hace(s: string) {
  const min = Math.max(0, Math.round((Date.now() - new Date(s).getTime()) / 60000));
  if (min < 2) return "ahora";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "hace 1 día" : `hace ${d} días`;
}
const fechaCorta = (s: string) =>
  new Date(s).toLocaleString("es-CO", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "America/Bogota" });

function Sesiones() {
  const o = useOpciones();
  const { perfiles } = useSession();
  const { confirmar } = useConfirmar();
  const q = useQuery(() => supabase.rpc("sesiones_abiertas"), []);
  const [ocupado, setOcupado] = useState("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const lista = (q.data as Sesion[] | null) ?? [];
  const personas = perfiles
    .map((p) => ({ p, sesiones: lista.filter((s) => s.usuario_id === p.id) }))
    .filter((x) => x.sesiones.length > 0);
  const falta = o.falta("sesiones_max");

  const cerrar = async (s: Sesion | null, usuario: string) => {
    const quien = perfiles.find((p) => p.id === usuario);
    const nombreQuien = quien?.nombre || quien?.correo || "esta persona";
    const ok = await confirmar({
      titulo: s ? "Cerrar sesión" : "Cerrar todas sus sesiones",
      mensaje: s ? `¿Cerrar la sesión de ${nombreQuien} en ${describirNavegador(s.navegador)}?` : `¿Cerrar todas las sesiones abiertas de ${nombreQuien}?`,
      puntos: ["Deja de ver datos de inmediato y en menos de un minuto vuelve a la pantalla de ingreso.", "Puede volver a ingresar con su contraseña: para impedirlo, desactive su cuenta en Usuarios.", "Queda en la Bitácora de seguridad."],
      textoAceptar: "Cerrar sesión",
      peligro: true,
    });
    if (!ok) return;
    setError("");
    setMsg("");
    setOcupado(s?.id ?? usuario);
    const r = s ? await supabase.rpc("cerrar_sesion_remota", { p_sesion: s.id }) : await supabase.rpc("cerrar_sesiones_usuario", { p_usuario: usuario });
    setOcupado("");
    if (r.error) return setError(errorText(r.error));
    setMsg(s ? `Se cerró la sesión de ${nombreQuien}.` : `Se cerraron ${r.data ?? 0} sesiones de ${nombreQuien}.`);
    q.reload();
  };

  return (
    <div className="stack">
      <Panel titulo="Sesiones abiertas" color="adm" accion={<button type="button" onClick={q.reload}>Actualizar</button>}>
        <ErrorBox error={q.error || error} reintentar={q.error ? q.reload : undefined} />
        {q.error.includes("sesiones_abiertas") && <FaltaMigracion archivo="20270520000000_sesiones_abiertas" />}
        {msg && <div className="okbox" role="status">{msg}</div>}
        {!q.error && !q.loading && !personas.length && <div className="empty">No hay sesiones abiertas.</div>}
        <div className="stack" style={{ gap: 14 }}>
          {personas.map(({ p, sesiones }) => (
            <div key={p.id} className="sesiones-persona">
              <div className="row" style={{ alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <div>
                  <b>{p.nombre || p.correo}</b> <span className="note">· {ROLES[p.rol]} · {sesiones.length} {sesiones.length === 1 ? "sesión" : "sesiones"}</span>
                </div>
                {sesiones.some((s) => !s.actual) && (
                  <button type="button" className="small" disabled={ocupado === p.id} onClick={() => cerrar(null, p.id)}>
                    {ocupado === p.id ? "Cerrando…" : sesiones.some((s) => s.actual) ? "Cerrar las demás" : "Cerrar todas"}
                  </button>
                )}
              </div>
              <div className="tablebox" style={{ marginTop: 6 }}>
                <table>
                  <thead>
                    <tr><th>Equipo</th><th>Desde</th><th>Último uso</th><th>Código del celular</th><th /></tr>
                  </thead>
                  <tbody>
                    {sesiones.map((s) => (
                      <tr key={s.id}>
                        <td>{describirNavegador(s.navegador)}{s.ip && <div className="note">IP {s.ip}</div>}</td>
                        <td>{fechaCorta(s.creada)}</td>
                        <td>{hace(s.actividad)}</td>
                        <td>{s.nivel === "aal2" ? <span className="chip ok">Verificado</span> : <span className="note">No</span>}</td>
                        <td style={{ textAlign: "right" }}>
                          {s.actual ? (
                            <span className="chip">Esta sesión</span>
                          ) : (
                            <button type="button" className="small" disabled={ocupado === s.id} onClick={() => cerrar(s, p.id)}>
                              {ocupado === s.id ? "Cerrando…" : "Cerrar"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
        <p className="note" style={{ marginTop: 10 }}>
          Una sesión sigue abierta hasta que la persona pulse «Salir», se cierre por inactividad o usted la cierre aquí. «Último uso» es la última
          vez que el sistema renovó la sesión (cada hora, más o menos, mientras se usa).
        </p>
      </Panel>
      <Panel titulo="Límite de sesiones por persona" color="teal">
        <label>
          <span>Sesiones abiertas a la vez<Ayuda id="acceso.sesiones_max" /></span>
          <select value={o.borrador.sesiones_max} disabled={falta || !o.cargado} onChange={(e) => o.poner("sesiones_max", Number(e.target.value))} style={{ maxWidth: 320 }}>
            <option value={0}>Sin límite</option>
            {[1, 2, 3, 4, 5, 10].map((n) => <option key={n} value={n}>{n === 1 ? "1 (un solo equipo a la vez)" : `${n} equipos a la vez`}</option>)}
          </select>
        </label>
        <p className="note">
          {o.borrador.sesiones_max
            ? `Si alguien ingresa en un equipo más, se cierra su sesión más antigua. Queda en la Bitácora.`
            : "Cada persona puede tener abiertas las sesiones que quiera (computador, celular, otro navegador)."}
        </p>
        <Guardar o={o} />
      </Panel>
    </div>
  );
}

/* --------------------------------------------------------- Entidades a cargo */
const ROLES_ENTIDADES: Rol[] = ["comercial", "director"];

function EntidadesACargo() {
  const { perfiles, recargarPermisos } = useSession();
  const q = useQuery(() => supabase.from("permisos_rol").select("rol, permitido").eq("permiso", "ver_entidades"), []);
  const sin = useQuery(() => supabase.rpc("entidades_sin_responsable"), []);
  const [guardando, setGuardando] = useState("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const filas = (q.data as { rol: Rol; permitido: boolean }[] | null) ?? [];
  const falta = !q.loading && !q.error && filas.length === 0;
  const sinResponsable = typeof sin.data === "number" ? sin.data : null;

  const cambiar = async (rol: Rol, soloACargo: boolean) => {
    setError("");
    setMsg("");
    setGuardando(rol);
    const { error } = await supabase.from("permisos_rol").update({ permitido: !soloACargo }).eq("rol", rol).eq("permiso", "ver_entidades");
    setGuardando("");
    if (error) return setError(errorText(error));
    setMsg(soloACargo ? `Listo: cada ${ROLES[rol].toLowerCase()} ve solo las entidades a su cargo.` : `Listo: ${ROLES[rol]} ve todas las entidades.`);
    q.reload();
    recargarPermisos();
  };

  return (
    <div className="stack">
      <Panel titulo="Ver solo las entidades a cargo" color="adm">
        {falta && <FaltaMigracion archivo="20270525000000_entidades_a_cargo" />}
        <p className="note" style={{ marginBottom: 10 }}>
          Con la opción encendida, esas personas solo ven, editan y consultan las clínicas y hospitales a su cargo, con sus contactos. La regla
          la cumple la base de datos.<Ayuda id="acceso.entidades" />
        </p>
        <div className="stack" style={{ gap: 8 }}>
          {ROLES_ENTIDADES.map((r) => {
            const f = filas.find((x) => x.rol === r);
            const personas = perfiles.filter((p) => p.activo && p.rol === r).length;
            return (
              <label key={r} className="check" style={{ gap: 10 }}>
                <Interruptor
                  checked={f ? !f.permitido : false}
                  disabled={!f || guardando === r}
                  onChange={(v) => cambiar(r, v)}
                  etiqueta={`${ROLES[r]}: ver solo las entidades a su cargo`}
                />
                <span><b>{ROLES[r]}</b>: ver solo las entidades a su cargo <span className="note">({personas} {personas === 1 ? "persona" : "personas"})</span></span>
              </label>
            );
          })}
        </div>
        <ErrorBox error={q.error || error} />
        {msg && <div className="okbox" role="status">{msg}</div>}
        <p className="note" style={{ marginTop: 8 }}>
          Es la misma casilla «Ver todas las entidades» de Roles y permisos (encendida aquí = apagada allá). Se guarda al instante, queda en
          Auditoría y aplica la próxima vez que la persona abra una pantalla. El administrador siempre ve todo.
        </p>
      </Panel>
      <Panel titulo="Qué cuenta como «a su cargo»" color="teal">
        <ul className="chequeos">
          <li className="chequeo manual"><span className="estado" aria-hidden="true">1</span><div>Es el <b>responsable</b> de la entidad.</div></li>
          <li className="chequeo manual"><span className="estado" aria-hidden="true">2</span><div>Es el responsable de alguna <b>oportunidad</b> de esa entidad.</div></li>
          <li className="chequeo manual"><span className="estado" aria-hidden="true">3</span><div>La <b>creó</b> y todavía no tiene responsable.</div></li>
        </ul>
        {sinResponsable !== null && sinResponsable > 0 && (
          <p className="note" style={{ marginTop: 8 }}>
            Hay <b>{sinResponsable.toLocaleString("es-CO")}</b> {sinResponsable === 1 ? "entidad sin responsable" : "entidades sin responsable"}: con la
            opción encendida, nadie de ese rol las verá (salvo quien las creó o tenga una oportunidad en ellas). Asígneles responsable en{" "}
            <Link to="/entidades">Entidades</Link> antes de encenderla.
          </p>
        )}
        {sinResponsable === 0 && <p className="note" style={{ marginTop: 8 }}>✓ Todas las entidades tienen responsable.</p>}
      </Panel>
    </div>
  );
}

/* -------------------------------------------------------------------- Acceso */
export function AccesoConfig() {
  const [sub, setSub] = useState<Sub>("inactividad");
  return (
    <div className="stack">
      <Pestanas<Sub>
        etiqueta="Opciones de acceso"
        activa={sub}
        onCambio={setSub}
        pestanas={[
          { id: "inactividad", titulo: "Inactividad" },
          { id: "codigo", titulo: "Código del celular" },
          { id: "descargas", titulo: "Descargas y consultas" },
          { id: "sesiones", titulo: "Sesiones abiertas" },
          { id: "entidades", titulo: "Entidades a cargo" },
        ]}
      />
      {sub === "inactividad" && <Inactividad />}
      {sub === "codigo" && <Codigo />}
      {sub === "descargas" && <Descargas />}
      {sub === "sesiones" && <Sesiones />}
      {sub === "entidades" && <EntidadesACargo />}
    </div>
  );
}
