import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBox, Interruptor, Panel } from "./ui";
import { Ayuda } from "./Ayuda";
import { NumeroInput } from "./NumeroInput";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { MODELOS_IA } from "../lib/asistente";
import { nombreMes } from "../lib/format";
import type { Configuracion as Config } from "../lib/types";
import { useNombreEmpresa } from "../lib/nombreSistema";

/** Pesos por dólar para mostrar el costo aproximado. */
const DOLAR = 4000;
/** Costo aproximado por consulta, en dólares. */
const POR_CONSULTA: Record<string, number> = { "claude-opus-5-5": 0.05, "claude-sonnet-5-5": 0.025 };

type Campos = Required<Pick<Config, "asistente_activo" | "asistente_modelo" | "asistente_tope_mes" | "asistente_tope_dia" | "asistente_instrucciones">>;

interface Consumo {
  mes: string;
  consultas: number;
  fallidas: number;
  costo_usd: number;
  por_persona: { perfil_id: string | null; nombre: string; consultas: number; costo_usd: number }[];
}

const usd = (n: number) => "US$ " + n.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pesos = (usdN: number) => "$ " + Math.round(usdN * DOLAR).toLocaleString("es-CO");

/** Configuración › Asistente IA: encender, modelo, topes, lo que debe saber del negocio y el consumo del mes. */
export function AsistenteConfig() {
  const empresa = useNombreEmpresa();
  const { puedeAprobar } = useSession();
  const q = useQuery(
    () => supabase.from("configuracion").select("asistente_activo,asistente_modelo,asistente_tope_mes,asistente_tope_dia,asistente_instrucciones").eq("id", 1).maybeSingle(),
    [],
  );
  const consumo = useQuery(() => (puedeAprobar ? supabase.rpc("asistente_consumo") : Promise.resolve({ data: null, error: null })), [puedeAprobar]);
  const [c, setC] = useState<Campos | null>(null);
  const [servidor, setServidor] = useState<"" | "si" | "no" | "local">("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (q.data) setC(q.data as Campos);
  }, [q.data]);

  useEffect(() => {
    let vivo = true;
    fetch("/api/asistente")
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d: { configurado?: boolean }) => vivo && setServidor(d.configurado ? "si" : "no"))
      .catch(() => vivo && setServidor("local"));
    return () => {
      vivo = false;
    };
  }, []);

  if (!c) {
    return (
      <Panel titulo="Asistente con IA" color="teal">
        {q.error ? <ErrorBox error={q.error} reintentar={q.reload} /> : q.loading ? <p className="note">Cargando…</p> : (
          <div className="warnbox">Falta ejecutar la migración 20270210000000_asistente_ia.sql en Supabase (SQL Editor).</div>
        )}
      </Panel>
    );
  }

  const guardar = async () => {
    setMsg("");
    setError("");
    if (c.asistente_activo && servidor === "no") return setError("Primero ponga la clave de Anthropic en Cloudflare (vea los pasos abajo).");
    setOcupado(true);
    const { error } = await supabase
      .from("configuracion")
      .update({
        asistente_activo: c.asistente_activo,
        asistente_modelo: c.asistente_modelo,
        asistente_tope_mes: Math.max(0, Math.min(20000, Math.round(c.asistente_tope_mes || 0))),
        asistente_tope_dia: Math.max(1, Math.min(500, Math.round(c.asistente_tope_dia || 1))),
        asistente_instrucciones: c.asistente_instrucciones.trim(),
        actualizado_en: new Date().toISOString(),
      })
      .eq("id", 1);
    setOcupado(false);
    if (error) return setError(errorText(error));
    setMsg("Guardado.");
    q.reload();
  };

  const k = consumo.data as Consumo | null;
  const maximo = c.asistente_tope_mes * (POR_CONSULTA[c.asistente_modelo] ?? 0.05);

  return (
    <div className="grid2">
      <div className="stack">
        <Panel titulo="Asistente con IA" color="teal">
          <p className="note" style={{ marginTop: 0 }}>
            En cada oportunidad, la IA resume lo que ha pasado, señala riesgos, sugiere el siguiente paso (se vuelve tarea en un clic) y redacta correos
            que el comercial revisa antes de enviar. Quién lo usa se define en <Link to="/seguridad?pestana=roles">Seguridad › Roles y permisos</Link> (casilla «Asistente con IA»).
          </p>
          <div className="row" style={{ alignItems: "center" }}>
            <Interruptor etiqueta="Asistente encendido" checked={c.asistente_activo} disabled={!puedeAprobar} onChange={(v) => setC({ ...c, asistente_activo: v })} />
            <span>{c.asistente_activo ? "Encendido" : "Apagado"}</span>
            <Ayuda id="asistente.activo" />
          </div>
          {servidor === "no" && (
            <div className="warnbox">
              El servidor aún no tiene la clave de Anthropic. Póngala en Cloudflare como <code>ANTHROPIC_API_KEY</code> (tipo Secret) y vuelva a publicar.
            </div>
          )}
          {servidor === "si" && <div className="okbox">La clave de Anthropic está puesta en el servidor.</div>}
          {servidor === "local" && <p className="note">El estado de la clave solo se ve en el sitio publicado en Cloudflare.</p>}
          <label>
            <span>Modelo<Ayuda id="asistente.modelo" /></span>
            <select value={c.asistente_modelo} disabled={!puedeAprobar} onChange={(e) => setC({ ...c, asistente_modelo: e.target.value as Campos["asistente_modelo"] })}>
              {Object.entries(MODELOS_IA).map(([id, m]) => (
                <option key={id} value={id}>{m.nombre}</option>
              ))}
            </select>
            <span className="note">{MODELOS_IA[c.asistente_modelo]?.ayuda}</span>
          </label>
          <div className="row">
            <label className="grow">
              <span>Tope del equipo al mes<Ayuda id="asistente.topes" /></span>
              <NumeroInput tipo="entero" max={20000} value={c.asistente_tope_mes} disabled={!puedeAprobar} onChange={(v) => setC({ ...c, asistente_tope_mes: v ?? 0 })} />
            </label>
            <label className="grow">
              Tope por persona al día
              <NumeroInput tipo="entero" max={500} value={c.asistente_tope_dia} disabled={!puedeAprobar} onChange={(v) => setC({ ...c, asistente_tope_dia: v ?? 1 })} />
            </label>
          </div>
          <p className="note">
            Con el tope de {c.asistente_tope_mes.toLocaleString("es-CO")} consultas, el gasto máximo del mes sería cerca de {usd(maximo)} (unos {pesos(maximo)}).
          </p>
          <label>
            <span>Lo que la IA debe saber de {empresa}<Ayuda id="asistente.instrucciones" /></span>
            <textarea rows={6} maxLength={3000} value={c.asistente_instrucciones} disabled={!puedeAprobar} onChange={(e) => setC({ ...c, asistente_instrucciones: e.target.value })} />
            <span className="note">Oferta, tono, qué no decir. Se le da a la IA en cada consulta.</span>
          </label>
          <ErrorBox error={error} />
          {msg && <div className="okbox">{msg}</div>}
          {puedeAprobar ? (
            <div className="actions">
              <button type="button" className="primary" disabled={ocupado} onClick={guardar}>{ocupado ? "Guardando…" : "Guardar"}</button>
            </div>
          ) : (
            <p className="note">Solo el gerente comercial cambia estas opciones.</p>
          )}
        </Panel>
      </div>
      <div className="stack">
        {puedeAprobar && (
          <Panel titulo="Consumo del mes" color="fact">
            <ErrorBox error={consumo.error} reintentar={consumo.reload} />
            {k && (
              <>
                <p style={{ margin: 0 }}>
                  <b>{k.consultas.toLocaleString("es-CO")}</b> consultas en {nombreMes(k.mes)} · <b>{usd(Number(k.costo_usd))}</b> (unos {pesos(Number(k.costo_usd))})
                  {k.fallidas > 0 && <span className="note"> · {k.fallidas} fallidas, no cuentan para el tope</span>}
                </p>
                {k.por_persona.length > 0 ? (
                  <table className="tabla-pronostico compacta">
                    <thead>
                      <tr><th>Persona</th><th>Consultas</th><th>Costo</th></tr>
                    </thead>
                    <tbody>
                      {k.por_persona.map((p) => (
                        <tr key={p.perfil_id ?? "x"}><td>{p.nombre}</td><td>{p.consultas}</td><td>{usd(Number(p.costo_usd))}</td></tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="note">Aún no hay consultas este mes.</p>
                )}
                <p className="note">El costo es un cálculo con los precios públicos de Anthropic; la factura real está en console.anthropic.com. Cada consulta queda en Seguridad › Auditoría.</p>
              </>
            )}
          </Panel>
        )}
        <Panel titulo="Privacidad" color="adm">
          <p className="note" style={{ margin: 0 }}>
            A la IA solo van los datos comerciales de la oportunidad que se consulta: entidad, etapa, valores, historial, tareas, propuestas y nombres y cargos de
            los contactos. No se envían correos ni teléfonos de los contactos, ni datos de pacientes. Anthropic no usa los datos enviados por su API para entrenar sus modelos.
          </p>
        </Panel>
      </div>
    </div>
  );
}
