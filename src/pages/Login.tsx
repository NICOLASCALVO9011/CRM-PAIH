import { useState, type FormEvent } from "react";
import { supabase, errorText } from "../lib/supabase";

export default function Login() {
  const [correo, setCorreo] = useState("");
  const [clave, setClave] = useState("");
  const [modo, setModo] = useState<"clave" | "enlace">("clave");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setMsg("");
    setOcupado(true);
    if (modo === "clave") {
      const { error } = await supabase.auth.signInWithPassword({ email: correo.trim(), password: clave });
      if (error) setError(errorText(error));
    } else {
      const { error } = await supabase.auth.signInWithOtp({
        email: correo.trim(),
        options: { shouldCreateUser: false, emailRedirectTo: window.location.origin },
      });
      if (error) setError(/not allowed|signups/i.test(error.message) ? "Ese correo no tiene una cuenta. Pida una invitación al administrador." : errorText(error));
      else setMsg("Le enviamos un enlace de ingreso. Revise su correo, también la carpeta de spam.");
    }
    setOcupado(false);
  };

  return (
    <div className="login">
      <div style={{ width: "min(420px, 100%)" }}>
        <div className="brandline">
          <b>PAIH · CRM</b>
          <span>Oportunidades, propuestas y seguimiento</span>
        </div>
        <section className="panel">
          <div className="stripe" />
          <form className="body" onSubmit={enviar}>
            <h2>Ingresar</h2>
            <label>
              Correo
              <input type="email" autoComplete="email" value={correo} onChange={(e) => setCorreo(e.target.value)} required autoFocus />
            </label>
            {modo === "clave" && (
              <label>
                Contraseña
                <input type="password" autoComplete="current-password" value={clave} onChange={(e) => setClave(e.target.value)} required />
              </label>
            )}
            {error && <div className="error" role="alert">{error}</div>}
            {msg && <div className="okbox" role="status">{msg}</div>}
            <button type="submit" className="primary" disabled={ocupado}>
              {ocupado ? "Un momento…" : modo === "clave" ? "Ingresar" : "Enviarme el enlace"}
            </button>
            <button type="button" className="ghost" onClick={() => setModo(modo === "clave" ? "enlace" : "clave")}>
              {modo === "clave" ? "Prefiero recibir un enlace por correo" : "Ingresar con contraseña"}
            </button>
            <p className="note">Solo personas invitadas por el administrador pueden ingresar.</p>
          </form>
        </section>
      </div>
    </div>
  );
}
