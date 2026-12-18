import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import {
  CLAVE_ACTIVIDAD_STORAGE, guardarMotivoSalida, marcarActividad, ultimaActividad, useConfigAcceso,
} from "../lib/acceso";

/** Cierra la sesión solo en este navegador (las de otros equipos siguen abiertas). */
const salir = () => supabase.auth.signOut({ scope: "local" }).then(() => undefined);

const EVENTOS = ["pointerdown", "keydown", "wheel", "touchstart", "scroll", "mousemove"] as const;

/**
 * Cierra la sesión sola tras el tiempo sin uso que fije el administrador (Seguridad › Acceso › Inactividad).
 * Antes de cerrarla muestra un aviso con cuenta regresiva y un botón para seguir trabajando.
 * La última actividad se comparte entre pestañas: si trabaja en una, las otras no se cierran.
 * Si el equipo quedó apagado o el navegador cerrado más tiempo del permitido, al volver la sesión ya está cerrada.
 */
export function CierreInactividad() {
  const { session } = useSession();
  const config = useConfigAcceso(!!session);
  const [restante, setRestante] = useState<number | null>(null);
  const avisando = restante !== null;
  const avisandoRef = useRef(false);
  avisandoRef.current = avisando;
  const dialogo = useRef<HTMLDialogElement>(null);
  const cerrando = useRef(false);

  const limite = config.inactividad_minutos * 60000;
  const aviso = config.inactividad_aviso * 60000;

  // Al iniciar sesión cuenta desde el ingreso (no desde una actividad vieja de otra sesión).
  useEffect(() => {
    const ingreso = Date.parse(session?.user.last_sign_in_at ?? "") || 0;
    if (ingreso > ultimaActividad()) marcarActividad(ingreso);
  }, [session?.user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Registrar actividad (como máximo una vez cada 5 segundos). Durante el aviso solo cuenta el botón.
  useEffect(() => {
    if (!config.inactividad_activa) return;
    let ultima = 0;
    const tocar = () => {
      if (avisandoRef.current) return;
      const ahora = Date.now();
      if (ahora - ultima < 5000) return;
      ultima = ahora;
      marcarActividad(ahora);
    };
    for (const e of EVENTOS) window.addEventListener(e, tocar, { passive: true });
    return () => {
      for (const e of EVENTOS) window.removeEventListener(e, tocar);
    };
  }, [config.inactividad_activa]);

  // Revisar el tiempo cada segundo (barato: solo lee un número guardado en el navegador).
  useEffect(() => {
    if (!config.inactividad_activa) {
      setRestante(null);
      return;
    }
    const cerrar = async () => {
      if (cerrando.current) return;
      cerrando.current = true;
      guardarMotivoSalida(`Su sesión se cerró porque pasaron ${config.inactividad_minutos} minutos sin uso. Ingrese de nuevo para continuar.`);
      await supabase.rpc("registrar_cierre_inactividad").then(() => undefined, () => undefined);
      await salir();
    };
    const revisar = () => {
      const quedan = ultimaActividad() + limite - Date.now();
      if (quedan <= 0) {
        setRestante(0);
        cerrar();
      } else if (quedan <= aviso) setRestante(Math.ceil(quedan / 1000));
      else setRestante(null);
    };
    revisar();
    const t = setInterval(revisar, 1000);
    // Actividad en otra pestaña: se revisa de inmediato.
    const otraPestana = (e: StorageEvent) => e.key === CLAVE_ACTIVIDAD_STORAGE && revisar();
    window.addEventListener("storage", otraPestana);
    return () => {
      clearInterval(t);
      window.removeEventListener("storage", otraPestana);
    };
  }, [config.inactividad_activa, config.inactividad_minutos, limite, aviso]);

  useEffect(() => {
    const d = dialogo.current;
    if (!d) return;
    if (avisando && !d.open) d.showModal();
    if (!avisando && d.open) d.close();
  }, [avisando]);

  const seguir = () => {
    marcarActividad();
    setRestante(null);
  };
  const mm = Math.floor((restante ?? 0) / 60);
  const ss = String((restante ?? 0) % 60).padStart(2, "0");
  return (
    <dialog
      ref={dialogo}
      className="confirmar"
      aria-label="Su sesión está por cerrarse"
      onCancel={(e) => {
        e.preventDefault();
        seguir();
      }}
    >
      {avisando && (
        <>
          <div className="head"><span>Su sesión está por cerrarse</span></div>
          <form
            method="dialog"
            onSubmit={(e) => {
              e.preventDefault();
              seguir();
            }}
          >
            <div className="mensaje">
              Por seguridad, la sesión se cierra sola tras {config.inactividad_minutos} minutos sin uso.
              <div className="cuenta-regresiva" role="timer" aria-live="polite">{mm}:{ss}</div>
              Lo que no haya guardado se perderá.
            </div>
            <div className="foot">
              <button type="button" onClick={() => salir()}>Salir ahora</button>
              <button type="submit" className="primary" autoFocus>Seguir trabajando</button>
            </div>
          </form>
        </>
      )}
    </dialog>
  );
}
