import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { cop } from "../lib/format";
import { TIPOS_VENTA, usePuedeVerComisiones, type ConfigComisiones, type TipoVenta } from "../lib/comisiones";
import { NumeroInput } from "./NumeroInput";
import { ErrorBox, Panel } from "./ui";
import { Ayuda } from "./Ayuda";

const EJEMPLO = { implementacion: 3000000, mensual: 900000 };

/** Ejemplo en pesos para que el gerente comercial vea qué significa cada porcentaje. */
export function ejemploComision(c: ConfigComisiones, tipo: TipoVenta) {
  const impl = tipo === "renovacion" ? 0 : EJEMPLO.implementacion;
  const sus = EJEMPLO.mensual * (c[`mensualidades_${tipo}`] + (12 * c[`pct_anio_${tipo}`]) / 100);
  return Math.round((impl * c.pct_implementacion) / 100 + sus);
}

/** Configuración › Comisiones: porcentajes, bono por meta y condición de pago del cliente. */
export function ComisionesConfig() {
  const puedeAprobar = usePuedeVerComisiones();
  const q = useQuery(() => supabase.from("configuracion").select("comisiones").eq("id", 1).maybeSingle(), []);
  const [c, setC] = useState<ConfigComisiones | null>(null);
  const [msg, setMsg] = useState("");
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    const d = q.data as { comisiones?: ConfigComisiones } | null;
    if (d?.comisiones) setC(d.comisiones);
  }, [q.data]);
  if (!c)
    return (
      <Panel titulo="Comisiones" color="fact">
        {q.error ? <ErrorBox error={q.error} reintentar={q.reload} /> : <p className="note">Cargando…</p>}
        {!q.error && q.data !== null && !(q.data as { comisiones?: unknown } | null)?.comisiones && (
          <div className="warnbox">Falta ejecutar en Supabase la migración 20270101000000_comisiones.sql.</div>
        )}
      </Panel>
    );

  const set = (k: keyof ConfigComisiones, v: number | boolean | string) => setC({ ...c, [k]: v });
  const guardar = async () => {
    setOcupado(true);
    const { error } = await supabase.from("configuracion").update({ comisiones: c }).eq("id", 1);
    setOcupado(false);
    setMsg(error ? "No se guardó: " + errorText(error) : "Comisiones guardadas. Aplican a las liquidaciones que no se han cerrado.");
    if (!error) q.reload();
  };

  return (
    <Panel titulo="Comisiones" color="fact">
      <p className="note" style={{ marginTop: 0 }}>
        Lo que un comercial gana en un mes se le paga en la liquidación del mes siguiente. Ejemplo con un cliente de {cop(EJEMPLO.mensual)} al mes y{" "}
        {cop(EJEMPLO.implementacion)} de implementación. Ver la liquidación en <Link to="/comisiones">Comisiones</Link>.
      </p>
      <fieldset disabled={!puedeAprobar} style={{ border: 0, padding: 0, margin: 0 }}>
        <label style={{ maxWidth: 260 }}>
          <span>% sobre la implementación<Ayuda id="comisiones.implementacion" /></span>
          <NumeroInput tipo="porcentaje" max={100} value={c.pct_implementacion} onChange={(n) => set("pct_implementacion", n ?? 0)} />
        </label>
        <table className="tabla-pronostico compacta" style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th>Tipo de venta</th>
              <th>% del primer año<Ayuda id="comisiones.anio" /></th>
              <th title="Mensualidades completas adicionales (0 = ninguna)">Mensualidades</th>
              <th>Ejemplo</th>
            </tr>
          </thead>
          <tbody>
            {(Object.keys(TIPOS_VENTA) as TipoVenta[]).map((t) => (
              <tr key={t}>
                <td>{TIPOS_VENTA[t]}</td>
                <td style={{ width: 110 }}>
                  <NumeroInput tipo="porcentaje" max={100} value={c[`pct_anio_${t}`]} onChange={(n) => set(`pct_anio_${t}`, n ?? 0)} aria-label={`% del primer año, ${TIPOS_VENTA[t]}`} />
                </td>
                <td style={{ width: 110 }}>
                  <NumeroInput tipo="porcentaje" max={12} value={c[`mensualidades_${t}`]} onChange={(n) => set(`mensualidades_${t}`, n ?? 0)} aria-label={`Mensualidades, ${TIPOS_VENTA[t]}`} />
                </td>
                <td className="money">{cop(ejemploComision(c, t))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="note">En la ampliación, el valor mensual es lo que se agrega al contrato. La renovación no tiene implementación.</p>
        <div className="row" style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 8 }}>
          <label style={{ width: 230 }}>
            <span>Bono por cumplir la meta del mes (%)<Ayuda id="comisiones.bono" /></span>
            <NumeroInput tipo="porcentaje" max={100} value={c.bono_meta_pct} onChange={(n) => set("bono_meta_pct", n ?? 0)} />
          </label>
          <label style={{ width: 230 }}>
            <span>Comisionar lo ganado desde<Ayuda id="comisiones.desde" /></span>
            <input type="date" value={c.desde} onChange={(e) => e.target.value && set("desde", e.target.value)} />
          </label>
        </div>
        <label className="check" style={{ marginTop: 8 }}>
          <input type="checkbox" checked={c.exigir_pago} onChange={(e) => set("exigir_pago", e.target.checked)} /> Pagar solo cuando el cliente haya pagado el primer mes<Ayuda id="comisiones.exigir_pago" />
        </label>
        {c.exigir_pago && (
          <p className="note">El gerente comercial marca el pago en la oportunidad o en Comisiones. Si el cliente paga tarde, la comisión pasa al mes siguiente al pago.</p>
        )}
      </fieldset>
      {puedeAprobar ? (
        <div className="actions">
          <button type="button" className="btn primary" onClick={guardar} disabled={ocupado}>{ocupado ? "Guardando…" : "Guardar comisiones"}</button>
        </div>
      ) : (
        <p className="note">Solo el gerente comercial la cambia.</p>
      )}
      {msg && <div className="okbox" role="status">{msg}</div>}
    </Panel>
  );
}
