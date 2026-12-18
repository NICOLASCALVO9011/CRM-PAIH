import { useState } from "react";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import { hoy } from "../lib/format";
import type { Tarea } from "../lib/types";
import { Cargando, ErrorBox, Panel } from "../components/ui";
import { TaskList } from "../components/TaskList";
import { Paginada } from "../components/Paginacion";
import { TareaForm } from "../components/forms";

export default function Tareas() {
  const { perfil, perfiles } = useSession();
  const [resp, setResp] = useState(perfil?.id ?? "");
  const [ver, setVer] = useState<"pendientes" | "hechas">("pendientes");
  const [nueva, setNueva] = useState(false);
  const q = useQuery(() => {
    let x = supabase.from("tareas").select("*, entidades(nombre), oportunidades(titulo)").eq("hecha", ver === "hechas");
    x = ver === "hechas" ? x.order("hecha_en", { ascending: false }).limit(100) : x.order("vence").limit(300);
    if (resp) x = x.eq("responsable_id", resp);
    return x;
  }, [resp, ver]);
  const ts = (q.data as Tarea[] | null) ?? [];
  const h = hoy();
  const grupos =
    ver === "hechas"
      ? [{ t: "Hechas recientemente", l: ts }]
      : [
          { t: "Vencidas", l: ts.filter((t) => t.vence < h) },
          { t: "Hoy", l: ts.filter((t) => t.vence === h) },
          { t: "Próximas", l: ts.filter((t) => t.vence > h) },
        ];
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Tareas de seguimiento</h1>
          <p className="sub">Las tareas automáticas aparecen al aprobar, enviar o dejar quieta una oportunidad.</p>
        </div>
        <button type="button" className="primary" onClick={() => setNueva(true)}>Nueva tarea</button>
      </div>
      <div className="toolbar">
        <label style={{ width: 240 }}>
          Responsable
          <select value={resp} onChange={(e) => setResp(e.target.value)}>
            <option value="">Todo el equipo</option>
            {perfiles.map((p) => <option key={p.id} value={p.id}>{p.nombre || p.correo}</option>)}
          </select>
        </label>
        <label style={{ width: 180 }}>
          Mostrar
          <select value={ver} onChange={(e) => setVer(e.target.value as "pendientes" | "hechas")}>
            <option value="pendientes">Pendientes</option>
            <option value="hechas">Hechas</option>
          </select>
        </label>
      </div>
      <ErrorBox error={q.error} reintentar={q.reload} />
      {q.loading && !q.data ? (
        <Cargando />
      ) : (
        <div className="grid3">
          {grupos.map((g, i) => (
            <Panel key={g.t} titulo={`${g.t} (${g.l.length})`} color={i === 0 && ver === "pendientes" && g.l.length ? "fact" : "teal"}>
              <Paginada filas={g.l}>{(visibles) => <TaskList tareas={visibles} onCambio={q.reload} vacio="Nada aquí." />}</Paginada>
            </Panel>
          ))}
        </div>
      )}
      <TareaForm abierto={nueva} onCerrar={() => setNueva(false)} onGuardado={() => { setNueva(false); q.reload(); }} />
    </>
  );
}
