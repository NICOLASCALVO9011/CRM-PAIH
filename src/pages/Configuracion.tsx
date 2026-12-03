import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import type { Configuracion as Config, Rol } from "../lib/types";
import { NumeroInput } from "../components/NumeroInput";
import { nombreCompletoValido } from "../components/CompletarPerfil";
import { ErrorBox, Panel } from "../components/ui";

const ROLES: Record<Rol, string> = { comercial: "Comercial", director: "Director comercial", admin: "Administrador" };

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
        Comercial; aquí el administrador le cambia el rol. El <b>Director comercial</b> aprueba propuestas y edita las tarifas. Desactive a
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
      .update({ prefijo: c.prefijo.trim() || "PAIH", cargo_director: c.cargo_director, dias_seguimiento: c.dias_seguimiento, dias_sin_actividad: c.dias_sin_actividad, actualizado_en: new Date().toISOString() })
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
        <label style={{ width: 170 }}>Aviso sin actividad (días)<NumeroInput tipo="entero" max={180} disabled={!puedeAprobar} value={c.dias_sin_actividad} onChange={(n) => setC({ ...c, dias_sin_actividad: Math.max(1, n ?? 1) })} /></label>
      </div>
      <ErrorBox error={error} />
      {msg && <div className="okbox">{msg}</div>}
      <div className="actions">
        {puedeAprobar && <button type="button" className="primary" onClick={guardar}>Guardar reglas</button>}
        <Link className="btn" to="/tarifas">{puedeAprobar ? "Editar tarifas y paquetes" : "Ver tarifas y paquetes"}</Link>
      </div>
      {!puedeAprobar && <p className="note">Solo el director comercial cambia las reglas y las tarifas.</p>}
    </Panel>
  );
}

export default function Configuracion() {
  return (
    <>
      <div className="page-head"><h1>Configuración</h1></div>
      <div className="grid2">
        <div className="stack"><Equipo /><Reglas /></div>
        <div className="stack"><MiPerfil /></div>
      </div>
    </>
  );
}
