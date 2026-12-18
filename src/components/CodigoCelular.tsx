import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useNombreSistema } from "../lib/nombreSistema";
import { empezarActivacion, terminarActivacion, verificarCodigo, type Inscripcion } from "../lib/codigo";

const salir = () => supabase.auth.signOut({ scope: "local" });

function CampoCodigo({ valor, onCambio }: { valor: string; onCambio: (v: string) => void }) {
  return (
    <label>
      Código de 6 números
      <input
        className="campo-codigo"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9 ]*"
        maxLength={7}
        value={valor}
        onChange={(e) => onCambio(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
        placeholder="000000"
        required
        autoFocus
      />
    </label>
  );
}

/**
 * Activar el código: escanear el QR con la app y escribir el primer código.
 * Se usa al ingresar (si el rol lo exige) y en Seguridad › Acceso («Activar mi código»).
 */
export function ActivarCodigo({ onListo, onCancelar }: { onListo: () => void; onCancelar?: () => void }) {
  const nombre = useNombreSistema(true);
  const [ins, setIns] = useState<Inscripcion | null>(null);
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [verClave, setVerClave] = useState(false);
  useEffect(() => {
    let vivo = true;
    empezarActivacion(nombre).then((r) => {
      if (!vivo) return;
      if (r.error) setError(r.error);
      else setIns(r.inscripcion ?? null);
    });
    return () => {
      vivo = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!ins) return;
    setOcupado(true);
    setError("");
    const err = await terminarActivacion(ins.id, codigo);
    setOcupado(false);
    if (err) setError(err);
    else onListo();
  };
  return (
    <form className="codigo-activar" onSubmit={enviar}>
      <ol className="pasos-codigo">
        <li>
          Instale en su celular una app autenticadora gratuita: <b>Google Authenticator</b>, <b>Microsoft Authenticator</b> o <b>Authy</b>.
        </li>
        <li>
          En la app, toque <b>+</b> y escanee este código:
          <div className="qr">
            {ins ? <img src={ins.qr} alt="Código QR para la app autenticadora" width={180} height={180} /> : <span className="note">{error ? "" : "Preparando…"}</span>}
          </div>
          {ins && (
            <button type="button" className="ghost alt small" onClick={() => setVerClave(!verClave)}>
              {verClave ? "Ocultar la clave" : "¿No puede escanear? Escriba la clave"}
            </button>
          )}
          {ins && verClave && <code className="secreto">{ins.secreto.replace(/(.{4})/g, "$1 ").trim()}</code>}
        </li>
        <li>Escriba el código de 6 números que aparece en la app (cambia cada 30 segundos).</li>
      </ol>
      <CampoCodigo valor={codigo} onCambio={setCodigo} />
      {error && <div className="error" role="alert">{error}</div>}
      <button type="submit" className="primary" disabled={ocupado || !ins || codigo.length !== 6}>
        {ocupado ? "Verificando…" : "Activar"}
      </button>
      {onCancelar && <button type="button" className="ghost alt" onClick={onCancelar}>Cancelar</button>}
    </form>
  );
}

/** Pantalla que aparece después de la contraseña cuando hay que verificar o activar el código del celular. */
export function CodigoCelular() {
  const { pedirCodigo, codigoListo } = useSession();
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const verificar = async (e: FormEvent) => {
    e.preventDefault();
    setOcupado(true);
    setError("");
    const err = await verificarCodigo(codigo);
    setOcupado(false);
    if (err) {
      setError(err);
      setCodigo("");
    } else codigoListo();
  };
  return (
    <div className="login">
      <div className="auth-card codigo-card">
        {pedirCodigo === "activar" ? (
          <>
            <h2>Active el código del celular</h2>
            <p className="sub">
              Por seguridad, su rol ingresa con contraseña y con un código que genera su celular. Se activa una sola vez; después solo escribe el
              código al ingresar.
            </p>
            <ActivarCodigo onListo={codigoListo} />
          </>
        ) : (
          <form onSubmit={verificar} className="codigo-activar">
            <h2>Código del celular</h2>
            <p className="sub">Abra la app autenticadora de su celular y escriba el código de 6 números.</p>
            <CampoCodigo valor={codigo} onCambio={setCodigo} />
            {error && <div className="error" role="alert">{error}</div>}
            <button type="submit" className="primary" disabled={ocupado || codigo.length !== 6}>
              {ocupado ? "Verificando…" : "Ingresar"}
            </button>
            <p className="note">¿Perdió o cambió el celular? Pida al administrador que le quite el código en Seguridad › Acceso; al ingresar activará uno nuevo.</p>
          </form>
        )}
        <button type="button" className="ghost alt" onClick={salir}>Salir</button>
      </div>
    </div>
  );
}
