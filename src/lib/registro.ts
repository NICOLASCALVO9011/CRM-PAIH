import { useEffect } from "react";
import { supabase } from "./supabase";

/**
 * Registro de descargas y consultas (Seguridad › Auditoría › Descargas y consultas). Nunca frena a la persona:
 * si el registro falla (sin conexión, actualización de la base sin aplicar), la descarga o la ficha siguen igual.
 * La base decide si registra (opción del administrador) y si avisa por pasar el umbral.
 */
export function registrarAcceso(tipo: "exportar" | "consultar", objeto: string, registro = "", etiqueta = "", filas = 0) {
  supabase
    .rpc("registrar_acceso", { p_tipo: tipo, p_objeto: objeto.slice(0, 60), p_registro: registro.slice(0, 60), p_etiqueta: etiqueta.slice(0, 200), p_filas: filas })
    .then(
      () => undefined,
      () => undefined,
    );
}

/** Registra que se abrió la ficha (una vez por ficha; la base no repite la misma en 10 minutos). */
export function useRegistrarConsulta(objeto: "entidad" | "oportunidad", id: string, etiqueta: string | undefined) {
  useEffect(() => {
    if (id && etiqueta) registrarAcceso("consultar", objeto, id, etiqueta);
  }, [objeto, id, etiqueta]);
}
