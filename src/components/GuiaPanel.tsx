import { useState } from "react";
import { supabase, errorText } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { etapa as etapaDe, etapaFinal } from "../lib/format";
import type { GuiaEtapa, Oportunidad } from "../lib/types";
import { Panel } from "./ui";

/** Criterios de la etapa que aún no se marcan como cumplidos. */
export function criteriosFaltantes(o: Pick<Oportunidad, "etapa" | "criterios_ok">, guia: GuiaEtapa | undefined) {
  if (!guia) return [];
  const ok = o.criterios_ok?.[o.etapa] ?? [];
  return guia.criterios.filter((c) => !ok.includes(c));
}

/** Guía de venta de la etapa actual: consejo y lista de lo que debe estar listo para avanzar. */
export function GuiaPanel({ oportunidad, onCambio }: { oportunidad: Oportunidad; onCambio: (criterios: Oportunidad["criterios_ok"]) => void }) {
  const q = useQuery(() => supabase.from("guia_etapas").select("*").eq("etapa", oportunidad.etapa).maybeSingle(), [oportunidad.etapa]);
  const [error, setError] = useState("");
  const guia = q.data as GuiaEtapa | null;
  if (etapaFinal(oportunidad.etapa) || !guia) return null;
  const ok = oportunidad.criterios_ok?.[oportunidad.etapa] ?? [];
  const listos = guia.criterios.filter((c) => ok.includes(c)).length;

  const marcar = async (c: string, v: boolean) => {
    setError("");
    const nuevos = v ? [...ok.filter((x) => x !== c), c] : ok.filter((x) => x !== c);
    const criterios = { ...(oportunidad.criterios_ok ?? {}), [oportunidad.etapa]: nuevos };
    onCambio(criterios);
    const { error } = await supabase.from("oportunidades").update({ criterios_ok: criterios }).eq("id", oportunidad.id);
    if (error) {
      setError(errorText(error));
      onCambio(oportunidad.criterios_ok);
    }
  };

  return (
    <Panel titulo={`Guía: ${etapaDe(oportunidad.etapa).nombre}`} color="rad">
      {guia.consejo && <p className="guia-consejo">{guia.consejo}</p>}
      {guia.criterios.length > 0 && (
        <>
          <b className="guia-sub">
            Para pasar a la siguiente etapa ({listos} de {guia.criterios.length})
          </b>
          <ul className="guia-lista">
            {guia.criterios.map((c) => (
              <li key={c}>
                <label className="check">
                  <input type="checkbox" checked={ok.includes(c)} onChange={(e) => marcar(c, e.target.checked)} />
                  <span className={ok.includes(c) ? "hecho" : ""}>{c}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {guia.activa && guia.cadencia.length > 0 && (
        <p className="note" style={{ marginBottom: 0 }}>
          Al entrar en esta etapa se agendan {guia.cadencia.length} seguimientos automáticos. Los marcados «hasta que responda» se cancelan solos cuando
          registra una respuesta del cliente.
        </p>
      )}
      {error && <div className="error">{error}</div>}
    </Panel>
  );
}
