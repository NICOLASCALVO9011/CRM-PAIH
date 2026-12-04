import { useState } from "react";
import { hoy } from "../lib/format";

/** Fecha en que el cliente pagó el primer mes (habilita la comisión). Solo para el gerente comercial. */
export function MarcarPago({ entidad, onMarcar }: { entidad: string; onMarcar: (dia: string) => Promise<void> }) {
  const [dia, setDia] = useState(hoy());
  const [ocupado, setOcupado] = useState(false);
  return (
    <span style={{ display: "inline-flex", gap: 6 }}>
      <input type="date" max={hoy()} value={dia} onChange={(e) => setDia(e.target.value)} aria-label={`Fecha de pago de ${entidad}`} />
      <button type="button" className="btn" disabled={!dia || dia > hoy() || ocupado}
        onClick={async () => { setOcupado(true); await onMarcar(dia); setOcupado(false); }}>
        Marcar pagado
      </button>
    </span>
  );
}
