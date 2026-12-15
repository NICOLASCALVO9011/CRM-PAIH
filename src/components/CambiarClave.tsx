import { useState, type FormEvent } from "react";
import { useSession } from "../lib/session";
import { cambiarMiClave } from "../lib/identidad";
import { Panel } from "./ui";

/** Se muestra al entrar con una contraseña temporal, una invitación o un enlace para crear contraseña nueva. */
export function CambiarClave() {
  const { perfil, recuperando, terminarRecuperacion, recargarPerfiles, salir } = useSession();
  const [clave, setClave] = useState("");
  const [repetir, setRepetir] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const guardar = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (clave !== repetir) return setError("Las dos contraseñas no coinciden.");
    setOcupado(true);
    const problema = await cambiarMiClave(clave);
    setOcupado(false);
    if (problema) return setError(problema);
    terminarRecuperacion();
    await recargarPerfiles();
  };
  return (
    <div style={{ maxWidth: 520, margin: "24px auto" }}>
      <Panel titulo={recuperando ? "Cree su contraseña nueva" : "Antes de seguir: cree su contraseña"}>
        <form onSubmit={guardar} className="stack">
          <p className="note">
            {recuperando
              ? "Entró con el enlace para restablecer la contraseña. Escriba la nueva; con ella entrará de ahora en adelante."
              : `Su cuenta (${perfil?.correo ?? ""}) se creó con una contraseña temporal o por invitación. Cree la suya: solo usted la conocerá.`}
          </p>
          <label>
            Contraseña nueva
            <input type="password" autoComplete="new-password" value={clave} onChange={(e) => setClave(e.target.value)} required autoFocus />
          </label>
          <label>
            Repita la contraseña
            <input type="password" autoComplete="new-password" value={repetir} onChange={(e) => setRepetir(e.target.value)} required />
          </label>
          <p className="note">Mínimo 8 caracteres, con letras y números.</p>
          {error && <div className="error" role="alert">{error}</div>}
          <div className="actions">
            <button type="button" className="ghost" onClick={salir}>Salir</button>
            <button type="submit" className="primary" disabled={ocupado}>{ocupado ? "Guardando…" : "Guardar contraseña"}</button>
          </div>
        </form>
      </Panel>
    </div>
  );
}
