import { Fragment, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import type { Perfil, Rol } from "../lib/types";
import { CATALOGO, PERMISOS_POR_DEFECTO, ROLES, ROLES_AYUDA, type Permiso } from "../lib/permisos";
import { nombreCompletoValido } from "../components/CompletarPerfil";
import { ErrorBox, Interruptor, Panel, Pestanas } from "../components/ui";
import { Auditoria } from "../components/Auditoria";
import { useConfirmar } from "../components/Confirmar";

type PestanaId = "usuarios" | "roles" | "auditoria" | "bitacora" | "revision";
type FilaPermiso = { rol: Rol; permiso: Permiso; permitido: boolean };
type Chequeo = { id: string; titulo: string; estado: "ok" | "aviso" | "riesgo"; detalle: string };
type Registro = { id: number; creado_en: string; actor_id: string | null; accion: string; objetivo: string; detalle: Record<string, unknown> };

const ROLES_EDITABLES: Rol[] = ["comercial", "director"];
const ORDEN_ROLES: Rol[] = ["admin", "director", "comercial"];

function iniciales(p: Perfil) {
  const base = (p.nombre || p.correo).trim();
  return base.split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase() ?? "").join("") || "?";
}

function RolChip({ rol }: { rol: Rol }) {
  return <span className={`rol-chip rol-${rol}`}>{ROLES[rol]}</span>;
}

/* ------------------------------------------------------------------ Usuarios */
function Usuarios() {
  const { confirmar: preguntar } = useConfirmar();
  const { perfiles, perfil, recargarPerfiles } = useSession();
  const [error, setError] = useState("");
  const [buscar, setBuscar] = useState("");
  const [verInactivos, setVerInactivos] = useState(true);
  const [editando, setEditando] = useState<{ id: string; nombre: string; cargo: string } | null>(null);
  const [correo, setCorreo] = useState("");
  const [invitando, setInvitando] = useState(false);
  const [invitado, setInvitado] = useState("");

  const invitar = async () => {
    setError("");
    setInvitado("");
    setInvitando(true);
    try {
      const { data } = await supabase.auth.getSession();
      const r = await fetch("/api/invitar", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
        body: JSON.stringify({ correo: correo.trim() }),
      });
      const res = (await r.json().catch(() => ({}))) as { ok?: boolean; correo?: string; error?: string };
      if (!r.ok || !res.ok) return setError(res.error || "No se pudo enviar la invitación.");
      setInvitado(res.correo || correo.trim());
      setCorreo("");
    } catch {
      setError("No hay conexión con el servidor. Intente de nuevo.");
    } finally {
      setInvitando(false);
    }
  };

  const cambiar = async (id: string, datos: { rol?: Rol; activo?: boolean; nombre?: string; cargo?: string }, confirmar?: string) => {
    if (confirmar && !(await preguntar({ titulo: "Confirmar cambio", mensaje: confirmar, textoAceptar: "Sí, cambiar" }))) return;
    setError("");
    const { error } = await supabase.from("perfiles").update(datos).eq("id", id);
    if (error) setError(errorText(error));
    recargarPerfiles();
  };
  const guardarDatos = async () => {
    if (!editando) return;
    const p = perfiles.find((x) => x.id === editando.id);
    if (!nombreCompletoValido(editando.nombre, p?.correo)) return setError("Escriba el nombre completo: nombre y apellido.");
    if (!editando.cargo.trim()) return setError("Escriba el cargo.");
    await cambiar(editando.id, { nombre: editando.nombre.trim().replace(/\s+/g, " "), cargo: editando.cargo.trim() });
    setEditando(null);
  };

  const q = buscar.trim().toLowerCase();
  const lista = perfiles
    .filter((p) => verInactivos || p.activo)
    .filter((p) => !q || `${p.nombre} ${p.correo} ${p.cargo}`.toLowerCase().includes(q))
    .sort((a, b) => Number(b.activo) - Number(a.activo) || ORDEN_ROLES.indexOf(a.rol) - ORDEN_ROLES.indexOf(b.rol) || a.nombre.localeCompare(b.nombre));

  return (
    <div className="stack">
      <Panel titulo={`Usuarios (${perfiles.filter((p) => p.activo).length} activos de ${perfiles.length})`} color="rad">
        <div className="toolbar" style={{ marginBottom: 10 }}>
          <label className="search grow">Buscar<input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Nombre, correo o cargo" /></label>
          <label className="check"><input type="checkbox" style={{ width: "auto" }} checked={verInactivos} onChange={(e) => setVerInactivos(e.target.checked)} /> Mostrar desactivados</label>
        </div>
        <div className="tablebox">
          <table style={{ minWidth: 640 }}>
            <thead><tr><th>Persona</th><th>Rol</th><th style={{ textAlign: "center" }}>Puede entrar</th><th /></tr></thead>
            <tbody>
              {lista.map((p) => {
                const yo = p.id === perfil?.id;
                return (
                  <tr key={p.id} className={p.activo ? "" : "inactiva"}>
                    <td>
                      {editando?.id === p.id ? (
                        <div className="row" style={{ alignItems: "end" }}>
                          <label className="grow">Nombre completo<input value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} /></label>
                          <label className="grow">Cargo<input value={editando.cargo} onChange={(e) => setEditando({ ...editando, cargo: e.target.value })} /></label>
                          <button type="button" className="primary small" onClick={guardarDatos}>Guardar</button>
                          <button type="button" className="small" onClick={() => setEditando(null)}>Cancelar</button>
                        </div>
                      ) : (
                        <div className="persona">
                          <span className={`avatar rol-${p.rol}`} aria-hidden="true">{iniciales(p)}</span>
                          <div style={{ minWidth: 0 }}>
                            <b>{p.nombre || "(sin nombre)"}</b>{yo && <span className="chip" style={{ marginLeft: 6 }}>Usted</span>}
                            <div className="note">{p.correo}{p.cargo ? " · " + p.cargo : " · sin cargo"}</div>
                          </div>
                        </div>
                      )}
                    </td>
                    <td style={{ minWidth: 190 }}>
                      {yo ? (
                        <><RolChip rol={p.rol} /><div className="note">Otro administrador puede cambiarlo.</div></>
                      ) : (
                        <select
                          value={p.rol}
                          onChange={(e) => {
                            const r = e.target.value as Rol;
                            cambiar(p.id, { rol: r }, r === "admin" ? `¿Dar a ${p.nombre || p.correo} el rol Administrador? Podrá cambiar usuarios y permisos.` : undefined);
                          }}
                          aria-label={"Rol de " + (p.nombre || p.correo)}
                        >
                          {ORDEN_ROLES.map((k) => <option key={k} value={k}>{ROLES[k]}</option>)}
                        </select>
                      )}
                    </td>
                    <td style={{ textAlign: "center", verticalAlign: "middle" }}>
                      <Interruptor
                        checked={p.activo}
                        disabled={yo}
                        etiqueta={`${p.nombre || p.correo} puede entrar`}
                        onChange={(v) => cambiar(p.id, { activo: v }, v ? undefined : `¿Desactivar a ${p.nombre || p.correo}? Conserva su historial pero no podrá entrar.`)}
                      />
                    </td>
                    <td style={{ textAlign: "right", verticalAlign: "middle" }}>
                      {editando?.id !== p.id && (
                        <button type="button" className="small" onClick={() => setEditando({ id: p.id, nombre: p.nombre, cargo: p.cargo })}>Editar datos</button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!lista.length && <tr><td colSpan={4} className="empty">Nadie coincide con la búsqueda.</td></tr>}
            </tbody>
          </table>
        </div>
        <ErrorBox error={error} />
      </Panel>
      <Panel titulo="Invitar a alguien" color="teal">
        <form
          className="row"
          style={{ alignItems: "end", marginBottom: 10 }}
          onSubmit={(e) => {
            e.preventDefault();
            invitar();
          }}
        >
          <label className="grow">Correo de la persona<input type="email" required maxLength={254} value={correo} onChange={(e) => setCorreo(e.target.value)} placeholder="nombre@empresa.co" /></label>
          <button type="submit" className="primary" disabled={invitando || !correo.trim()}>{invitando ? "Enviando…" : "Enviar invitación"}</button>
        </form>
        {invitado && <p className="note" role="status">Invitación enviada a <b>{invitado}</b>. Cuando cree su contraseña aparecerá en la lista como Vendedor.</p>}
        <ol style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 }}>
          <li>La persona recibe un correo, crea su contraseña y entra como <b>Vendedor</b>.</li>
          <li>Aquí le cambia el rol si hace falta. Lo que ve cada rol se define en <b>Roles y permisos</b>.</li>
          <li>Si el botón dice que falta la clave, también puede invitar en Supabase › <b>Authentication › Users › Invite user</b>.</li>
        </ol>
        <p className="note" style={{ marginTop: 8 }}>
          Desactive a quien ya no trabaje con PAIH: pierde el acceso de inmediato y conserva su historial. Nadie puede desactivarse ni
          cambiarse el rol a sí mismo, y siempre queda al menos un administrador activo. Cada invitación queda en la Bitácora.
        </p>
      </Panel>
    </div>
  );
}

/* --------------------------------------------------------- Roles y permisos */
function RolesPermisos() {
  const { confirmar } = useConfirmar();
  const { perfiles, recargarPermisos } = useSession();
  const q = useQuery(() => supabase.from("permisos_rol").select("rol, permiso, permitido"), []);
  const [filas, setFilas] = useState<FilaPermiso[]>([]);
  const [guardando, setGuardando] = useState("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (q.data) setFilas(q.data as FilaPermiso[]);
  }, [q.data]);
  const valor = (rol: Rol, permiso: Permiso) => filas.find((f) => f.rol === rol && f.permiso === permiso)?.permitido ?? false;
  const total = CATALOGO.reduce((n, g) => n + g.items.length, 0);

  const guardar = async (rol: Rol, permiso: Permiso, permitido: boolean) => {
    setError("");
    setMsg("");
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
  const restaurar = async (rol: Rol) => {
    if (!(await confirmar({ titulo: "Permisos por defecto", mensaje: `¿Volver a los permisos por defecto de ${ROLES[rol]}?`, textoAceptar: "Restaurar" }))) return;
    const defecto = PERMISOS_POR_DEFECTO[rol];
    const cambios = filas.filter((f) => f.rol === rol && f.permitido !== defecto.includes(f.permiso));
    for (const f of cambios) await guardar(rol, f.permiso, !f.permitido);
    setMsg(cambios.length ? `${ROLES[rol]}: ${cambios.length} permiso(s) restaurado(s).` : `${ROLES[rol]} ya tenía los permisos por defecto.`);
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
    <div className="stack">
      <div className="roles-cards">
        {ORDEN_ROLES.map((r) => {
          const n = r === "admin" ? total : filas.filter((f) => f.rol === r && f.permitido).length;
          const personas = perfiles.filter((p) => p.activo && p.rol === r).length;
          return (
            <div key={r} className={`rol-card rol-${r}`}>
              <h3>{ROLES[r]} <small>{personas} {personas === 1 ? "persona" : "personas"}</small></h3>
              <p className="note">{ROLES_AYUDA[r]}</p>
              <div className="row" style={{ alignItems: "center", justifyContent: "space-between" }}>
                <span className="chip">{n} de {total} permisos</span>
                {r !== "admin" && <button type="button" className="small" onClick={() => restaurar(r)}>Restaurar por defecto</button>}
              </div>
            </div>
          );
        })}
      </div>
      <Panel titulo="Qué puede ver y hacer cada rol" color="adm">
        <p className="note" style={{ marginBottom: 10 }}>
          Los cambios se guardan solos, quedan en la bitácora y aplican la próxima vez que la persona abra el CRM. Quitar un permiso oculta la
          opción <b>y</b> bloquea sus datos en la base de datos (salvo importar y exportar, que se controlan en la pantalla).
        </p>
        <div className="tablebox">
          <table className="matriz" style={{ minWidth: 640 }}>
            <thead>
              <tr>
                <th>Opción</th>
                {ROLES_EDITABLES.map((r) => <th key={r} className="rol">{ROLES[r]}</th>)}
                <th className="rol">{ROLES.admin}</th>
              </tr>
            </thead>
            <tbody>
              {CATALOGO.map((g) => (
                <Fragment key={g.grupo}>
                  <tr className="grupo"><td colSpan={ROLES_EDITABLES.length + 2}>{g.grupo}</td></tr>
                  {g.items.map((it) => (
                    <tr key={it.id}>
                      <td>{it.titulo}<div className="note">{it.ayuda}</div></td>
                      {ROLES_EDITABLES.map((r) => (
                        <td key={r} className="rol">
                          <Interruptor
                            checked={valor(r, it.id)}
                            disabled={guardando === r + it.id || !filas.some((f) => f.rol === r && f.permiso === it.id)}
                            onChange={(v) => guardar(r, it.id, v)}
                            etiqueta={`${it.titulo}: ${ROLES[r]}`}
                          />
                        </td>
                      ))}
                      <td className="rol"><Interruptor checked disabled etiqueta={`${it.titulo}: ${ROLES.admin} (siempre)`} /></td>
                    </tr>
                  ))}
                </Fragment>
              ))}
              <tr className="grupo"><td colSpan={ROLES_EDITABLES.length + 2}>Solo administrador</td></tr>
              <tr>
                <td>Seguridad<div className="note">Usuarios, roles, permisos, bitácora y revisión. No se puede delegar.</div></td>
                {ROLES_EDITABLES.map((r) => <td key={r} className="rol"><Interruptor checked={false} disabled etiqueta={`Seguridad: ${ROLES[r]} (nunca)`} /></td>)}
                <td className="rol"><Interruptor checked disabled etiqueta="Seguridad: Administrador (siempre)" /></td>
              </tr>
            </tbody>
          </table>
        </div>
        <ErrorBox error={error} />
        {msg && <div className="okbox" role="status">{msg}</div>}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ Bitácora */
const TIPOS: Record<string, { grupo: string; icono: string; color: string; texto: (r: Registro) => string }> = {
  usuario_invitado: { grupo: "usuarios", icono: "✉", color: "var(--m-rad)", texto: (r) => `Invitó a ${r.objetivo}` },
  usuario_nuevo: { grupo: "usuarios", icono: "+", color: "var(--m-rad)", texto: (r) => `Cuenta nueva: ${r.objetivo}` },
  usuario_rol: {
    grupo: "usuarios", icono: "⇄", color: "var(--m-adm)",
    texto: (r) => `Cambió el rol de ${r.objetivo}: ${ROLES[r.detalle.antes as Rol] ?? r.detalle.antes} → ${ROLES[r.detalle.despues as Rol] ?? r.detalle.despues}`,
  },
  usuario_activado: { grupo: "usuarios", icono: "✓", color: "var(--m-rad)", texto: (r) => `Activó la cuenta de ${r.objetivo}` },
  usuario_desactivado: { grupo: "usuarios", icono: "⊘", color: "var(--m-glo)", texto: (r) => `Desactivó la cuenta de ${r.objetivo}` },
  usuario_datos: { grupo: "usuarios", icono: "✎", color: "var(--m-inv)", texto: (r) => `Editó nombre o cargo de ${r.objetivo}` },
  permiso_dado: { grupo: "permisos", icono: "+", color: "var(--m-adm)", texto: (r) => `Dio a ${ROLES[r.objetivo as Rol] ?? r.objetivo} el permiso «${tituloPermiso(r.detalle.permiso)}»` },
  permiso_quitado: { grupo: "permisos", icono: "−", color: "var(--m-adm)", texto: (r) => `Quitó a ${ROLES[r.objetivo as Rol] ?? r.objetivo} el permiso «${tituloPermiso(r.detalle.permiso)}»` },
  eliminar_entidad: { grupo: "eliminaciones", icono: "✕", color: "var(--m-glo)", texto: (r) => `Eliminó la entidad ${r.objetivo}` },
  eliminar_oportunidad: { grupo: "eliminaciones", icono: "✕", color: "var(--m-glo)", texto: (r) => `Eliminó la oportunidad «${r.objetivo}»` },
  configuracion: { grupo: "configuracion", icono: "⚙", color: "var(--m-fact)", texto: (r) => `Cambió la configuración: ${r.objetivo}` },
  liquidacion_cerrada: { grupo: "comisiones", icono: "$", color: "var(--m-prod)", texto: (r) => `Cerró la liquidación de comisiones de ${r.objetivo}` },
  liquidacion_reabierta: { grupo: "comisiones", icono: "$", color: "var(--m-prod)", texto: (r) => `Reabrió la liquidación de comisiones de ${r.objetivo}` },
};
const GRUPOS = [
  { id: "", titulo: "Todo" }, { id: "usuarios", titulo: "Usuarios" }, { id: "permisos", titulo: "Permisos" },
  { id: "eliminaciones", titulo: "Eliminaciones" }, { id: "configuracion", titulo: "Configuración" }, { id: "comisiones", titulo: "Comisiones" },
];
function tituloPermiso(p: unknown) {
  for (const g of CATALOGO) for (const it of g.items) if (it.id === p) return it.titulo;
  return String(p);
}
const fechaHora = (s: string) =>
  new Date(s).toLocaleString("es-CO", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Bogota" });

function Bitacora() {
  const { nombre } = useSession();
  const [limite, setLimite] = useState(100);
  const [grupo, setGrupo] = useState("");
  const acciones = useMemo(() => Object.entries(TIPOS).filter(([, t]) => !grupo || t.grupo === grupo).map(([k]) => k), [grupo]);
  const q = useQuery(
    () => supabase.from("bitacora_seguridad").select("*").in("accion", acciones).order("creado_en", { ascending: false }).limit(limite),
    [limite, acciones],
  );
  const regs = (q.data as Registro[] | null) ?? [];
  return (
    <Panel titulo="Bitácora de seguridad">
      <div className="toolbar" style={{ marginBottom: 10, alignItems: "center" }}>
        <div className="segmento" role="group" aria-label="Filtrar bitácora">
          {GRUPOS.map((g) => (
            <button key={g.id} type="button" className={grupo === g.id ? "activo" : ""} onClick={() => setGrupo(g.id)}>{g.titulo}</button>
          ))}
        </div>
      </div>
      <ErrorBox error={q.error} reintentar={q.reload} />
      {q.error.includes("bitacora_seguridad") && (
        <p className="note">Falta ejecutar en Supabase la migración <code>20270201000000_seguridad_controles.sql</code>.</p>
      )}
      {!q.error && !regs.length && !q.loading && <div className="empty">Aún no hay cambios registrados.</div>}
      <ul className="bitacora">
        {regs.map((r) => {
          const t = TIPOS[r.accion];
          return (
            <li key={r.id}>
              <span className="icono" style={{ ["--c" as string]: t?.color ?? "var(--muted)" }} aria-hidden="true">{t?.icono ?? "•"}</span>
              <div>
                <div>{t ? t.texto(r) : `${r.accion}: ${r.objetivo}`}</div>
                <div className="note">por {r.actor_id ? nombre(r.actor_id) : "Supabase (editor SQL o proceso automático)"}</div>
              </div>
              <time dateTime={r.creado_en}>{fechaHora(r.creado_en)}</time>
            </li>
          );
        })}
      </ul>
      {regs.length >= limite && (
        <div className="actions" style={{ justifyContent: "center", marginTop: 10 }}>
          <button type="button" onClick={() => setLimite(limite + 100)}>Ver más</button>
        </div>
      )}
      <p className="note" style={{ marginTop: 10 }}>
        Se registran cambios de usuarios, roles, permisos, configuración, eliminaciones y cierres de comisiones. Nadie puede editar ni borrar
        la bitácora desde el CRM.
      </p>
    </Panel>
  );
}

/* ------------------------------------------------------------------ Revisión */
const MANUALES: { titulo: string; detalle: string }[] = [
  { titulo: "Registro abierto apagado", detalle: "En Supabase › Authentication › Sign In / Providers, «Allow new users to sign up» debe estar apagado: solo entra quien usted invite." },
  { titulo: "Verificación en dos pasos en sus cuentas", detalle: "Active la verificación en dos pasos en Supabase, GitHub y Cloudflare. Quien entra ahí puede cambiar todo." },
  { titulo: "Clave secreta fuera del navegador", detalle: "La clave «service_role» de Supabase nunca va en .env.local ni en una variable VITE_: solo como secreto (tipo Secret) SUPABASE_SERVICE_ROLE_KEY en Cloudflare, para invitar usuarios." },
  { titulo: "Copias de seguridad", detalle: "Con el plan Pro de Supabase hay copias diarias. Revise en Database › Backups que existan." },
  { titulo: "Contraseñas", detalle: "En Authentication › Policies exija mínimo 8 caracteres y active la revisión de contraseñas filtradas." },
];

function Revision({ onAvisos }: { onAvisos: (n: number) => void }) {
  const q = useQuery(() => supabase.rpc("revision_seguridad"), []);
  const lista = (q.data as Chequeo[] | null) ?? [];
  useEffect(() => {
    onAvisos(lista.filter((c) => c.estado !== "ok").length);
  }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const signo = { ok: "✓", aviso: "!", riesgo: "✕" } as const;
  return (
    <div className="grid2">
      <Panel titulo="Revisión automática" color="rad" accion={<button type="button" onClick={q.reload}>Revisar de nuevo</button>}>
        <ErrorBox error={q.error} reintentar={q.reload} />
        {q.error.includes("revision_seguridad") && (
          <p className="note">Falta ejecutar en Supabase la migración <code>20270201000000_seguridad_controles.sql</code>.</p>
        )}
        <ul className="chequeos">
          {lista.map((c) => (
            <li key={c.id} className={`chequeo ${c.estado}`}>
              <span className="estado" aria-label={c.estado}>{signo[c.estado]}</span>
              <div><b>{c.titulo}</b><div className="note">{c.detalle}</div></div>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel titulo="Revise usted en los paneles" color="teal">
        <p className="note" style={{ marginBottom: 8 }}>Estos controles viven fuera del CRM; el CRM no los puede comprobar.</p>
        <ul className="chequeos">
          {MANUALES.map((m) => (
            <li key={m.titulo} className="chequeo manual">
              <span className="estado" aria-hidden="true">?</span>
              <div><b>{m.titulo}</b><div className="note">{m.detalle}</div></div>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

/* -------------------------------------------------------------------- Página */
export default function Seguridad() {
  const { perfiles } = useSession();
  const [params, setParams] = useSearchParams();
  const [avisos, setAvisos] = useState(0);
  const activa = (["usuarios", "roles", "auditoria", "bitacora", "revision"].includes(params.get("pestana") ?? "") ? params.get("pestana") : "usuarios") as PestanaId;
  const revision = useQuery(() => supabase.rpc("revision_seguridad"), []);
  useEffect(() => {
    if (revision.data) setAvisos((revision.data as Chequeo[]).filter((c) => c.estado !== "ok").length);
  }, [revision.data]);

  const [conteo, setConteo] = useState<number | null>(null);
  useEffect(() => {
    supabase
      .from("bitacora_seguridad")
      .select("id", { count: "exact", head: true })
      .gte("creado_en", new Date(Date.now() - 7 * 864e5).toISOString())
      .then(({ count, error }) => setConteo(error ? null : count ?? 0));
  }, [activa]);

  const activos = perfiles.filter((p) => p.activo);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Seguridad</h1>
          <p className="sub">Usuarios, roles y permisos, auditoría de cambios y revisión. Solo la ve el administrador.</p>
        </div>
      </div>
      <div className="seg-kpis">
        <div className="seg-kpi" style={{ ["--c" as string]: "var(--m-rad)" }}><b>{activos.length}</b><span>usuarios activos · {perfiles.length - activos.length} desactivados</span></div>
        <div className="seg-kpi" style={{ ["--c" as string]: "var(--m-adm)" }}><b>{activos.filter((p) => p.rol === "admin").length}</b><span>administradores activos</span></div>
        <div className="seg-kpi" style={{ ["--c" as string]: "var(--m-inv)" }}><b>{conteo ?? "—"}</b><span>cambios en los últimos 7 días</span></div>
        <div className="seg-kpi" style={{ ["--c" as string]: avisos ? "#c98a12" : "var(--m-rad)" }}>
          <b>{revision.error ? "—" : avisos}</b><span>{avisos === 1 ? "punto por revisar" : "puntos por revisar"}</span>
        </div>
      </div>
      <Pestanas<PestanaId>
        etiqueta="Secciones de seguridad"
        activa={activa}
        onCambio={(id) => setParams({ pestana: id }, { replace: true })}
        pestanas={[
          { id: "usuarios", titulo: "Usuarios" },
          { id: "roles", titulo: "Roles y permisos" },
          { id: "auditoria", titulo: "Auditoría" },
          { id: "bitacora", titulo: "Bitácora de seguridad" },
          { id: "revision", titulo: "Revisión", aviso: avisos },
        ]}
      />
      <div role="tabpanel">
        {activa === "usuarios" && <Usuarios />}
        {activa === "roles" && <RolesPermisos />}
        {activa === "auditoria" && <Auditoria />}
        {activa === "bitacora" && <Bitacora />}
        {activa === "revision" && <Revision onAvisos={setAvisos} />}
      </div>
    </>
  );
}
