import { useState } from "react";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import type { Perfil } from "../lib/types";
import { Panel } from "./ui";

/** Nombre y apellido: al menos dos palabras y no el principio del correo. */
export function nombreCompletoValido(nombre: string, correo = "") {
  const n = nombre.trim().replace(/\s+/g, " ");
  if (n.split(" ").length < 2) return false;
  const usuario = correo.split("@")[0]?.toLowerCase();
  return !usuario || n.toLowerCase() !== usuario;
}

export const perfilIncompleto = (p: Perfil | null) => !!p && (!nombreCompletoValido(p.nombre, p.correo) || !p.cargo.trim());

/** Se muestra al entrar mientras el usuario no tenga nombre completo y cargo. */
export function CompletarPerfil() {
  const { perfil, recargarPerfiles } = useSession();
  const [nombre, setNombre] = useState(perfil && nombreCompletoValido(perfil.nombre, perfil.correo) ? perfil.nombre : "");
  const [cargo, setCargo] = useState(perfil?.cargo ?? "");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!nombreCompletoValido(nombre, perfil?.correo)) return setError("Escriba su nombre completo: nombre y apellido.");
    if (!cargo.trim()) return setError("Escriba su cargo.");
    setOcupado(true);
    const { error } = await supabase.rpc("actualizar_mi_perfil", { p_nombre: nombre, p_cargo: cargo });
    setOcupado(false);
    if (error) return setError(errorText(error));
    await recargarPerfiles();
  };
  return (
    <div style={{ maxWidth: 560, margin: "24px auto" }}>
      <Panel titulo="Antes de seguir: su nombre completo">
        <form onSubmit={guardar}>
          <p className="note">
            Su nombre y cargo aparecen en las propuestas que elabora, en las aprobaciones, en el Word y en el historial. Hoy el CRM solo conoce su
            correo ({perfil?.correo}).
          </p>
          <label>
            Nombre completo
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre y apellido" autoFocus autoComplete="name" />
          </label>
          <label>
            Cargo
            <input value={cargo} onChange={(e) => setCargo(e.target.value)} placeholder="Ej.: Ejecutivo comercial" autoComplete="organization-title" />
          </label>
          {error && <div className="error" role="alert">{error}</div>}
          <div className="actions">
            <button type="submit" className="primary" disabled={ocupado}>{ocupado ? "Guardando…" : "Guardar y continuar"}</button>
          </div>
        </form>
      </Panel>
    </div>
  );
}
