import { useEffect } from "react";
import { supabase } from "../lib/supabase";
import { guardarMotivoSalida } from "../lib/acceso";

/**
 * Si el administrador cerró esta sesión a distancia (Seguridad › Acceso › Sesiones abiertas), vuelve al ingreso
 * en menos de un minuto. La base ya la había dejado sin acceso a los datos desde el momento del cierre.
 * Al ingresar aplica también el límite de sesiones por persona (cierra las más antiguas que sobren).
 */
export function VigilanteSesion() {
  useEffect(() => {
    let vivo = true;
    const revisar = async () => {
      const { data, error } = await supabase.rpc("mi_sesion_vigente");
      if (!vivo || error || data !== false) return;
      guardarMotivoSalida("El administrador cerró su sesión. Si fue un error, ingrese de nuevo o pregúntele al administrador.");
      await supabase.auth.signOut({ scope: "local" });
    };
    supabase.rpc("aplicar_limite_sesiones").then(
      () => undefined,
      () => undefined,
    );
    revisar();
    const t = setInterval(revisar, 60000);
    const vis = () => document.visibilityState === "visible" && revisar();
    document.addEventListener("visibilitychange", vis);
    return () => {
      vivo = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);
  return null;
}
