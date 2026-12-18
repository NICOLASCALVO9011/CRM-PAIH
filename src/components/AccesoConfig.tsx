import { useEffect, useState } from "react";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { ROLES } from "../lib/permisos";
import type { Rol } from "../lib/types";
import { gestionarUsuario } from "../lib/identidad";
import { ACCESO_POR_DEFECTO, avisarCambioAcceso, cargarAcceso, guardarAcceso, type ConfigAcceso } from "../lib/acceso";
import { ErrorBox, Interruptor, Panel, Pestanas } from "./ui";
import { Ayuda } from "./Ayuda";
import { ActivarCodigo } from "./CodigoCelular";
import { NumeroInput } from "./NumeroInput";
import { Link } from "react-router-dom";
import { useConfirmar } from "./Confirmar";

type Sub = "inactividad" | "codigo" | "descargas";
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
        ]}
      />
      {sub === "inactividad" && <Inactividad />}
      {sub === "codigo" && <Codigo />}
      {sub === "descargas" && <Descargas />}
    </div>
  );
}
