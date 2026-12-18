import { useState, type FormEvent } from "react";
import { supabase, errorText } from "../lib/supabase";
import { nombreEmpresa, useNombreSistema } from "../lib/nombreSistema";
import { urlLogo, useMarca } from "../lib/marca";
import { leerMotivoSalida, marcarActividad } from "../lib/acceso";

export default function Login() {
  const nombreSistema = useNombreSistema();
  const logo = urlLogo(useMarca().logo);
  const [correo, setCorreo] = useState("");
  const [clave, setClave] = useState("");
  const [modo, setModo] = useState<"clave" | "enlace">("clave");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  // Si la sesión se cerró sola (por ejemplo, por inactividad), se explica una vez.
  const [motivo] = useState(leerMotivoSalida);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setMsg("");
    setOcupado(true);
    if (modo === "clave") {
      marcarActividad();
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
    <div className="auth">
      <aside className="auth-side">
        <div className="marca">
          {/* Con logo propio, el logo grande va al lado del formulario; aquí solo el nombre. */}
          {!logo && <img src="/icono-paih.webp" alt="" width={44} height={50} />}
          <span>
            <b>{nombreSistema}</b>
            <small>Equipo comercial</small>
          </span>
        </div>
        <div className="mensaje">
          <h1>
            Del primer contacto a la <em>propuesta aprobada</em>, en un solo lugar.
          </h1>
          <p>El seguimiento comercial de clínicas y hospitales, con el mismo cotizador y la misma propuesta de siempre.</p>
          <ul>
            <li style={{ ["--c" as string]: "var(--m-fact)" }}>
              <div>
                <b>Embudo de oportunidades</b>
                <span>Cada entidad en su etapa, con valor mensual y probabilidad.</span>
              </div>
            </li>
            <li style={{ ["--c" as string]: "var(--teal)" }}>
              <div>
                <b>Propuestas con consecutivo</b>
                <span>Versiones, aprobación del gerente comercial y descarga en Word.</span>
              </div>
            </li>
            <li style={{ ["--c" as string]: "var(--m-rad)" }}>
              <div>
                <b>Tareas de seguimiento</b>
                <span>Recordatorios automáticos para que ninguna oportunidad se enfríe.</span>
              </div>
            </li>
          </ul>
        </div>
        <div className="stripe" />
      </aside>

      <main className="auth-main">
        {logo ? (
          <img className="logo" src={logo} alt={nombreSistema} style={{ objectFit: "contain", maxHeight: 180 }} />
        ) : (
          <img className="logo" src="/logo-paih.webp" alt={`${nombreEmpresa(nombreSistema)} · Plataforma de Analítica e Inteligencia Hospitalaria`} width={444} height={258} />
        )}
        <form className="auth-card" onSubmit={enviar}>
          <h2>Ingresar</h2>
          <p className="sub">{modo === "clave" ? "Use el correo y la contraseña de su cuenta." : "Le enviaremos un enlace de acceso a su correo."}</p>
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
          {motivo && !error && !msg && <div className="okbox" role="status">{motivo}</div>}
          {error && <div className="error" role="alert">{error}</div>}
          {msg && <div className="okbox" role="status">{msg}</div>}
          <button type="submit" className="primary" disabled={ocupado}>
            {ocupado ? "Un momento…" : modo === "clave" ? "Ingresar" : "Enviarme el enlace"}
          </button>
          <button type="button" className="ghost alt" onClick={() => setModo(modo === "clave" ? "enlace" : "clave")}>
            {modo === "clave" ? "Ingresar con un enlace por correo" : "Ingresar con contraseña"}
          </button>
        </form>
        <p className="auth-foot">Acceso solo para el equipo de {nombreEmpresa(nombreSistema)}. Si no tiene cuenta, pídala al administrador.</p>
      </main>
    </div>
  );
}
