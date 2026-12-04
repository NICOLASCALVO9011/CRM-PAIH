import { Fragment, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import type { Aviso, ConversionEtapa, Configuracion as Config, Etapa, GuiaEtapa, PasoCadencia, Rol } from "../lib/types";
import { NumeroInput } from "../components/NumeroInput";
import { ETAPAS, ETAPAS_ABIERTAS, TIPOS_TAREA, etapa as etapaDe } from "../lib/format";
import { LIMITES_POR_DEFECTO } from "../lib/salud";
import { VARIABLES, type PlantillaCorreo } from "../lib/plantillas";
import { nombreCompletoValido } from "../components/CompletarPerfil";
import { ErrorBox, Panel } from "../components/ui";
import { ComisionesConfig } from "../components/ComisionesConfig";
import { CATALOGO, ROLES, type Permiso } from "../lib/permisos";
import { DEPARTAMENTOS } from "../lib/divipola";

function MiPerfil() {
  const { perfil, recargarPerfiles } = useSession();
  const [nombre, setNombre] = useState(perfil?.nombre ?? "");
  const [cargo, setCargo] = useState(perfil?.cargo ?? "");
  const [clave, setClave] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const guardar = async () => {
    setMsg("");
    setError("");
    if (!nombreCompletoValido(nombre, perfil?.correo)) return setError("Escriba su nombre completo: nombre y apellido.");
    if (!cargo.trim()) return setError("Escriba su cargo.");
    const { error } = await supabase.rpc("actualizar_mi_perfil", { p_nombre: nombre, p_cargo: cargo });
    if (error) return setError(errorText(error));
    if (clave) {
      if (clave.length < 8) return setError("La contraseña debe tener al menos 8 caracteres.");
      const r = await supabase.auth.updateUser({ password: clave });
      if (r.error) return setError(errorText(r.error));
      setClave("");
    }
    await recargarPerfiles();
    setMsg("Guardado.");
  };
  return (
    <Panel titulo="Mi perfil">
      <div className="row">
        <label className="grow">Nombre completo<input value={nombre} onChange={(e) => setNombre(e.target.value)} /></label>
        <label className="grow">Cargo<input value={cargo} onChange={(e) => setCargo(e.target.value)} placeholder="Ejecutivo comercial" /></label>
      </div>
      <label>Nueva contraseña (opcional)<input type="password" autoComplete="new-password" value={clave} onChange={(e) => setClave(e.target.value)} placeholder="Déjela vacía para no cambiarla" /></label>
      <p className="note">Su nombre completo y su cargo aparecen en las propuestas que elabora, en el Word, en el historial y, si es director, en la aprobación.</p>
      <ErrorBox error={error} />
      {msg && <div className="okbox">{msg}</div>}
      <div className="actions"><button type="button" className="primary" onClick={guardar}>Guardar</button></div>
    </Panel>
  );
}

function Equipo() {
  const { perfiles, esAdmin, perfil, recargarPerfiles } = useSession();
  const [error, setError] = useState("");
  const [editando, setEditando] = useState<{ id: string; nombre: string; cargo: string } | null>(null);
  const guardarDatos = async () => {
    if (!editando) return;
    const p = perfiles.find((x) => x.id === editando.id);
    if (!nombreCompletoValido(editando.nombre, p?.correo)) return setError("Escriba el nombre completo: nombre y apellido.");
    if (!editando.cargo.trim()) return setError("Escriba el cargo.");
    await cambiar(editando.id, { nombre: editando.nombre.trim().replace(/\s+/g, " "), cargo: editando.cargo.trim() });
    setEditando(null);
  };
  const cambiar = async (id: string, datos: { rol?: Rol; activo?: boolean; nombre?: string; cargo?: string }) => {
    setError("");
    const { error } = await supabase.from("perfiles").update(datos).eq("id", id);
    if (error) setError(errorText(error));
    recargarPerfiles();
  };
  return (
    <Panel titulo={`Equipo (${perfiles.length})`} color="rad">
      <div className="tablebox">
        <table style={{ minWidth: 520 }}>
          <thead><tr><th>Persona</th><th>Rol</th><th>Activo</th></tr></thead>
          <tbody>
            {perfiles.map((p) => (
              <tr key={p.id}>
                <td>
                  {editando?.id === p.id ? (
                    <div className="row" style={{ alignItems: "end" }}>
                      <label className="grow">Nombre completo<input value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} /></label>
                      <label className="grow">Cargo<input value={editando.cargo} onChange={(e) => setEditando({ ...editando, cargo: e.target.value })} /></label>
                      <button type="button" className="primary small" onClick={guardarDatos}>Guardar</button>
                      <button type="button" className="small" onClick={() => setEditando(null)}>Cancelar</button>
                    </div>
                  ) : (
                    <>
                      <b>{p.nombre || "(sin nombre)"}</b>
                      {esAdmin && (
                        <button type="button" className="small" style={{ marginLeft: 8 }} onClick={() => setEditando({ id: p.id, nombre: p.nombre, cargo: p.cargo })}>
                          Editar
                        </button>
                      )}
                      <div className="note">{p.correo}{p.cargo ? " · " + p.cargo : " · sin cargo"}</div>
                    </>
                  )}
                </td>
                <td>
                  {esAdmin ? (
                    <select value={p.rol} onChange={(e) => cambiar(p.id, { rol: e.target.value as Rol })} aria-label={"Rol de " + p.nombre}>
                      {Object.entries(ROLES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                    </select>
                  ) : ROLES[p.rol]}
                </td>
                <td>
                  {esAdmin && p.id !== perfil?.id ? (
                    <input type="checkbox" style={{ width: "auto" }} checked={p.activo} onChange={(e) => cambiar(p.id, { activo: e.target.checked })} aria-label={"Activo: " + p.nombre} />
                  ) : p.activo ? "Sí" : "No"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ErrorBox error={error} />
      <p className="note">
        <b>Para invitar a alguien:</b> en Supabase vaya a Authentication › Users › Invite user y escriba su correo. Al entrar queda como
        Vendedor; aquí el administrador le cambia el rol. Lo que puede ver y hacer cada rol se define en <b>Roles y permisos</b>. Desactive a
        quien ya no trabaje con PAIH: conserva su historial pero no puede entrar.
      </p>
    </Panel>
  );
}

function Reglas() {
  const { puedeAprobar } = useSession();
  const q = useQuery(() => supabase.from("configuracion").select("*").eq("id", 1).single(), []);
  const [c, setC] = useState<Config | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (q.data) setC(q.data as Config);
  }, [q.data]);
  if (!c) return <Panel titulo="Reglas comerciales" color="teal"><ErrorBox error={q.error} reintentar={q.reload} /></Panel>;
  const guardar = async () => {
    setMsg("");
    setError("");
    const { error } = await supabase
      .from("configuracion")
      .update({
        prefijo: c.prefijo.trim() || "PAIH",
        cargo_director: c.cargo_director,
        dias_seguimiento: c.dias_seguimiento,
        dias_segundo_seguimiento: Math.min(90, Math.max(0, c.dias_segundo_seguimiento ?? 10)),
        exigir_gerente_correo: c.exigir_gerente_correo,
        exigir_camas: c.exigir_camas,
        aprobacion_automatica: c.aprobacion_automatica,
        limite_descuento: Math.min(50, Math.max(0, Number(c.limite_descuento) || 0)),
        tope_auto_mensual: Math.max(0, Math.round(Number(c.tope_auto_mensual) || 0)),
        dias_sin_actividad: c.dias_sin_actividad,
        limites_etapa: Object.fromEntries(
          ETAPAS_ABIERTAS.map((e) => [e.id, Math.min(365, Math.max(1, Math.round(c.limites_etapa?.[e.id] ?? LIMITES_POR_DEFECTO[e.id] ?? 15)))]),
        ),
        actualizado_en: new Date().toISOString(),
      })
      .eq("id", 1);
    if (error) return setError(errorText(error));
    setMsg("Guardado.");
  };
  const anio = new Date().getFullYear();
  return (
    <Panel titulo="Reglas comerciales" color="teal">
      <div className="row">
        <label style={{ width: 140 }}>Prefijo del consecutivo<input value={c.prefijo} disabled={!puedeAprobar} onChange={(e) => setC({ ...c, prefijo: e.target.value })} /></label>
        <p className="note grow" style={{ paddingBottom: 8 }}>Próximas propuestas: <b>{(c.prefijo || "PAIH") + "-" + anio + "-0001"}</b>, en orden. El número no se puede repetir ni saltar.</p>
      </div>
      <div className="row">
        <label className="grow">Cargo de quien aprueba<input value={c.cargo_director} disabled={!puedeAprobar} onChange={(e) => setC({ ...c, cargo_director: e.target.value })} /></label>
        <label style={{ width: 170 }}>Seguimiento tras enviar (días)<NumeroInput tipo="entero" max={60} disabled={!puedeAprobar} value={c.dias_seguimiento} onChange={(n) => setC({ ...c, dias_seguimiento: n ?? 0 })} /></label>
        <label style={{ width: 170 }} title="0 = sin segundo seguimiento">Segundo seguimiento (días)<NumeroInput tipo="entero" max={90} disabled={!puedeAprobar} value={c.dias_segundo_seguimiento ?? 10} onChange={(n) => setC({ ...c, dias_segundo_seguimiento: n ?? 0 })} /></label>
        <label style={{ width: 170 }}>Aviso sin actividad (días)<NumeroInput tipo="entero" max={180} disabled={!puedeAprobar} value={c.dias_sin_actividad} onChange={(n) => setC({ ...c, dias_sin_actividad: Math.max(1, n ?? 1) })} /></label>
      </div>
      <fieldset className="avisos-tipos" disabled={!puedeAprobar}>
        <legend>Para pasar a Propuesta, Negociación o Ganada, la entidad debe tener</legend>
        <label className="check">
          <input type="checkbox" checked={c.exigir_gerente_correo ?? true} onChange={(e) => setC({ ...c, exigir_gerente_correo: e.target.checked })} />
          Gerente registrado con su correo (la propuesta sale a su nombre)
        </label>
        <label className="check">
          <input type="checkbox" checked={c.exigir_camas ?? true} onChange={(e) => setC({ ...c, exigir_camas: e.target.checked })} />
          Número de camas (para dimensionar el paquete)
        </label>
      </fieldset>
      <fieldset className="avisos-tipos" disabled={!puedeAprobar}>
        <legend>Aprobación de propuestas</legend>
        <label className="check">
          <input type="checkbox" checked={!!c.aprobacion_automatica} onChange={(e) => setC({ ...c, aprobacion_automatica: e.target.checked })} />
          Aprobar automáticamente las propuestas que usan las tarifas vigentes
        </label>
        <div className="row">
          <label style={{ width: 210 }} title="Descuento especial que el comercial puede dar en el cotizador sin pasar por el gerente comercial">
            Descuento especial sin aprobación (%)
            <NumeroInput tipo="porcentaje" max={50} value={c.limite_descuento ?? 0} onChange={(n) => setC({ ...c, limite_descuento: n ?? 0 })} />
          </label>
          <label style={{ width: 230 }} title="0 = sin tope">
            Tope mensual para aprobar sola (COP)
            <NumeroInput tipo="pesos" value={c.tope_auto_mensual ?? 0} onChange={(n) => setC({ ...c, tope_auto_mensual: n ?? 0 })} />
          </label>
        </div>
        <p className="note" style={{ margin: 0 }}>
          {c.aprobacion_automatica
            ? `Se aprueba sola si no baja ningún precio de la tarifa, su descuento especial es de ${c.limite_descuento ?? 0} % o menos${c.tope_auto_mensual ? ` y su valor mensual no pasa de $ ${Math.round(c.tope_auto_mensual).toLocaleString("es-CO")}` : ""}. Las demás le llegan a usted como hoy.`
            : "Apagada: toda propuesta pasa por su aprobación, como hoy."}
        </p>
      </fieldset>
      <p className="note" style={{ marginBottom: 0 }}>
        Días máximos recomendados en cada etapa. En el embudo, la oportunidad se pone amarilla al pasarlos (o si su próximo paso está vencido) y roja
        al doblarlos (o si no tiene próximo paso).
      </p>
      <div className="row">
        {ETAPAS_ABIERTAS.map((e) => (
          <label key={e.id} className="grow" style={{ minWidth: 100 }}>
            {e.nombre}
            <NumeroInput
              tipo="entero"
              max={365}
              disabled={!puedeAprobar}
              value={c.limites_etapa?.[e.id] ?? LIMITES_POR_DEFECTO[e.id] ?? 15}
              onChange={(n) => setC({ ...c, limites_etapa: { ...c.limites_etapa, [e.id]: Math.max(1, n ?? 1) } })}
            />
          </label>
        ))}
      </div>
      <ErrorBox error={error} />
      {msg && <div className="okbox">{msg}</div>}
      <div className="actions">
        {puedeAprobar && <button type="button" className="primary" onClick={guardar}>Guardar reglas</button>}
        <Link className="btn" to="/tarifas">{puedeAprobar ? "Editar tarifas y paquetes" : "Ver tarifas y paquetes"}</Link>
      </div>
      {!puedeAprobar && <p className="note">Solo el gerente comercial cambia las reglas y las tarifas.</p>}
    </Panel>
  );
}

interface EstadoAvisos {
  clave_resend: boolean;
  clave_contacto: boolean;
  pg_net: boolean;
  pg_cron: boolean;
  tarea_programada: boolean;
  ultima_ejecucion: { inicio: string; estado: string; mensaje: string } | null;
  remitente: string;
  remitente_cambiado: boolean;
  pendientes: number;
}

const CORREO_PUBLICO = /@(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me)\.[a-z.]+>?\s*$/i;

/** Lista de lo que hace falta para que los correos salgan, con el paso para arreglar cada cosa. */
function DiagnosticoAvisos({ d }: { d: EstadoAvisos }) {
  const items: [boolean, string, string][] = [
    [d.clave_resend, "Clave de Resend guardada", "Falta: en Supabase › SQL Editor ejecute select vault.create_secret('re_…', 'resend_api_key'); con su clave de Resend."],
    [d.pg_net && d.pg_cron, "Extensiones pg_net y pg_cron activas", "Falta: actívelas en Supabase › Database › Extensions y ejecute de nuevo 20261214000000_avisos_diagnostico.sql."],
    [d.tarea_programada, "Envío automático cada minuto", "Falta: ejecute de nuevo 20261214000000_avisos_diagnostico.sql en el SQL Editor."],
    [d.clave_contacto, "Clave del formulario de contacto", "Falta para el formulario público (README, sección 4, paso 2). No afecta los demás avisos."],
  ];
  const u = d.ultima_ejecucion;
  return (
    <div className="diagnostico">
      <b>Estado del envío</b>
      <ul>
        {items.map(([ok, txt, falta]) => (
          <li key={txt} className={ok ? "ok" : "falta"}>{ok ? "✓ " + txt : "✗ " + falta}</li>
        ))}
      </ul>
      <p className="note">
        {u ? <>Última revisión de la cola: {new Date(u.inicio).toLocaleString("es-CO")} ({u.estado === "succeeded" ? "sin errores" : u.mensaje || u.estado}). </> : null}
        Se envía desde <b>{d.remitente}</b>.
        {d.remitente_cambiado ? " Resend no acepta un Gmail u otro correo personal como remitente sin un dominio verificado, así que se usa el de Resend y las respuestas le llegan a su correo. Mientras no verifique un dominio, Resend solo entrega a la cuenta con la que se registró." : ""}
      </p>
    </div>
  );
}

/** Traduce los errores más comunes de Resend a una instrucción. */
function explicarError(e: string) {
  if (/domain is not verified|verify a domain|own email address/i.test(e))
    return "Resend no acepta este remitente o destinatario sin dominio verificado. Use onboarding@resend.dev y envíe solo a su correo de Resend, o verifique su dominio.";
  if (/^\s*401|api key is invalid|missing api key/i.test(e)) return "La clave de Resend no es válida. Cree una nueva y actualícela en el Vault.";
  if (/^\s*429/.test(e)) return "Resend pidió esperar (límite de envíos). Se reintenta solo.";
  return e.slice(0, 160);
}

const ESTADO_AVISO: Record<Aviso["estado"], string> = { pendiente: "En cola", enviando: "Enviando", enviado: "Enviado", error: "No se pudo enviar" };

type ModoReparto = "fijo" | "turno" | "departamento";
const MODOS_REPARTO: [ModoReparto, string, string][] = [
  ["fijo", "Siempre a la misma persona", "Todas las entidades nuevas le llegan a una sola persona."],
  ["turno", "Por turnos", "Uno y uno entre las personas marcadas, en orden."],
  ["departamento", "Por departamento", "Según dónde queda la entidad. Si el departamento no tiene a nadie, va por turnos."],
];

/** Reparto automático de las solicitudes que llegan por el formulario de la web. */
function Reparto() {
  const { puedeAprobar, perfiles } = useSession();
  const q = useQuery(() => supabase.from("configuracion").select("reparto_modo,reparto_turno,responsable_solicitudes").eq("id", 1).maybeSingle(), []);
  const reglas = useQuery(() => supabase.from("reparto_departamentos").select("departamento,perfil_id"), []);
  const [modo, setModo] = useState<ModoReparto>("fijo");
  const [fijo, setFijo] = useState("");
  const [turno, setTurno] = useState<string[]>([]);
  const [deptos, setDeptos] = useState<Record<string, string>>({});
  const [listo, setListo] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    const d = q.data as { reparto_modo?: ModoReparto; reparto_turno?: string[]; responsable_solicitudes?: string | null } | null;
    const r = reglas.data as { departamento: string; perfil_id: string }[] | null;
    if (!d || !r) return;
    setModo(d.reparto_modo ?? "fijo");
    setTurno(d.reparto_turno ?? []);
    setFijo(d.responsable_solicitudes ?? "");
    setDeptos(Object.fromEntries(r.map((x) => [x.departamento, x.perfil_id])));
    setListo(true);
  }, [q.data, reglas.data]);
  const activos = perfiles.filter((p) => p.activo);
  const nombre = (id: string) => {
    const p = perfiles.find((x) => x.id === id);
    return p ? p.nombre || p.correo : "Alguien que ya no está";
  };
  if (!listo) return <Panel titulo="Reparto de solicitudes web" color="adm"><ErrorBox error={q.error || reglas.error} reintentar={() => { q.reload(); reglas.reload(); }} /></Panel>;

  const enTurno = (id: string) => turno.includes(id);
  const marcar = (id: string, si: boolean) => setTurno(si ? [...turno, id] : turno.filter((x) => x !== id));
  const mover = (i: number, d: -1 | 1) => {
    const l = [...turno];
    [l[i], l[i + d]] = [l[i + d], l[i]];
    setTurno(l);
  };
  const guardar = async () => {
    setMsg("");
    setError("");
    if (modo !== "fijo" && !turno.length) return setError("Marque al menos una persona para el turno.");
    setOcupado(true);
    const { error: e1 } = await supabase
      .from("configuracion")
      .update({ reparto_modo: modo, reparto_turno: turno, responsable_solicitudes: fijo || null, actualizado_en: new Date().toISOString() })
      .eq("id", 1);
    let e2 = null;
    if (!e1) {
      const filas = Object.entries(deptos).filter(([, p]) => p).map(([departamento, perfil_id]) => ({ departamento, perfil_id }));
      const quitar = Object.entries(deptos).filter(([, p]) => !p).map(([d]) => d);
      if (quitar.length) e2 = (await supabase.from("reparto_departamentos").delete().in("departamento", quitar)).error;
      if (!e2 && filas.length) e2 = (await supabase.from("reparto_departamentos").upsert(filas)).error;
    }
    setOcupado(false);
    if (e1 || e2) return setError(errorText(e1 || e2));
    setMsg("Reparto guardado. Aplica a las próximas solicitudes.");
    q.reload();
    reglas.reload();
  };

  return (
    <Panel titulo="Reparto de solicitudes web" color="adm">
      <p className="note" style={{ marginTop: 0 }}>
        A quién le llega una solicitud del formulario de la web cuando la entidad no tiene dueño. Si ya tiene una oportunidad abierta o un
        responsable, sigue con esa persona.
      </p>
      <fieldset className="avisos-tipos" disabled={!puedeAprobar}>
        <legend>Cómo repartir</legend>
        {MODOS_REPARTO.map(([k, t, d]) => (
          <label key={k} className="check">
            <input type="radio" name="reparto_modo" checked={modo === k} onChange={() => setModo(k)} />
            <span><b>{t}</b>. {d}</span>
          </label>
        ))}
      </fieldset>
      {modo === "fijo" ? (
        <label style={{ maxWidth: 420 }}>
          Persona que recibe
          <select value={fijo} disabled={!puedeAprobar} onChange={(e) => setFijo(e.target.value)}>
            <option value="">El primer administrador</option>
            {activos.map((p) => <option key={p.id} value={p.id}>{p.nombre || p.correo}</option>)}
          </select>
        </label>
      ) : (
        <fieldset className="avisos-tipos" disabled={!puedeAprobar}>
          <legend>Quiénes entran al turno{modo === "departamento" ? " (para departamentos sin persona asignada)" : ""}</legend>
          {turno.map((id, i) => (
            <div key={id} className="row" style={{ alignItems: "center", gap: 6 }}>
              <label className="check grow">
                <input type="checkbox" checked onChange={() => marcar(id, false)} />
                <span>{i + 1}. {nombre(id)}</span>
              </label>
              <button type="button" aria-label="Subir" disabled={i === 0} onClick={() => mover(i, -1)}>↑</button>
              <button type="button" aria-label="Bajar" disabled={i === turno.length - 1} onClick={() => mover(i, 1)}>↓</button>
            </div>
          ))}
          {activos.filter((p) => !enTurno(p.id)).map((p) => (
            <label key={p.id} className="check">
              <input type="checkbox" checked={false} onChange={() => marcar(p.id, true)} />
              <span>{p.nombre || p.correo}</span>
            </label>
          ))}
        </fieldset>
      )}
      {modo === "departamento" && (
        <fieldset className="avisos-tipos" disabled={!puedeAprobar}>
          <legend>Persona por departamento</legend>
          {DEPARTAMENTOS.filter((d) => deptos[d.codigo]).map((d) => (
            <div key={d.codigo} className="row" style={{ alignItems: "flex-end", gap: 6 }}>
              <label className="grow">
                {d.nombre}
                <select value={deptos[d.codigo]} onChange={(e) => setDeptos({ ...deptos, [d.codigo]: e.target.value })}>
                  {activos.map((p) => <option key={p.id} value={p.id}>{p.nombre || p.correo}</option>)}
                  {!activos.some((p) => p.id === deptos[d.codigo]) && <option value={deptos[d.codigo]}>{nombre(deptos[d.codigo])} (inactivo)</option>}
                </select>
              </label>
              <button type="button" aria-label={`Quitar ${d.nombre}`} onClick={() => setDeptos({ ...deptos, [d.codigo]: "" })}>×</button>
            </div>
          ))}
          {activos.length > 0 && (
            <label>
              Agregar un departamento
              <select value="" onChange={(e) => e.target.value && setDeptos({ ...deptos, [e.target.value]: activos[0].id })}>
                <option value="">Elija el departamento…</option>
                {DEPARTAMENTOS.filter((d) => !deptos[d.codigo]).map((d) => <option key={d.codigo} value={d.codigo}>{d.nombre}</option>)}
              </select>
            </label>
          )}
          <p className="note" style={{ marginBottom: 0 }}>
            Los departamentos que no estén aquí van por turnos. El departamento sale de la ciudad que la persona escribe en el formulario, o
            del municipio de la entidad si ya está en el CRM.
          </p>
        </fieldset>
      )}
      <ErrorBox error={error} />
      {msg && <div className="okbox" role="status">{msg}</div>}
      {puedeAprobar ? (
        <div className="actions">
          <button type="button" className="primary" onClick={guardar} disabled={ocupado}>{ocupado ? "Guardando…" : "Guardar reparto"}</button>
        </div>
      ) : (
        <p className="note">Solo el gerente comercial cambia el reparto.</p>
      )}
    </Panel>
  );
}

function Avisos() {
  const { puedeAprobar } = useSession();
  const q = useQuery(() => supabase.from("configuracion").select("*").eq("id", 1).single(), []);
  const cola = useQuery(() => supabase.from("avisos").select("*").order("creado_en", { ascending: false }).limit(8), []);
  const diag = useQuery(() => supabase.rpc("estado_avisos"), []);
  const [c, setC] = useState<Config | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (q.data) setC(q.data as Config);
  }, [q.data]);
  if (!puedeAprobar) return null;
  if (!c) return <Panel titulo="Avisos por correo" color="adm"><ErrorBox error={q.error} reintentar={q.reload} /></Panel>;
  const guardar = async () => {
    setMsg("");
    setError("");
    const url = c.url_crm.trim().replace(/\/+$/, "");
    if (url && !/^https:\/\/[^\s<>"]+$/.test(url)) return setError("La dirección del CRM debe empezar por https://");
    const { error } = await supabase
      .from("configuracion")
      .update({
        avisos_activos: c.avisos_activos,
        remitente_avisos: c.remitente_avisos.trim(),
        url_crm: url,
        aviso_resumen: c.aviso_resumen,
        aviso_aprobacion: c.aviso_aprobacion,
        aviso_quieta: c.aviso_quieta,
        aviso_sin_respuesta: c.aviso_sin_respuesta,
        dias_sin_respuesta: Math.min(60, Math.max(1, c.dias_sin_respuesta || 5)),
        aviso_vigencia: c.aviso_vigencia,
        dias_aviso_vigencia: Math.min(30, Math.max(1, c.dias_aviso_vigencia || 5)),
        actualizado_en: new Date().toISOString(),
      })
      .eq("id", 1);
    if (error) return setError(errorText(error));
    setMsg("Guardado.");
  };
  const probar = async () => {
    setMsg("");
    setError("");
    const { error } = await supabase.rpc("probar_aviso");
    if (error) return setError(errorText(error));
    setMsg("Correo de prueba en cola. Debe llegarle en uno o dos minutos; revise también el spam.");
    cola.reload();
    diag.reload();
  };
  const enviarAhora = async () => {
    setMsg("");
    setError("");
    const { data, error } = await supabase.rpc("procesar_avisos_ahora");
    if (error) return setError(errorText(error));
    setMsg(data ? `Se enviaron ${data} avisos a Resend. En unos segundos verá aquí si salieron.` : "No salió nada: revise el estado del envío.");
    setTimeout(() => { cola.reload(); diag.reload(); }, 4000);
  };
  const avisos = (cola.data ?? []) as Aviso[];
  return (
    <Panel titulo="Avisos por correo" color="adm">
      <label className="check">
        <input type="checkbox" checked={c.avisos_activos} onChange={(e) => setC({ ...c, avisos_activos: e.target.checked })} />
        Enviar avisos por correo
      </label>
      <p className="note">
        Cuando alguien llena el <a href="/contacto" target="_blank" rel="noopener">formulario de contacto</a>, el CRM crea el prospecto, le pone una tarea
        para responder hoy y le escribe al responsable de la entidad (o a quien elija aquí si la entidad es nueva).
      </p>
      <fieldset className="avisos-tipos" disabled={!c.avisos_activos}>
        <legend>Avisos de seguimiento</legend>
        <label className="check">
          <input type="checkbox" checked={c.aviso_resumen} onChange={(e) => setC({ ...c, aviso_resumen: e.target.checked })} />
          Resumen del día a las 7 a. m. (lunes a viernes): tareas vencidas, de hoy y oportunidades sin próximo paso
        </label>
        <label className="check">
          <input type="checkbox" checked={c.aviso_aprobacion} onChange={(e) => setC({ ...c, aviso_aprobacion: e.target.checked })} />
          Propuesta por aprobar (a la dirección) y propuesta aprobada o rechazada (a quien la envió)
        </label>
        <label className="check">
          <input type="checkbox" checked={c.aviso_quieta} onChange={(e) => setC({ ...c, aviso_quieta: e.target.checked })} />
          Oportunidad quieta: {c.dias_sin_actividad} días sin movimiento (se cambia en Reglas), al responsable y a la dirección
        </label>
        <div className="row" style={{ alignItems: "flex-end" }}>
          <label className="check grow">
            <input type="checkbox" checked={c.aviso_sin_respuesta} onChange={(e) => setC({ ...c, aviso_sin_respuesta: e.target.checked })} />
            Propuesta enviada al cliente sin respuesta, al responsable
          </label>
          <label style={{ width: 130 }}>
            Después de (días)
            <NumeroInput tipo="entero" max={60} value={c.dias_sin_respuesta} onChange={(n) => setC({ ...c, dias_sin_respuesta: n ?? 5 })} />
          </label>
        </div>
        <div className="row" style={{ alignItems: "flex-end" }}>
          <label className="check grow">
            <input type="checkbox" checked={c.aviso_vigencia ?? true} onChange={(e) => setC({ ...c, aviso_vigencia: e.target.checked })} />
            Propuesta enviada por vencer: aviso al responsable y tarea para renovarla o cerrarla
          </label>
          <label style={{ width: 130 }}>
            Días antes
            <NumeroInput tipo="entero" max={30} value={c.dias_aviso_vigencia ?? 5} onChange={(n) => setC({ ...c, dias_aviso_vigencia: n ?? 5 })} />
          </label>
        </div>
      </fieldset>
      <div className="row">
        <label className="grow">
          Remitente de los correos
          <input value={c.remitente_avisos} maxLength={200} placeholder="CRM PAIH <onboarding@resend.dev>" onChange={(e) => setC({ ...c, remitente_avisos: e.target.value })} />
          {CORREO_PUBLICO.test(c.remitente_avisos) && <small className="note">Un Gmail u otro correo personal no sirve como remitente: se usará onboarding@resend.dev y las respuestas le llegarán a este correo.</small>}
        </label>
        <label className="grow">Dirección del CRM (para el enlace)<input value={c.url_crm} placeholder="https://crm.paih.co" maxLength={200} onChange={(e) => setC({ ...c, url_crm: e.target.value })} /></label>
      </div>
      <ErrorBox error={error} />
      {msg && <div className="okbox">{msg}</div>}
      <div className="actions">
        <button type="button" className="primary" onClick={guardar}>Guardar avisos</button>
        <button type="button" onClick={probar}>Enviarme un correo de prueba</button>
        <button type="button" onClick={enviarAhora}>Enviar ahora</button>
      </div>
      {diag.data ? <DiagnosticoAvisos d={diag.data as EstadoAvisos} /> : null}
      {avisos.length > 0 && (
        <table>
          <thead><tr><th>Últimos avisos</th><th>Para</th><th>Estado</th></tr></thead>
          <tbody>
            {avisos.map((a) => (
              <tr key={a.id} title={a.error || undefined}>
                <td>{a.asunto}<br /><small className="note">{new Date(a.creado_en).toLocaleString("es-CO")}</small></td>
                <td>{a.correo}</td>
                <td>
                  {ESTADO_AVISO[a.estado]}
                  {a.intentos > 0 && a.estado !== "enviado" ? ` (intento ${a.intentos} de 3)` : ""}
                  {a.estado !== "enviado" && a.error ? <><br /><small className="note">{explicarError(a.error)}</small></> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

/** Guía por etapa: consejo, criterios para avanzar y seguimientos automáticos. Solo la dirección la edita. */
function Guia() {
  const { puedeAprobar } = useSession();
  const q = useQuery(() => supabase.from("guia_etapas").select("*"), []);
  const [et, setEt] = useState<Etapa>("prospecto");
  const [g, setG] = useState<GuiaEtapa | null>(null);
  const [criterios, setCriterios] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const x = ((q.data as GuiaEtapa[] | null) ?? []).find((y) => y.etapa === et) ?? null;
    setG(x ? { ...x, cadencia: x.cadencia.map((p) => ({ ...p, hasta_respuesta: !!p.hasta_respuesta })) } : null);
    setCriterios(x ? x.criterios.join("\n") : "");
    setMsg("");
    setError("");
  }, [q.data, et]);
  if (!puedeAprobar) return null;
  const setPaso = (i: number, cambio: Partial<PasoCadencia>) =>
    g && setG({ ...g, cadencia: g.cadencia.map((p, j) => (j === i ? { ...p, ...cambio } : p)) });
  const guardar = async () => {
    if (!g) return;
    setMsg("");
    setError("");
    const lista = criterios.split("\n").map((c) => c.trim()).filter(Boolean);
    if (lista.length > 10) return setError("Máximo 10 criterios por etapa.");
    if (lista.some((c) => c.length > 200)) return setError("Cada criterio puede tener hasta 200 caracteres.");
    const cadencia = g.cadencia
      .filter((p) => p.titulo.trim())
      .map((p) => ({ dias: Math.min(90, Math.max(0, Math.round(p.dias || 0))), titulo: p.titulo.trim().slice(0, 200), tipo: p.tipo, hasta_respuesta: p.hasta_respuesta }));
    const { error } = await supabase
      .from("guia_etapas")
      .update({ consejo: g.consejo.slice(0, 2000), criterios: lista, cadencia, activa: g.activa, actualizado_en: new Date().toISOString() })
      .eq("etapa", g.etapa);
    if (error) return setError(errorText(error));
    setMsg("Guardado. Los seguimientos nuevos aplican a las oportunidades que entren a esta etapa desde ahora.");
    q.reload();
  };
  return (
    <Panel titulo="Guía de venta por etapa" color="rad">
      <ErrorBox error={q.error} reintentar={q.reload} />
      <div className="row">
        <label className="grow">
          Etapa
          <select value={et} onChange={(e) => setEt(e.target.value as Etapa)}>
            {ETAPAS_ABIERTAS.map((e) => (
              <option key={e.id} value={e.id}>
                {e.nombre}
              </option>
            ))}
          </select>
        </label>
        {g && (
          <label className="check" style={{ paddingBottom: 8 }}>
            <input type="checkbox" checked={g.activa} onChange={(e) => setG({ ...g, activa: e.target.checked })} /> Crear los seguimientos automáticos
          </label>
        )}
      </div>
      {g && (
        <>
          <label>
            Consejo para el comercial
            <textarea value={g.consejo} maxLength={2000} onChange={(e) => setG({ ...g, consejo: e.target.value })} />
          </label>
          <label>
            Qué debe estar listo para avanzar (uno por línea, máximo 10)
            <textarea value={criterios} onChange={(e) => setCriterios(e.target.value)} />
          </label>
          <b className="guia-sub">Seguimientos que se agendan al entrar en la etapa</b>
          <div className="tablebox">
            <table className="cadencia-tabla">
              <thead>
                <tr>
                  <th style={{ width: 70 }}>Día</th>
                  <th>Tarea</th>
                  <th style={{ width: 120 }}>Tipo</th>
                  <th style={{ width: 110 }} title="Se cancela sola cuando el cliente responde">Hasta que responda</th>
                  <th style={{ width: 40 }} />
                </tr>
              </thead>
              <tbody>
                {g.cadencia.map((p, i) => (
                  <tr key={i}>
                    <td>
                      <NumeroInput tipo="entero" max={90} value={p.dias} onChange={(n) => setPaso(i, { dias: n ?? 0 })} aria-label="Días después de entrar" />
                    </td>
                    <td>
                      <input value={p.titulo} maxLength={200} onChange={(e) => setPaso(i, { titulo: e.target.value })} aria-label="Tarea" />
                    </td>
                    <td>
                      <select value={p.tipo} onChange={(e) => setPaso(i, { tipo: e.target.value as PasoCadencia["tipo"] })} aria-label="Tipo">
                        {Object.entries(TIPOS_TAREA).map(([k, t]) => (
                          <option key={k} value={k}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ textAlign: "center" }}>
                      <input type="checkbox" style={{ width: "auto" }} checked={p.hasta_respuesta} onChange={(e) => setPaso(i, { hasta_respuesta: e.target.checked })} aria-label="Hasta que responda" />
                    </td>
                    <td>
                      <button type="button" className="ghost danger" aria-label="Quitar" onClick={() => setG({ ...g, cadencia: g.cadencia.filter((_, j) => j !== i) })}>
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {g.cadencia.length < 10 && (
            <button type="button" style={{ alignSelf: "flex-start" }} onClick={() => setG({ ...g, cadencia: [...g.cadencia, { dias: 1, titulo: "", tipo: "llamada", hasta_respuesta: true }] })}>
              Agregar seguimiento
            </button>
          )}
          <ErrorBox error={error} />
          {msg && <div className="okbox">{msg}</div>}
          <div className="actions">
            <button type="button" className="primary" onClick={guardar}>Guardar guía</button>
          </div>
        </>
      )}
    </Panel>
  );
}

/** Plantillas de correo: el gerente comercial las crea y edita; el equipo las usa desde la oportunidad. */
function Plantillas() {
  const { puedeAprobar } = useSession();
  const q = useQuery(() => supabase.from("plantillas_correo").select("*").order("orden").order("nombre"), []);
  const [ed, setEd] = useState<Partial<PlantillaCorreo> | null>(null);
  const [msg, setMsg] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const lista = (q.data as PlantillaCorreo[] | null) ?? [];

  const guardar = async () => {
    if (!ed) return;
    if (!ed.nombre?.trim() || !ed.asunto?.trim() || !ed.cuerpo?.trim()) return setMsg("Escriba el nombre, el asunto y el texto.");
    setOcupado(true);
    const fila = { nombre: ed.nombre, etapa: ed.etapa || null, asunto: ed.asunto, cuerpo: ed.cuerpo, activa: ed.activa ?? true, orden: ed.orden ?? (lista.length + 1) * 10 };
    const { error } = ed.id ? await supabase.from("plantillas_correo").update(fila).eq("id", ed.id) : await supabase.from("plantillas_correo").insert(fila);
    setOcupado(false);
    if (error) return setMsg("No se guardó: " + errorText(error));
    setMsg("Plantilla guardada.");
    setEd(null);
    q.reload();
  };

  return (
    <Panel titulo={`Plantillas de correo (${lista.length})`} color="adm" accion={puedeAprobar && !ed ? <button type="button" onClick={() => { setMsg(""); setEd({ activa: true }); }}>Nueva plantilla</button> : undefined}>
      <ErrorBox error={q.error} reintentar={q.reload} />
      <p className="note" style={{ marginTop: 0 }}>Se usan desde la oportunidad con «Escribir correo». El CRM llena los datos del cliente y el correo sale desde la cuenta de cada comercial.</p>
      {ed ? (
        <div className="plantilla-edit">
          <div className="row">
            <label className="grow">
              Nombre
              <input value={ed.nombre ?? ""} onChange={(e) => setEd({ ...ed, nombre: e.target.value })} maxLength={80} />
            </label>
            <label className="grow">
              Etapa sugerida
              <select value={ed.etapa ?? ""} onChange={(e) => setEd({ ...ed, etapa: (e.target.value || null) as PlantillaCorreo["etapa"] })}>
                <option value="">Cualquiera</option>
                {ETAPAS.map((x) => (
                  <option key={x.id} value={x.id}>{x.nombre}</option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Asunto
            <input value={ed.asunto ?? ""} onChange={(e) => setEd({ ...ed, asunto: e.target.value })} maxLength={200} />
          </label>
          <label>
            Texto
            <textarea value={ed.cuerpo ?? ""} onChange={(e) => setEd({ ...ed, cuerpo: e.target.value })} rows={10} maxLength={5000} />
          </label>
          <p className="note">Datos que se llenan solos: {VARIABLES.map(([k, d]) => <code key={k} title={d}>{`{{${k}}}`} </code>)}</p>
          <label className="check">
            <input type="checkbox" checked={ed.activa ?? true} onChange={(e) => setEd({ ...ed, activa: e.target.checked })} /> Activa
          </label>
          <div className="actions">
            <button type="button" className="btn" onClick={() => setEd(null)} disabled={ocupado}>Cancelar</button>
            <button type="button" className="btn primary" onClick={guardar} disabled={ocupado}>{ocupado ? "Guardando…" : "Guardar plantilla"}</button>
          </div>
        </div>
      ) : (
        <ul className="tasks">
          {lista.map((p) => (
            <li key={p.id}>
              <div className="tt">
                <b>{p.nombre}</b>
                <div className="meta">
                  <span>{p.etapa ? etapaDe(p.etapa).nombre : "Cualquier etapa"}</span>
                  <span>{p.asunto}</span>
                  {!p.activa && <span className="pill">Inactiva</span>}
                </div>
              </div>
              {puedeAprobar && <button type="button" className="btn" onClick={() => { setMsg(""); setEd(p); }}>Editar</button>}
            </li>
          ))}
        </ul>
      )}
      {msg && <div className="okbox" role="status">{msg}</div>}
    </Panel>
  );
}

interface PasoImplementacion {
  dias: number;
  titulo: string;
  tipo: string;
}

/** Postventa: tareas de implementación al ganar y aviso de renovación anual. */
function Postventa() {
  const { puedeAprobar } = useSession();
  const q = useQuery(() => supabase.from("configuracion").select("tareas_implementacion,dias_aviso_renovacion").eq("id", 1).maybeSingle(), []);
  const [pasos, setPasos] = useState<PasoImplementacion[] | null>(null);
  const [dias, setDias] = useState(60);
  const [msg, setMsg] = useState("");
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    const d = q.data as { tareas_implementacion?: PasoImplementacion[]; dias_aviso_renovacion?: number } | null;
    if (!d) return;
    setPasos(d.tareas_implementacion ?? []);
    setDias(d.dias_aviso_renovacion ?? 60);
  }, [q.data]);
  if (!pasos) return <Panel titulo="Postventa" color="rad"><ErrorBox error={q.error} reintentar={q.reload} /></Panel>;

  const cambiar = (i: number, c: Partial<PasoImplementacion>) => setPasos(pasos.map((p, j) => (j === i ? { ...p, ...c } : p)));
  const guardar = async () => {
    const limpios = pasos.filter((p) => p.titulo.trim()).map((p) => ({ dias: Math.max(0, Math.min(365, Math.round(p.dias))), titulo: p.titulo.trim(), tipo: p.tipo }));
    setOcupado(true);
    const { error } = await supabase.from("configuracion").update({ tareas_implementacion: limpios, dias_aviso_renovacion: Math.max(15, Math.min(180, Math.round(dias))) }).eq("id", 1);
    setOcupado(false);
    setMsg(error ? "No se guardó: " + errorText(error) : "Postventa guardada.");
    if (!error) q.reload();
  };

  return (
    <Panel titulo="Postventa" color="rad">
      <p className="note" style={{ marginTop: 0 }}>Al ganar una oportunidad se agendan estas tareas, contadas desde el inicio del servicio, para el responsable.</p>
      <fieldset className="pasos-postventa" disabled={!puedeAprobar}>
        {pasos.map((p, i) => (
          <div key={i} className="paso">
            <label className="dia">
              Día
              <NumeroInput tipo="entero" max={365} value={p.dias} onChange={(n) => cambiar(i, { dias: n ?? 0 })} />
            </label>
            <label className="grow">
              Tarea
              <input value={p.titulo} onChange={(e) => cambiar(i, { titulo: e.target.value })} maxLength={300} />
            </label>
            <label>
              Tipo
              <select value={p.tipo} onChange={(e) => cambiar(i, { tipo: e.target.value })}>
                {Object.entries(TIPOS_TAREA).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </label>
            <button type="button" className="quitar" aria-label="Quitar tarea" onClick={() => setPasos(pasos.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        {pasos.length < 20 && (
          <button type="button" className="btn" onClick={() => setPasos([...pasos, { dias: (pasos.at(-1)?.dias ?? 0) + 7, titulo: "", tipo: "llamada" }])}>Agregar tarea</button>
        )}
        <label style={{ marginTop: 10, maxWidth: 320 }}>
          Abrir la oportunidad de renovación con estos días de anticipación
          <NumeroInput tipo="entero" max={180} value={dias} onChange={(n) => setDias(n ?? 60)} />
        </label>
      </fieldset>
      {puedeAprobar ? (
        <div className="actions">
          <button type="button" className="btn primary" onClick={guardar} disabled={ocupado}>{ocupado ? "Guardando…" : "Guardar postventa"}</button>
        </div>
      ) : (
        <p className="note">Solo el gerente comercial la cambia.</p>
      )}
      {msg && <div className="okbox" role="status">{msg}</div>}
    </Panel>
  );
}

/** Probabilidad por etapa: la fija de siempre o la conversión real del equipo. */
function Probabilidad() {
  const { puedeAprobar } = useSession();
  const conv = useQuery(() => supabase.from("conversion_etapas").select("*").order("orden"), []);
  const conf = useQuery(() => supabase.from("configuracion").select("probabilidad_real").eq("id", 1).maybeSingle(), []);
  const [msg, setMsg] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const real = !!(conf.data as { probabilidad_real?: boolean } | null)?.probabilidad_real;
  const filas = (conv.data as ConversionEtapa[] | null) ?? [];
  const conDatos = filas.filter((f) => f.suficiente).length;

  const cambiar = async (v: boolean) => {
    setOcupado(true);
    const { error } = await supabase.from("configuracion").update({ probabilidad_real: v }).eq("id", 1);
    setOcupado(false);
    if (error) return setMsg("No se guardó: " + errorText(error));
    setMsg(v ? "Las oportunidades que cambien de etapa usarán la probabilidad real." : "Se volvió a la probabilidad fija.");
    conf.reload();
  };
  const aplicar = async () => {
    if (!confirm("¿Poner la probabilidad sugerida a todas las oportunidades abiertas? Se reemplaza la que cada comercial haya escrito a mano.")) return;
    setOcupado(true);
    const { data, error } = await supabase.rpc("aplicar_probabilidad_real");
    setOcupado(false);
    setMsg(error ? "No se aplicó: " + errorText(error) : `Probabilidad actualizada en ${data} oportunidades abiertas.`);
  };

  return (
    <Panel titulo="Probabilidad por etapa" color="fact">
      <ErrorBox error={conv.error || conf.error} reintentar={conv.reload} />
      <p className="note" style={{ marginTop: 0 }}>
        De las oportunidades cerradas en los últimos 24 meses que llegaron a cada etapa, cuántas se ganaron. Se usa solo cuando hay 5 o más cerradas en esa etapa.
      </p>
      <table className="tabla-pronostico compacta">
        <thead>
          <tr>
            <th>Etapa</th>
            <th>Fija</th>
            <th>Real</th>
            <th>Cerradas</th>
          </tr>
        </thead>
        <tbody>
          {filas.map((f) => (
            <tr key={f.etapa}>
              <td>{etapaDe(f.etapa).nombre}</td>
              <td>{f.probabilidad_fija} %</td>
              <td>
                {f.probabilidad_real === null ? <span className="note">—</span> : <b>{f.probabilidad_real} %</b>}
                {f.probabilidad_real !== null && !f.suficiente && <div className="note">pocos datos</div>}
              </td>
              <td>{f.ganadas} ganadas de {f.cerradas}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <label className="check" style={{ marginTop: 10 }}>
        <input type="checkbox" checked={real} disabled={!puedeAprobar || ocupado} onChange={(e) => cambiar(e.target.checked)} /> Usar la probabilidad real al cambiar de etapa
      </label>
      {real && conDatos === 0 && <div className="warnbox">Aún no hay etapas con datos suficientes: mientras tanto se usa la fija.</div>}
      {puedeAprobar && real && (
        <div className="actions" style={{ marginTop: 8 }}>
          <button type="button" className="btn" onClick={aplicar} disabled={ocupado}>Aplicar a las oportunidades abiertas</button>
        </div>
      )}
      {!puedeAprobar && <p className="note">Solo el gerente comercial la cambia.</p>}
      {msg && <div className="okbox" role="status">{msg}</div>}
    </Panel>
  );
}

/** Respuesta automática a quien llena el formulario de contacto de la web. */
function RespuestaContacto() {
  const { puedeAprobar, perfil } = useSession();
  const q = useQuery(() => supabase.from("configuracion").select("*").eq("id", 1).single(), []);
  const [c, setC] = useState<Config | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (q.data) setC(q.data as Config);
  }, [q.data]);
  if (!puedeAprobar) return null;
  if (!c) return <Panel titulo="Respuesta al formulario de contacto" color="teal"><ErrorBox error={q.error} reintentar={q.reload} /></Panel>;
  const remitente = c.remitente_avisos.trim();
  const sinDominio = CORREO_PUBLICO.test(remitente) || /@resend\.dev/i.test(remitente) || !/@/.test(remitente);
  const guardar = async () => {
    setMsg("");
    setError("");
    if (!c.respuesta_asunto.trim() || !c.respuesta_texto.trim()) return setError("Escriba el asunto y el texto de la respuesta.");
    const { error } = await supabase
      .from("configuracion")
      .update({ respuesta_contacto: c.respuesta_contacto, respuesta_asunto: c.respuesta_asunto.trim(), respuesta_texto: c.respuesta_texto.trim(), actualizado_en: new Date().toISOString() })
      .eq("id", 1);
    if (error) return setError(errorText(error));
    setMsg("Guardado.");
  };
  const ejemplo = (t: string) =>
    t
      .replaceAll("{{nombre}}", "Laura")
      .replaceAll("{{entidad}}", "Clínica San Rafael")
      .replaceAll("{{comercial_cargo}}", perfil?.cargo || "asesor comercial")
      .replaceAll("{{comercial_correo}}", perfil?.correo ?? "")
      .replaceAll("{{comercial}}", perfil?.nombre || "El equipo comercial");
  return (
    <Panel titulo="Respuesta al formulario de contacto" color="teal">
      <label className="check">
        <input type="checkbox" checked={c.respuesta_contacto} onChange={(e) => setC({ ...c, respuesta_contacto: e.target.checked })} />
        Responder en el momento a quien llena el formulario, a nombre del comercial que lo atiende
      </label>
      <p className="note" style={{ margin: 0 }}>
        Las respuestas del prospecto le llegan al comercial. Variables: {"{{nombre}}"}, {"{{entidad}}"}, {"{{comercial}}"}, {"{{comercial_cargo}}"} y {"{{comercial_correo}}"}.
      </p>
      {sinDominio && c.respuesta_contacto && (
        <div className="error">
          Para escribirle a personas de fuera, el remitente de los avisos debe ser un correo de un dominio propio verificado en Resend (por ejemplo, avisos@paih.co). Mientras tanto la respuesta no sale; el resto de avisos sigue igual.
        </div>
      )}
      <label>
        Asunto
        <input value={c.respuesta_asunto} maxLength={200} onChange={(e) => setC({ ...c, respuesta_asunto: e.target.value })} />
      </label>
      <label>
        Texto
        <textarea rows={12} maxLength={4000} value={c.respuesta_texto} onChange={(e) => setC({ ...c, respuesta_texto: e.target.value })} />
      </label>
      <details>
        <summary>Ver cómo le llega al prospecto</summary>
        <pre className="vista-correo"><b>{ejemplo(c.respuesta_asunto)}</b>{"\n\n" + ejemplo(c.respuesta_texto)}</pre>
      </details>
      <p className="note" style={{ margin: 0 }}>
        Para saber qué campaña trae clientes, comparta el formulario con enlaces como <code>/contacto?utm_source=linkedin&amp;utm_campaign=lanzamiento</code>. El origen queda en la solicitud y en Informes.
      </p>
      <ErrorBox error={error} />
      {msg && <div className="okbox">{msg}</div>}
      <div className="actions">
        <button type="button" className="primary" onClick={guardar}>Guardar respuesta</button>
      </div>
    </Panel>
  );
}

type FilaPermiso = { rol: Rol; permiso: Permiso; permitido: boolean };
const ROLES_EDITABLES: Rol[] = ["comercial", "director"];

/** Matriz rol × permiso. Solo el administrador la edita; el administrador siempre tiene todo. */
function RolesPermisos() {
  const { recargarPermisos } = useSession();
  const q = useQuery(() => supabase.from("permisos_rol").select("rol, permiso, permitido"), []);
  const [filas, setFilas] = useState<FilaPermiso[]>([]);
  const [guardando, setGuardando] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (q.data) setFilas(q.data as FilaPermiso[]);
  }, [q.data]);
  const valor = (rol: Rol, permiso: Permiso) => filas.find((f) => f.rol === rol && f.permiso === permiso)?.permitido ?? false;
  const cambiar = async (rol: Rol, permiso: Permiso, permitido: boolean) => {
    setError("");
    setGuardando(rol + permiso);
    setFilas((fs) => fs.map((f) => (f.rol === rol && f.permiso === permiso ? { ...f, permitido } : f)));
    const { error } = await supabase.from("permisos_rol").update({ permitido }).eq("rol", rol).eq("permiso", permiso);
    setGuardando("");
    if (error) {
      setError(errorText(error));
      q.reload();
    }
    recargarPermisos();
  };
  if (q.error) {
    return (
      <Panel titulo="Roles y permisos" color="adm">
        <ErrorBox error={q.error} reintentar={q.reload} />
        <p className="note">Si dice que la tabla no existe, falta ejecutar en Supabase la migración <code>20270110000000_permisos_roles.sql</code>.</p>
      </Panel>
    );
  }
  return (
    <Panel titulo="Roles y permisos" color="adm">
      <p className="note">
        Marque qué puede ver y hacer cada rol. Los cambios se guardan solos y aplican la próxima vez que la persona abra el CRM. El
        <b> Administrador</b> siempre tiene todo, para que nadie quede por fuera. Las reglas se aplican también en la base de datos: quitar
        una casilla oculta la opción y bloquea sus datos.
      </p>
      <div className="tablebox">
        <table style={{ minWidth: 520 }}>
          <thead>
            <tr>
              <th>Opción</th>
              {ROLES_EDITABLES.map((r) => <th key={r} style={{ textAlign: "center" }}>{ROLES[r]}</th>)}
              <th style={{ textAlign: "center" }}>{ROLES.admin}</th>
            </tr>
          </thead>
          <tbody>
            {CATALOGO.map((g) => (
              <Fragment key={g.grupo}>
                <tr><td colSpan={ROLES_EDITABLES.length + 2}><b>{g.grupo}</b></td></tr>
                {g.items.map((it) => (
                  <tr key={it.id}>
                    <td>
                      {it.titulo}
                      <div className="note">{it.ayuda}</div>
                    </td>
                    {ROLES_EDITABLES.map((r) => (
                      <td key={r} style={{ textAlign: "center" }}>
                        <input
                          type="checkbox"
                          style={{ width: "auto" }}
                          checked={valor(r, it.id)}
                          disabled={guardando === r + it.id}
                          onChange={(e) => cambiar(r, it.id, e.target.checked)}
                          aria-label={`${it.titulo}: ${ROLES[r]}`}
                        />
                      </td>
                    ))}
                    <td style={{ textAlign: "center" }}>
                      <input type="checkbox" style={{ width: "auto" }} checked disabled aria-label={`${it.titulo}: ${ROLES.admin} (siempre)`} />
                    </td>
                  </tr>
                ))}
              </Fragment>
            ))}
            <tr>
              <td>
                Usuarios y permisos
                <div className="note">Invitar, activar, cambiar el rol de las personas y editar esta tabla.</div>
              </td>
              {ROLES_EDITABLES.map((r) => <td key={r} style={{ textAlign: "center" }}>—</td>)}
              <td style={{ textAlign: "center" }}>
                <input type="checkbox" style={{ width: "auto" }} checked disabled aria-label="Usuarios y permisos: solo el administrador" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <ErrorBox error={error} />
      <p className="note">
        <b>Importar</b> y <b>Exportar</b> se controlan en la pantalla; el resto también lo bloquea la base de datos. «Mi perfil» y el Inicio los
        ve siempre todo el equipo.
      </p>
    </Panel>
  );
}

export default function Configuracion() {
  const { esAdmin, puede } = useSession();
  const negocio = puede("configuracion");
  return (
    <>
      <div className="page-head"><h1>Configuración</h1></div>
      {esAdmin && <RolesPermisos />}
      <div className="grid2">
        <div className="stack">{(esAdmin || negocio) && <Equipo />}{negocio && <><Reglas /><Guia /><Plantillas /></>}</div>
        <div className="stack"><MiPerfil />{negocio && <><Probabilidad /><Postventa />{puede("comisiones") && <ComisionesConfig />}<Reparto /><Avisos /><RespuestaContacto /></>}</div>
      </div>
    </>
  );
}
