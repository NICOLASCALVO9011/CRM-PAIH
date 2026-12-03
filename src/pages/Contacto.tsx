import { useRef, useState, type FormEvent } from "react";

// Formulario público de solicitud de contacto (no pide inicio de sesión).
// Envía a /api/contacto (functions/api/contacto.ts), que lo registra en el CRM y avisa al responsable.
const VACIO = { nombre: "", cargo: "", entidad: "", nit: "", ciudad: "", correo: "", telefono: "", mensaje: "", sitio_web: "" };

export default function Contacto() {
  const [f, setF] = useState(VACIO);
  const [autoriza, setAutoriza] = useState(false);
  const [error, setError] = useState("");
  const [listo, setListo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const abierto = useRef(Date.now());
  const campo = (k: keyof typeof VACIO) => ({
    value: f[k],
    onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }),
  });

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!f.correo.trim() && !f.telefono.trim()) return setError("Déjenos un correo o un teléfono para contactarle.");
    if (!autoriza) return setError("Para contactarle necesitamos su autorización de tratamiento de datos.");
    setOcupado(true);
    try {
      const r = await fetch("/api/contacto", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...f, autoriza_datos: autoriza, segundos: Math.round((Date.now() - abierto.current) / 1000) }),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) setError(j.error || "No pudimos enviar su solicitud. Intente de nuevo en unos minutos.");
      else setListo(true);
    } catch {
      setError("No pudimos enviar su solicitud. Revise su conexión e intente de nuevo.");
    }
    setOcupado(false);
  };

  return (
    <div className="auth">
      <aside className="auth-side">
        <div className="marca">
          <img src="/icono-paih.webp" alt="" width={44} height={50} />
          <span>
            <b>PAIH</b>
            <small>Analítica e inteligencia hospitalaria</small>
          </span>
        </div>
        <div className="mensaje">
          <h1>
            Tableros para decidir con <em>datos de su institución</em>.
          </h1>
          <p>Déjenos sus datos y un asesor de PAIH le escribe para mostrarle los tableros con la información de su clínica u hospital.</p>
        </div>
        <div className="stripe" />
      </aside>

      <main className="auth-main">
        <img className="logo" src="/logo-paih.webp" alt="PAIH · Plataforma de Analítica e Inteligencia Hospitalaria" width={444} height={258} />
        {listo ? (
          <div className="auth-card">
            <h2>¡Gracias!</h2>
            <div className="okbox" role="status">Recibimos su solicitud. Un asesor de PAIH le contactará pronto.</div>
          </div>
        ) : (
          <form className="auth-card" onSubmit={enviar}>
            <h2>Solicitar contacto</h2>
            <p className="sub">Los campos con * son obligatorios.</p>
            <label>Nombre completo *<input autoComplete="name" maxLength={150} required {...campo("nombre")} /></label>
            <label>Cargo<input autoComplete="organization-title" maxLength={150} {...campo("cargo")} /></label>
            <label>Clínica, hospital o IPS *<input autoComplete="organization" maxLength={200} required {...campo("entidad")} /></label>
            <div className="row">
              <label className="grow">NIT<input inputMode="numeric" maxLength={20} {...campo("nit")} /></label>
              <label className="grow">Ciudad<input autoComplete="address-level2" maxLength={100} {...campo("ciudad")} /></label>
            </div>
            <div className="row">
              <label className="grow">Correo<input type="email" autoComplete="email" maxLength={254} {...campo("correo")} /></label>
              <label className="grow">Celular<input type="tel" autoComplete="tel" maxLength={30} {...campo("telefono")} /></label>
            </div>
            <label>¿Qué le interesa?<textarea rows={3} maxLength={2000} {...campo("mensaje")} /></label>
            {/* Trampa para robots: las personas no ven este campo. */}
            <label className="trampa" aria-hidden="true">Sitio web<input tabIndex={-1} autoComplete="off" {...campo("sitio_web")} /></label>
            <label className="check">
              <input type="checkbox" checked={autoriza} onChange={(e) => setAutoriza(e.target.checked)} />
              <span>Autorizo a PAIH a tratar mis datos para contactarme sobre sus servicios, según la Ley 1581 de 2012.</span>
            </label>
            {error && <div className="error" role="alert">{error}</div>}
            <button type="submit" className="primary" disabled={ocupado}>{ocupado ? "Enviando…" : "Enviar solicitud"}</button>
          </form>
        )}
        <p className="auth-foot">PAIH · Plataforma de Analítica e Inteligencia Hospitalaria</p>
      </main>
    </div>
  );
}
