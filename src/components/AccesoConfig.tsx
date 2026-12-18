import { useEffect, useState } from "react";
import { errorText } from "../lib/supabase";
import { ACCESO_POR_DEFECTO, avisarCambioAcceso, cargarAcceso, guardarAcceso, type ConfigAcceso } from "../lib/acceso";
import { ErrorBox, Interruptor, Panel, Pestanas } from "./ui";
import { Ayuda } from "./Ayuda";

type Sub = "inactividad";
const MINUTOS = [10, 15, 20, 30, 45, 60, 90, 120, 240, 480];

/** Formulario común: carga las opciones, guarda solo lo que cambió y avisa a la sesión abierta. */
function useOpciones() {
  const [guardado, setGuardado] = useState<ConfigAcceso | null>(null);
  const [borrador, setBorrador] = useState<ConfigAcceso>(ACCESO_POR_DEFECTO);
  const [aplicada, setAplicada] = useState(true);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const recargar = async () => {
    const r = await cargarAcceso();
    setAplicada(r.aplicada);
    setError(r.error);
    setGuardado(r.config);
    setBorrador(r.config);
  };
  useEffect(() => {
    recargar();
  }, []);
  const cambios = guardado
    ? (Object.keys(borrador) as (keyof ConfigAcceso)[]).filter((k) => borrador[k] !== guardado[k])
    : [];
  const guardar = async () => {
    setError("");
    setMsg("");
    setOcupado(true);
    const parcial = Object.fromEntries(cambios.map((k) => [k, borrador[k]])) as Partial<ConfigAcceso>;
    const { error } = await guardarAcceso(parcial);
    setOcupado(false);
    if (error) return setError(errorText(error));
    setMsg("Guardado. Aplica de inmediato en esta sesión y en las demás en unos minutos. El cambio queda en Auditoría.");
    avisarCambioAcceso();
    recargar();
  };
  const poner = <K extends keyof ConfigAcceso>(k: K, v: ConfigAcceso[K]) => {
    setMsg("");
    setBorrador((b) => ({ ...b, [k]: v }));
  };
  return { borrador, poner, aplicada, error, msg, ocupado, cambios, guardar, cargado: !!guardado };
}

function Guardar({ o }: { o: ReturnType<typeof useOpciones> }) {
  return (
    <>
      <ErrorBox error={o.error} />
      {o.msg && <div className="okbox" role="status">{o.msg}</div>}
      <div className="actions">
        <button type="button" className="primary" disabled={!o.cambios.length || o.ocupado} onClick={o.guardar}>
          {o.ocupado ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </>
  );
}

function FaltaMigracion({ archivo }: { archivo: string }) {
  return (
    <p className="note">
      Esta opción necesita la actualización de la base <code>{archivo}</code>. Se aplica sola al unir el cambio a main; mientras tanto, el
      sistema usa los valores por defecto.
    </p>
  );
}

/* --------------------------------------------------------------- Inactividad */
function Inactividad() {
  const o = useOpciones();
  const c = o.borrador;
  const minutos = MINUTOS.includes(c.inactividad_minutos) ? MINUTOS : [...MINUTOS, c.inactividad_minutos].sort((a, b) => a - b);
  return (
    <Panel titulo="Cierre de sesión por inactividad" color="adm">
      {!o.aplicada && <FaltaMigracion archivo="20270505000000_cierre_inactividad" />}
      <label className="check" style={{ gap: 10 }}>
        <Interruptor
          checked={c.inactividad_activa}
          disabled={!o.aplicada || !o.cargado}
          onChange={(v) => o.poner("inactividad_activa", v)}
          etiqueta="Cerrar la sesión por inactividad"
        />
        <span>Cerrar la sesión sola cuando no se usa<Ayuda id="acceso.inactividad" /></span>
      </label>
      <div className="grid2" style={{ marginTop: 12 }}>
        <label>
          <span>Tiempo sin uso</span>
          <select
            value={c.inactividad_minutos}
            disabled={!c.inactividad_activa || !o.aplicada}
            onChange={(e) => {
              const m = Number(e.target.value);
              o.poner("inactividad_minutos", m);
              if (c.inactividad_aviso >= m) o.poner("inactividad_aviso", Math.min(2, m - 1));
            }}
          >
            {minutos.map((m) => (
              <option key={m} value={m}>{m < 60 ? `${m} minutos` : m === 60 ? "1 hora" : `${m / 60} horas`}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Aviso previo<Ayuda id="acceso.aviso" /></span>
          <select
            value={c.inactividad_aviso}
            disabled={!c.inactividad_activa || !o.aplicada}
            onChange={(e) => o.poner("inactividad_aviso", Number(e.target.value))}
          >
            {Array.from({ length: 10 }, (_, i) => i + 1)
              .filter((m) => m < c.inactividad_minutos)
              .map((m) => <option key={m} value={m}>{m === 1 ? "1 minuto antes" : `${m} minutos antes`}</option>)}
          </select>
        </label>
      </div>
      <p className="note">
        {c.inactividad_activa
          ? `Si nadie usa el sistema durante ${c.inactividad_minutos} minutos, la sesión se cierra sola. ${c.inactividad_aviso} ${c.inactividad_aviso === 1 ? "minuto" : "minutos"} antes aparece un aviso con cuenta regresiva para seguir trabajando. Aplica a todos los roles, también al administrador, y cada cierre queda en la Bitácora.`
          : "La sesión queda abierta hasta que cada persona pulse «Salir»."}
      </p>
      <Guardar o={o} />
    </Panel>
  );
}

/* -------------------------------------------------------------------- Acceso */
export function AccesoConfig() {
  const [sub, setSub] = useState<Sub>("inactividad");
  return (
    <div className="stack">
      <Pestanas<Sub>
        etiqueta="Opciones de acceso"
        activa={sub}
        onCambio={setSub}
        pestanas={[{ id: "inactividad", titulo: "Inactividad" }]}
      />
      {sub === "inactividad" && <Inactividad />}
    </div>
  );
}
