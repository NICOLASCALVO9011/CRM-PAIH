import { useState } from "react";
import { Link } from "react-router-dom";
import { supabase, errorText } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { diasDesde, etapaFinal } from "../lib/format";
import type { Contacto, Oportunidad, Papel, Participante, Postura } from "../lib/types";
import { Panel } from "./ui";
import { useConfirmar } from "./Confirmar";

export const PAPELES: Record<Papel, string> = {
  firma: "Firma (gerente)",
  decide: "Decide",
  influye: "Influye",
  tecnico: "Evalúa lo técnico",
  usuario: "Usará los tableros",
};

export const POSTURAS: Record<Postura, { nombre: string; color: string }> = {
  a_favor: { nombre: "A favor", color: "var(--m-rad)" },
  neutral: { nombre: "Neutral", color: "var(--teal)" },
  en_contra: { nombre: "En contra", color: "var(--bad)" },
  sin_conocer: { nombre: "Sin conocer", color: "var(--muted)" },
};

const haceDias = (n: number) => (n === 0 ? "hoy" : n === 1 ? "ayer" : `hace ${n} días`);

/** Alertas del comité de compra según la etapa. */
export function alertasComite(o: Pick<Oportunidad, "etapa">, ps: Pick<Participante, "papel" | "postura">[]) {
  if (etapaFinal(o.etapa)) return [];
  const a: string[] = [];
  if (ps.length === 0) a.push("No hay nadie de la entidad registrado en esta oportunidad.");
  else if (ps.length === 1) a.push("Solo hay una persona: en clínicas y hospitales decide un grupo. Si esa persona se va, la venta se cae.");
  if (ps.length && !ps.some((p) => p.papel === "firma" || p.papel === "decide")) a.push("Falta identificar quién decide o firma.");
  if (ps.some((p) => p.postura === "en_contra")) a.push("Hay alguien en contra: planee cómo responder a su objeción.");
  return a;
}

/** Quiénes de la entidad participan en la compra, con su papel, postura y último contacto. */
export function ComitePanel({ oportunidad }: { oportunidad: Oportunidad }) {
  const { confirmar } = useConfirmar();
  const q = useQuery(() => supabase.from("comite_compra").select("*").eq("oportunidad_id", oportunidad.id).order("creado_en"), [oportunidad.id]);
  const cs = useQuery(() => supabase.from("contactos").select("id,nombre,cargo,rol_compra,es_gerente").eq("entidad_id", oportunidad.entidad_id).order("nombre"), [oportunidad.entidad_id]);
  const [agregar, setAgregar] = useState("");
  const [error, setError] = useState("");
  const ps = (q.data as Participante[] | null) ?? [];
  const disponibles = ((cs.data as Contacto[] | null) ?? []).filter((c) => !ps.some((p) => p.contacto_id === c.id));
  const alertas = alertasComite(oportunidad, ps);

  const cambiar = async (p: Participante, cambio: Partial<Pick<Participante, "papel" | "postura">>) => {
    setError("");
    (q.setData as (v: unknown) => void)(ps.map((x) => (x.contacto_id === p.contacto_id ? { ...x, ...cambio } : x)));
    const { error } = await supabase.from("oportunidad_contactos").update(cambio).eq("oportunidad_id", oportunidad.id).eq("contacto_id", p.contacto_id);
    if (error) setError(errorText(error));
    q.reload();
  };
  const quitar = async (p: Participante) => {
    if (!(await confirmar({ titulo: "Quitar del comité", mensaje: `¿Quitar a ${p.nombre} de esta oportunidad? El contacto sigue en la entidad.`, textoAceptar: "Quitar" }))) return;
    setError("");
    const { error } = await supabase.from("oportunidad_contactos").delete().eq("oportunidad_id", oportunidad.id).eq("contacto_id", p.contacto_id);
    if (error) setError(errorText(error));
    q.reload();
  };
  const sumar = async (id: string) => {
    if (!id) return;
    setError("");
    const c = ((cs.data as Contacto[] | null) ?? []).find((x) => x.id === id);
    const papel: Papel = c?.es_gerente || c?.rol_compra === "gerente" ? "firma" : c?.rol_compra === "decisor" ? "decide" : c?.rol_compra === "tecnico" ? "tecnico" : "influye";
    const { error } = await supabase.from("oportunidad_contactos").insert({ oportunidad_id: oportunidad.id, contacto_id: id, papel });
    if (error) setError(errorText(error));
    setAgregar("");
    q.reload();
  };

  return (
    <Panel titulo={`Quiénes deciden (${ps.length})`} color="fact">
      {alertas.map((a) => (
        <div key={a} className="warnbox" style={{ marginBottom: 6 }}>
          {a}
        </div>
      ))}
      {ps.length > 0 && (
        <ul className="comite">
          {ps.map((p) => (
            <li key={p.contacto_id} style={{ ["--c" as string]: POSTURAS[p.postura].color }}>
              <div className="quien">
                <b>{p.nombre}</b>
                <span className="note">
                  {p.cargo || "Sin cargo"}
                  {" · "}
                  {p.ultimo_contacto ? "último contacto " + haceDias(diasDesde(p.ultimo_contacto)) : "sin actividades registradas"}
                </span>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <select value={p.papel} onChange={(e) => cambiar(p, { papel: e.target.value as Papel })} aria-label={"Papel de " + p.nombre}>
                  {Object.entries(PAPELES).map(([k, t]) => (
                    <option key={k} value={k}>
                      {t}
                    </option>
                  ))}
                </select>
                <select className="postura" value={p.postura} onChange={(e) => cambiar(p, { postura: e.target.value as Postura })} aria-label={"Postura de " + p.nombre}>
                  {Object.entries(POSTURAS).map(([k, t]) => (
                    <option key={k} value={k}>
                      {t.nombre}
                    </option>
                  ))}
                </select>
                <button type="button" className="ghost danger" aria-label={"Quitar a " + p.nombre} onClick={() => quitar(p)}>
                  ×
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="row" style={{ alignItems: "flex-end" }}>
        <label className="grow">
          Agregar a alguien de la entidad
          <select value={agregar} onChange={(e) => sumar(e.target.value)} disabled={!disponibles.length}>
            <option value="">{disponibles.length ? "Elija un contacto…" : "Todos los contactos ya están"}</option>
            {disponibles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
                {c.cargo ? " · " + c.cargo : ""}
              </option>
            ))}
          </select>
        </label>
        <Link className="btn" to={`/entidades/${oportunidad.entidad_id}`}>Nuevo contacto</Link>
      </div>
      {error && <div className="error">{error}</div>}
    </Panel>
  );
}
