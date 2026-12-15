import { useEffect, useState } from "react";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useQuery } from "../lib/useQuery";
import type { Configuracion as Config } from "../lib/types";
import { ErrorBox, Panel } from "./ui";
import { Ayuda } from "./Ayuda";

const DIAS = [
  { n: 1, corto: "Lun", largo: "lunes" },
  { n: 2, corto: "Mar", largo: "martes" },
  { n: 3, corto: "Mié", largo: "miércoles" },
  { n: 4, corto: "Jue", largo: "jueves" },
  { n: 5, corto: "Vie", largo: "viernes" },
  { n: 6, corto: "Sáb", largo: "sábado" },
  { n: 7, corto: "Dom", largo: "domingo" },
];
const ROLES = [
  { id: "comercial", titulo: "Vendedores" },
  { id: "director", titulo: "Gerentes comerciales" },
  { id: "admin", titulo: "Administradores" },
] as const;

function hora12(h: number) {
  if (h === 0) return "12 a. m.";
  if (h === 12) return "12 m.";
  return h < 12 ? `${h} a. m.` : `${h - 12} p. m.`;
}

function SelectorHora({ valor, onCambio }: { valor: number; onCambio: (h: number) => void }) {
  return (
    <select value={valor} onChange={(e) => onCambio(Number(e.target.value))}>
      {Array.from({ length: 24 }, (_, h) => (
        <option key={h} value={h}>{hora12(h)}</option>
      ))}
    </select>
  );
}

interface Estado {
  programada: boolean | null;
  envios: { tipo: "resumen_diario" | "informe_semanal"; fecha: string; enviados: number; creado_en: string }[];
  gerencia: { id: string; nombre: string; rol: string }[];
  reciben_informe: string[];
}

type Tipo = "resumen_diario" | "informe_semanal";

/**
 * Configuración › Resúmenes automáticos: resumen diario a cada persona y informe semanal a la gerencia.
 * Solo «Funciones de gerencia» lo cambia (la base lo exige); cada cambio queda en Seguridad › Auditoría.
 */
export function ResumenesConfig() {
  const { puedeAprobar } = useSession();
  const q = useQuery(() => supabase.from("configuracion").select("*").eq("id", 1).single(), []);
  const est = useQuery(() => supabase.rpc("estado_automatizaciones"), []);
  const [c, setC] = useState<Config | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [vista, setVista] = useState<{ tipo: Tipo; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    if (q.data) setC(q.data as Config);
  }, [q.data]);
  if (!puedeAprobar) return null;
  if (!c) return <Panel titulo="Resúmenes automáticos" color="adm"><ErrorBox error={q.error} reintentar={q.reload} /></Panel>;
  if (c.resumen_hora === undefined) {
    return (
      <Panel titulo="Resúmenes automáticos" color="adm">
        <p className="note">Falta aplicar en la base la actualización 20270310000000_resumenes_automaticos (vea el README, «Actualizaciones de la base»).</p>
      </Panel>
    );
  }
  const estado = est.data as Estado | null;
  const dias = c.resumen_dias ?? [1, 2, 3, 4, 5];
  const roles = c.resumen_roles ?? ["comercial", "director", "admin"];
  const elegidos = c.informe_destinatarios ?? [];
  const nombre = (id: string) => estado?.gerencia.find((g) => g.id === id)?.nombre ?? "";

  const guardar = async () => {
    setMsg("");
    setError("");
    if (dias.length === 0) return setError("Elija al menos un día para el resumen diario.");
    if (roles.length === 0) return setError("Elija al menos un grupo que reciba el resumen diario.");
    setOcupado(true);
    const { error } = await supabase
      .from("configuracion")
      .update({
        aviso_resumen: c.aviso_resumen,
        resumen_hora: c.resumen_hora,
        resumen_dias: [...dias].sort(),
        resumen_roles: roles,
        resumen_vacio: c.resumen_vacio,
        informe_semanal: c.informe_semanal,
        informe_dia: c.informe_dia,
        informe_hora: c.informe_hora,
        // Solo personas que hoy tienen permiso de gerencia; la base vuelve a revisarlo al enviar.
        informe_destinatarios: elegidos.filter((id) => estado?.gerencia.some((g) => g.id === id) ?? true),
        actualizado_en: new Date().toISOString(),
      })
      .eq("id", 1);
    setOcupado(false);
    if (error) return setError(errorText(error));
    setMsg("Guardado. El cambio queda registrado en Seguridad › Auditoría.");
    est.reload();
  };
  const verEjemplo = async (tipo: Tipo) => {
    setError("");
    const { data, error } = await supabase.rpc("vista_previa_automatizacion", { p_tipo: tipo });
    if (error) return setError(errorText(error));
    setVista({ tipo, texto: String(data ?? "") });
  };
  const probar = async (tipo: Tipo) => {
    setMsg("");
    setError("");
    const { error } = await supabase.rpc("probar_automatizacion", { p_tipo: tipo });
    if (error) return setError(errorText(error));
    setMsg("Enviado a la cola. Le llega a su correo en uno o dos minutos (y por WhatsApp si lo tiene activado en Mi perfil).");
  };
  const alternar = <T,>(lista: T[], v: T, si: boolean) => (si ? [...lista.filter((x) => x !== v), v] : lista.filter((x) => x !== v));
  const ultimo = (tipo: Tipo) => estado?.envios.find((e) => e.tipo === tipo);

  return (
    <>
      {!c.avisos_activos && (
        <div className="warnbox">Los avisos por correo están apagados en Correos y solicitudes › Avisos por correo: mientras sigan así no sale ningún resumen.</div>
      )}
      {estado && estado.programada === false && (
        <div className="warnbox">La tarea programada «paih-automatizaciones» no existe en la base. Vuelva a ejecutar 20270310000000_resumenes_automaticos.sql.</div>
      )}
      <div className="grid2">
        <Panel titulo="Resumen diario a cada persona" color="adm">
          <label className="check">
            <input type="checkbox" checked={c.aviso_resumen} onChange={(e) => setC({ ...c, aviso_resumen: e.target.checked })} />
            Enviar el resumen diario<Ayuda id="resumen.diario" />
          </label>
          <p className="note">
            Cada persona recibe solo lo suyo: visitas de hoy (con el gerente y su teléfono), tareas vencidas y de hoy, oportunidades en riesgo
            (semáforo rojo), oportunidades sin próximo paso, propuestas que vencen en 7 días y su meta del mes. Llega por correo y, a quien lo
            active en Mi perfil, también por WhatsApp.
          </p>
          <fieldset disabled={!c.aviso_resumen}>
            <div className="row" style={{ alignItems: "flex-end" }}>
              <label style={{ width: 150 }}>
                Hora (Colombia)
                <SelectorHora valor={c.resumen_hora ?? 7} onCambio={(h) => setC({ ...c, resumen_hora: h })} />
              </label>
            </div>
            <div role="group" aria-label="Días del resumen diario" className="row" style={{ flexWrap: "wrap", gap: 10, marginTop: 8 }}>
              {DIAS.map((d) => (
                <label key={d.n} className="check" title={d.largo}>
                  <input type="checkbox" checked={dias.includes(d.n)} onChange={(e) => setC({ ...c, resumen_dias: alternar(dias, d.n, e.target.checked) })} />
                  {d.corto}
                </label>
              ))}
            </div>
            <div role="group" aria-label="Quiénes reciben el resumen diario" style={{ marginTop: 8 }}>
              <small className="note">Lo reciben:</small>
              <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
                {ROLES.map((r) => (
                  <label key={r.id} className="check">
                    <input type="checkbox" checked={roles.includes(r.id)} onChange={(e) => setC({ ...c, resumen_roles: alternar(roles, r.id, e.target.checked) })} />
                    {r.titulo}
                  </label>
                ))}
              </div>
            </div>
            <label className="check" style={{ marginTop: 8 }}>
              <input type="checkbox" checked={c.resumen_vacio ?? false} onChange={(e) => setC({ ...c, resumen_vacio: e.target.checked })} />
              Enviarlo aunque la persona no tenga nada pendiente<Ayuda id="resumen.vacio" />
            </label>
          </fieldset>
          <div className="actions">
            <button type="button" onClick={() => verEjemplo("resumen_diario")}>Ver el mío de hoy</button>
            <button type="button" onClick={() => probar("resumen_diario")}>Enviármelo ahora</button>
          </div>
          {ultimo("resumen_diario") && (
            <p className="note">
              Último envío: {new Date(ultimo("resumen_diario")!.creado_en).toLocaleString("es-CO")} a {ultimo("resumen_diario")!.enviados} personas.
            </p>
          )}
        </Panel>

        <Panel titulo="Informe semanal a la gerencia" color="adm">
          <label className="check">
            <input type="checkbox" checked={c.informe_semanal ?? true} onChange={(e) => setC({ ...c, informe_semanal: e.target.checked })} />
            Enviar el informe semanal<Ayuda id="resumen.semanal" />
          </label>
          <p className="note">
            Lo ganado y lo perdido en los últimos 7 días (con motivo y competidor), oportunidades nuevas, solicitudes de la web, actividades por
            comercial, el pronóstico del mes contra la meta y las oportunidades en riesgo. No incluye comisiones. Solo lo reciben personas con el
            permiso «Funciones de gerencia».
          </p>
          <fieldset disabled={!(c.informe_semanal ?? true)}>
            <div className="row" style={{ alignItems: "flex-end" }}>
              <label style={{ width: 150 }}>
                Día
                <select value={c.informe_dia ?? 1} onChange={(e) => setC({ ...c, informe_dia: Number(e.target.value) })}>
                  {DIAS.map((d) => <option key={d.n} value={d.n}>{d.largo}</option>)}
                </select>
              </label>
              <label style={{ width: 150 }}>
                Hora (Colombia)
                <SelectorHora valor={c.informe_hora ?? 7} onCambio={(h) => setC({ ...c, informe_hora: h })} />
              </label>
            </div>
            <div role="group" aria-label="Quiénes reciben el informe semanal" style={{ marginTop: 8 }}>
              <small className="note">Lo reciben (sin marcar a nadie, le llega a todos los que tienen el permiso):</small>
              {estado?.gerencia.length ? (
                estado.gerencia.map((g) => (
                  <label key={g.id} className="check">
                    <input
                      type="checkbox"
                      checked={elegidos.includes(g.id)}
                      onChange={(e) => setC({ ...c, informe_destinatarios: alternar(elegidos, g.id, e.target.checked) })}
                    />
                    {g.nombre} <small className="note">({g.rol === "admin" ? "Administrador" : "Gerente comercial"})</small>
                  </label>
                ))
              ) : (
                <p className="note">Cargando personas con permiso de gerencia…</p>
              )}
              {estado && estado.reciben_informe.length > 0 && (
                <small className="note">Hoy le llegaría a: {estado.reciben_informe.map(nombre).filter(Boolean).join(", ")}.</small>
              )}
            </div>
          </fieldset>
          <div className="actions">
            <button type="button" onClick={() => verEjemplo("informe_semanal")}>Ver cómo va esta semana</button>
            <button type="button" onClick={() => probar("informe_semanal")}>Enviármelo ahora</button>
          </div>
          {ultimo("informe_semanal") && (
            <p className="note">
              Último envío: {new Date(ultimo("informe_semanal")!.creado_en).toLocaleString("es-CO")} a {ultimo("informe_semanal")!.enviados} personas.
            </p>
          )}
        </Panel>
      </div>
      <ErrorBox error={error} />
      {msg && <div className="okbox">{msg}</div>}
      <div className="actions">
        <button type="button" className="primary" onClick={guardar} disabled={ocupado}>{ocupado ? "Guardando…" : "Guardar resúmenes"}</button>
      </div>
      {vista && (
        <Panel titulo={vista.tipo === "resumen_diario" ? "Así se ve su resumen de hoy" : "Así va el informe de esta semana"} color="adm">
          <pre className="vista-correo">{vista.texto}</pre>
        </Panel>
      )}
    </>
  );
}
