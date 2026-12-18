import { Fragment, useEffect, useMemo, useState } from "react";
import { Paginador, useTamanoPagina } from "../components/Paginacion";
import { useSearchParams } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import type { Rol } from "../lib/types";
import { CATALOGO, PERMISOS_POR_DEFECTO, ROLES, ROLES_AYUDA, type Permiso } from "../lib/permisos";
import { ErrorBox, Interruptor, Panel, Pestanas } from "../components/ui";
import { Auditoria } from "../components/Auditoria";
import { UsuariosAdmin } from "../components/UsuariosAdmin";
import { AccesoConfig } from "../components/AccesoConfig";
import { RegistroAccesos } from "../components/RegistroAccesos";
import { useConfirmar } from "../components/Confirmar";

type PestanaId = "usuarios" | "roles" | "acceso" | "auditoria" | "bitacora" | "revision";
type FilaPermiso = { rol: Rol; permiso: Permiso; permitido: boolean };
type Chequeo = { id: string; titulo: string; estado: "ok" | "aviso" | "riesgo"; detalle: string };
type Registro = { id: number; creado_en: string; actor_id: string | null; actor_nombre?: string; accion: string; objetivo: string; detalle: Record<string, unknown> };

const ROLES_EDITABLES: Rol[] = ["comercial", "director"];
const ORDEN_ROLES: Rol[] = ["admin", "director", "comercial"];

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
  usuario_invitado: { grupo: "usuarios", icono: "✉", color: "var(--m-rad)", texto: (r) => `Invitó a ${r.objetivo}${r.detalle.rol ? ` como ${ROLES[r.detalle.rol as Rol] ?? r.detalle.rol}` : ""}` },
  usuario_creado: {
    grupo: "usuarios", icono: "+", color: "var(--m-rad)",
    texto: (r) => `Creó la cuenta de ${r.objetivo} con contraseña inicial${r.detalle.rol ? ` como ${ROLES[r.detalle.rol as Rol] ?? r.detalle.rol}` : ""}`,
  },
  usuario_correo: { grupo: "usuarios", icono: "@", color: "var(--m-inv)", texto: (r) => `Cambió el correo de ${r.objetivo}: ${r.detalle.antes} → ${r.detalle.despues}` },
  usuario_clave: {
    grupo: "usuarios", icono: "🔑", color: "var(--m-adm)",
    texto: (r) => (r.detalle.modo === "temporal" ? `Puso una contraseña temporal a ${r.objetivo}` : `Envió a ${r.objetivo} un enlace para restablecer la contraseña`),
  },
  usuario_eliminado: {
    grupo: "usuarios", icono: "✕", color: "var(--m-glo)",
    texto: (r) => `Eliminó la cuenta de ${r.objetivo} (${r.detalle.correo})${r.detalle.reasignado_a ? `; sus datos pasaron a ${r.detalle.reasignado_a}` : ""}`,
  },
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
  agente_clave: {
    grupo: "configuracion", icono: "🔑", color: "var(--m-fact)",
    texto: (r) => (r.detalle.nueva ? "Creó la clave de conexión del agente comercial" : "Cambió la clave de conexión del agente comercial"),
  },
  sesion_inactividad: {
    grupo: "sesiones", icono: "⏱", color: "var(--m-inv)",
    texto: (r) => `Se cerró la sesión de ${r.objetivo} por inactividad${r.detalle.minutos ? ` (${r.detalle.minutos} min sin uso)` : ""}`,
  },
  alerta_descarga: {
    grupo: "sesiones", icono: "!", color: "var(--m-glo)",
    texto: (r) => `Alerta: ${r.objetivo} ${r.detalle.tipo === "exportar" ? `descargó ${r.detalle.total} filas` : `abrió ${r.detalle.total} fichas`} en ${r.detalle.minutos} minutos (umbral ${r.detalle.umbral})`,
  },
  sesion_cerrada: {
    grupo: "sesiones", icono: "⏻", color: "var(--m-glo)",
    texto: (r) => (Number(r.detalle.sesiones) > 1 ? `Cerró ${r.detalle.sesiones} sesiones de ${r.objetivo}` : `Cerró a distancia una sesión de ${r.objetivo}`),
  },
  sesion_limite: {
    grupo: "sesiones", icono: "⏻", color: "var(--m-inv)",
    texto: (r) => `Se cerró la sesión más antigua de ${r.objetivo} por el límite de ${r.detalle.maximo} a la vez`,
  },
  codigo_activado: { grupo: "sesiones", icono: "📱", color: "var(--m-rad)", texto: (r) => `${r.objetivo} activó su código del celular` },
  codigo_quitado: { grupo: "sesiones", icono: "📱", color: "var(--m-glo)", texto: (r) => `Quitó el código del celular de ${r.objetivo}` },
  liquidacion_cerrada: { grupo: "comisiones", icono: "$", color: "var(--m-prod)", texto: (r) => `Cerró la liquidación de comisiones de ${r.objetivo}` },
  liquidacion_reabierta: { grupo: "comisiones", icono: "$", color: "var(--m-prod)", texto: (r) => `Reabrió la liquidación de comisiones de ${r.objetivo}` },
};
const GRUPOS = [
  { id: "", titulo: "Todo" }, { id: "usuarios", titulo: "Usuarios" }, { id: "permisos", titulo: "Permisos" },
  { id: "eliminaciones", titulo: "Eliminaciones" }, { id: "configuracion", titulo: "Configuración" }, { id: "comisiones", titulo: "Comisiones" },
  { id: "sesiones", titulo: "Sesiones" },
];
function tituloPermiso(p: unknown) {
  for (const g of CATALOGO) for (const it of g.items) if (it.id === p) return it.titulo;
  return String(p);
}
const fechaHora = (s: string) =>
  new Date(s).toLocaleString("es-CO", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Bogota" });

function Bitacora() {
  const { nombre } = useSession();
  const [tamano, setTamano] = useTamanoPagina();
  const [pagina, setPagina] = useState(0);
  const [grupo, setGrupo] = useState("");
  const acciones = useMemo(() => Object.entries(TIPOS).filter(([, t]) => !grupo || t.grupo === grupo).map(([k]) => k), [grupo]);
  const q = useQuery(
    () =>
      supabase
        .from("bitacora_seguridad")
        .select("*", { count: "exact" })
        .in("accion", acciones)
        .order("creado_en", { ascending: false })
        .range(pagina * tamano, pagina * tamano + tamano - 1),
    [pagina, tamano, acciones],
  );
  const regs = (q.data as Registro[] | null) ?? [];
  return (
    <Panel titulo="Bitácora de seguridad">
      <div className="toolbar" style={{ marginBottom: 10, alignItems: "center" }}>
        <div className="segmento" role="group" aria-label="Filtrar bitácora">
          {GRUPOS.map((g) => (
            <button key={g.id} type="button" className={grupo === g.id ? "activo" : ""} onClick={() => { setGrupo(g.id); setPagina(0); }}>{g.titulo}</button>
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
                <div className="note">por {r.actor_id ? nombre(r.actor_id) : r.actor_nombre ? `${r.actor_nombre} (cuenta eliminada)` : "Supabase (editor SQL o proceso automático)"}</div>
              </div>
              <time dateTime={r.creado_en}>{fechaHora(r.creado_en)}</time>
            </li>
          );
        })}
      </ul>
      <Paginador pagina={pagina} tamano={tamano} total={q.count} enPagina={regs.length} onPagina={setPagina} onTamano={(n) => { setTamano(n); setPagina(0); }} />
      <p className="note" style={{ marginTop: 10 }}>
        Se registran cambios de usuarios, roles, permisos, configuración, eliminaciones, cierres de comisiones, cierres de sesión (automáticos o a distancia), cambios del código del celular y alertas de descargas. Nadie puede editar ni borrar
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
  { titulo: "Inactividad también en el servidor (opcional)", detalle: "El CRM ya cierra la sesión por inactividad en el navegador (Seguridad › Acceso). Con el plan Pro de Supabase puede reforzarlo en Authentication › Sessions › «Inactivity timeout», con un tiempo igual o mayor." },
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

/* ----------------------------------------------------------------- Auditoría */
function AuditoriaVistas() {
  const [params, setParams] = useSearchParams();
  const vista = params.get("vista") === "accesos" ? "accesos" : "cambios";
  return (
    <div className="stack">
      <div className="segmento" role="group" aria-label="Qué auditar">
        <button type="button" className={vista === "cambios" ? "activo" : ""} onClick={() => setParams({ pestana: "auditoria" }, { replace: true })}>Cambios</button>
        <button type="button" className={vista === "accesos" ? "activo" : ""} onClick={() => setParams({ pestana: "auditoria", vista: "accesos" }, { replace: true })}>Descargas y consultas</button>
      </div>
      {vista === "cambios" ? <Auditoria /> : <RegistroAccesos />}
    </div>
  );
}

/* -------------------------------------------------------------------- Página */
export default function Seguridad() {
  const { perfiles } = useSession();
  const [params, setParams] = useSearchParams();
  const [avisos, setAvisos] = useState(0);
  const activa = (["usuarios", "roles", "acceso", "auditoria", "bitacora", "revision"].includes(params.get("pestana") ?? "") ? params.get("pestana") : "usuarios") as PestanaId;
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
          <p className="sub">Usuarios, roles y permisos, reglas de acceso, auditoría de cambios y revisión. Solo la ve el administrador.</p>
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
          { id: "acceso", titulo: "Acceso" },
          { id: "auditoria", titulo: "Auditoría" },
          { id: "bitacora", titulo: "Bitácora de seguridad" },
          { id: "revision", titulo: "Revisión", aviso: avisos },
        ]}
      />
      <div role="tabpanel">
        {activa === "usuarios" && <UsuariosAdmin />}
        {activa === "roles" && <RolesPermisos />}
        {activa === "acceso" && <AccesoConfig />}
        {activa === "auditoria" && <AuditoriaVistas />}
        {activa === "bitacora" && <Bitacora />}
        {activa === "revision" && <Revision onAvisos={setAvisos} />}
      </div>
    </>
  );
}
