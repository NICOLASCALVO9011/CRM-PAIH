import { useEffect, useState } from "react";
import { Modal } from "./ui";
import { NumeroInput } from "./NumeroInput";
import { supabase, errorText } from "../lib/supabase";
import { useSession } from "../lib/session";
import { CATEGORIAS_PRONOSTICO, ETAPAS, MOTIVOS_PERDIDA, categoriaEfectiva, etapaFinal, etapasPermitidas, INFORMES_ACTUALES, MESES, ORIGENES, ROLES_COMPRA, TIPOS_TAREA, hoy, sugerirReactivacion, sumarDias } from "../lib/format";
import type { CategoriaPronostico, Contacto, Entidad, Oportunidad, Tarea } from "../lib/types";
import { baseNit, dvNit, nitCompleto } from "../lib/nit";
import { DEPARTAMENTOS, buscarDepartamento, buscarMunicipio, municipioPorCodigo, municipiosDe, normalizar } from "../lib/divipola";
import { correoValido, limpiar, telefonoNormalizado } from "../lib/validar";
import { useConfirmar } from "./Confirmar";
import { useNombreEmpresa } from "../lib/nombreSistema";
import { useTratamientos } from "../lib/tratamientos";

/** Municipio guardado de una entidad: por su código o, en entidades antiguas, por el nombre escrito. */
function ubicacionInicial(e?: Entidad | null) {
  const m = municipioPorCodigo(e?.municipio_codigo);
  if (m) return { depto: m.codigoDepartamento, municipio: m.codigo };
  const d = e?.departamento ? buscarDepartamento(e.departamento) : null;
  const ms = e?.ciudad ? buscarMunicipio(e.ciudad, d?.codigo) : [];
  if (ms.length === 1) return { depto: ms[0].codigoDepartamento, municipio: ms[0].codigo };
  return { depto: d?.codigo ?? "", municipio: "" };
}

type Guardado<T> = (fila: T) => void;

function useForm<T extends object>(inicial: T, abierto: boolean) {
  const [v, setV] = useState<T>(inicial);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    if (abierto) {
      setV(inicial);
      setError("");
      setOcupado(false);
    }
  }, [abierto]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof T>(k: K, val: T[K]) => setV((p) => ({ ...p, [k]: val }));
  return { v, set, error, setError, ocupado, setOcupado };
}

function ResponsableSelect({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const { perfiles } = useSession();
  return (
    <select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">Sin asignar</option>
      {perfiles
        .filter((p) => p.activo || p.id === value)
        .map((p) => (
          <option key={p.id} value={p.id}>
            {p.nombre || p.correo}
          </option>
        ))}
    </select>
  );
}

// ---------------------------------------------------------------------------
export function EntidadForm({
  abierto,
  entidad,
  onCerrar,
  onGuardado,
}: {
  abierto: boolean;
  entidad?: Entidad | null;
  onCerrar: () => void;
  onGuardado: Guardado<Entidad>;
}) {
  const { session } = useSession();
  const base = {
    nombre: entidad?.nombre ?? "",
    nit: baseNit(entidad?.nit),
    tipo: entidad?.tipo ?? "privada",
    complejidad: entidad?.complejidad ?? "Mediana",
    ...(() => { const u = ubicacionInicial(entidad); return { depto: u.depto, municipio_codigo: u.municipio }; })(),
    sedes: entidad?.sedes ?? 1,
    camas: entidad?.camas ?? null,
    origen: entidad?.origen ?? "",
    responsable_id: entidad?.responsable_id ?? session?.user.id ?? null,
    notas: entidad?.notas ?? "",
    sistema_informacion: entidad?.sistema_informacion ?? "",
    sistema_version: entidad?.sistema_version ?? "",
    informes_actuales: entidad?.informes_actuales ?? "",
    informes_vencen: entidad?.informes_vencen ?? null,
    mes_presupuesto: entidad?.mes_presupuesto ?? null,
  };
  const f = useForm(base, abierto);
  const enviar = async () => {
    const nombre = limpiar(f.v.nombre);
    if (!nombre) return f.setError("Escriba el nombre de la entidad.");
    const nit = nitCompleto(f.v.nit);
    if (nit === null) return f.setError("El NIT solo puede tener números (sin el dígito de verificación).");
    if (nit && baseNit(nit).length < 6) return f.setError("El NIT parece incompleto: revise los dígitos.");
    const muni = municipioPorCodigo(f.v.municipio_codigo);
    if (!muni) return f.setError("Seleccione el departamento y el municipio.");
    f.setOcupado(true);
    // Evita duplicar entidades: mismo NIT, o mismo nombre en el mismo municipio.
    const { data: parecidas, error: errBuscar } = await supabase.from("entidades").select("id,nombre,nit,municipio_codigo,ciudad");
    if (errBuscar) {
      f.setOcupado(false);
      return f.setError(errorText(errBuscar));
    }
    const otra = ((parecidas ?? []) as Pick<Entidad, "id" | "nombre" | "nit" | "municipio_codigo" | "ciudad">[]).find(
      (x) =>
        x.id !== entidad?.id &&
        ((nit && baseNit(x.nit) === baseNit(nit)) ||
          (normalizar(x.nombre) === normalizar(nombre) && (x.municipio_codigo === muni.codigo || normalizar(x.ciudad) === normalizar(muni.nombre)))),
    );
    if (otra) {
      f.setOcupado(false);
      return f.setError(
        nit && baseNit(otra.nit) === baseNit(nit)
          ? `El NIT ${nit} ya está registrado en «${otra.nombre}».`
          : `Ya existe «${otra.nombre}» en ${muni.nombre}. Búsquela en Entidades para no duplicarla.`,
      );
    }
    const { depto: _depto, ...resto } = f.v;
    void _depto;
    const datos = {
      ...resto,
      nit,
      nombre,
      ciudad: muni.nombre,
      departamento: muni.departamento,
      municipio_codigo: muni.codigo,
      sedes: Math.max(1, Number(f.v.sedes) || 1),
      sistema_informacion: limpiar(f.v.sistema_informacion),
      sistema_version: limpiar(f.v.sistema_version),
      informes_vencen: f.v.informes_vencen || null,
      mes_presupuesto: f.v.mes_presupuesto || null,
    };
    const q = entidad
      ? supabase.from("entidades").update(datos).eq("id", entidad.id).select().single()
      : supabase.from("entidades").insert(datos).select().single();
    const { data, error } = await q;
    f.setOcupado(false);
    if (error) return f.setError(errorText(error));
    onGuardado(data as Entidad);
  };
  return (
    <Modal titulo={entidad ? "Editar entidad" : "Nueva entidad"} abierto={abierto} onCerrar={onCerrar} onEnviar={enviar} ocupado={f.ocupado} error={f.error}>
      <div className="row">
        <label className="grow">
          Nombre de la entidad
          <input value={f.v.nombre} onChange={(e) => f.set("nombre", e.target.value)} required autoFocus />
        </label>
        <label style={{ width: 150 }}>
          NIT (sin DV)
          <input value={f.v.nit} inputMode="numeric" placeholder="900123456" onChange={(e) => f.set("nit", e.target.value)} />
        </label>
        <label style={{ width: 52 }} title="Dígito de verificación calculado con el algoritmo de la DIAN">
          DV
          <input value={(() => { const b = baseNit(f.v.nit); if (!b) return ""; const d = dvNit(b); return d === null ? "!" : String(d); })()} readOnly tabIndex={-1} aria-label="Dígito de verificación" style={{ textAlign: "center", background: "var(--chip)", fontWeight: 600 }} />
        </label>
      </div>
      <div className="row">
        <label className="grow">
          Tipo
          <select value={f.v.tipo} onChange={(e) => f.set("tipo", e.target.value as Entidad["tipo"])}>
            <option value="privada">Clínica u hospital privado</option>
            <option value="ese">ESE pública</option>
          </select>
        </label>
        <label style={{ width: 130 }}>
          Complejidad
          <select value={f.v.complejidad} onChange={(e) => f.set("complejidad", e.target.value as Entidad["complejidad"])}>
            <option>Baja</option>
            <option>Mediana</option>
            <option>Alta</option>
          </select>
        </label>
        <label style={{ width: 80 }}>
          Sedes
          <NumeroInput tipo="entero" value={f.v.sedes} onChange={(n) => f.set("sedes", n ?? 1)} />
        </label>
        <label style={{ width: 90 }}>
          Camas
          <NumeroInput tipo="entero" value={f.v.camas} onChange={(n) => f.set("camas", n)} />
        </label>
      </div>
      <div className="row">
        <label className="grow">
          Departamento
          <select value={f.v.depto} onChange={(e) => { f.set("depto", e.target.value); f.set("municipio_codigo", ""); }}>
            <option value="">Seleccione…</option>
            {DEPARTAMENTOS.map((d) => (
              <option key={d.codigo} value={d.codigo}>
                {d.nombre}
              </option>
            ))}
          </select>
        </label>
        <label className="grow">
          Municipio
          <select value={f.v.municipio_codigo} disabled={!f.v.depto} onChange={(e) => f.set("municipio_codigo", e.target.value)}>
            <option value="">{f.v.depto ? "Seleccione…" : "Primero el departamento"}</option>
            {f.v.depto &&
              municipiosDe(f.v.depto).map((m) => (
                <option key={m.codigo} value={m.codigo}>
                  {m.nombre}
                </option>
              ))}
          </select>
        </label>
      </div>
      {entidad && !entidad.municipio_codigo && entidad.ciudad && !municipioPorCodigo(f.v.municipio_codigo) && (
        <p className="note">Antes estaba escrito «{[entidad.ciudad, entidad.departamento].filter(Boolean).join(", ")}». Elíjalo de la lista.</p>
      )}
      <div className="row">
        <label className="grow">
          Origen del contacto
          <select value={f.v.origen} onChange={(e) => f.set("origen", e.target.value)}>
            {Object.entries(ORIGENES).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="grow">
          Responsable comercial
          <ResponsableSelect value={f.v.responsable_id} onChange={(id) => f.set("responsable_id", id)} />
        </label>
      </div>
      <fieldset className="grupo">
        <legend>Momento de compra</legend>
        <div className="row">
          <label className="grow">
            Sistema de información (ERP / historia clínica)
            <input value={f.v.sistema_informacion} maxLength={80} onChange={(e) => f.set("sistema_informacion", e.target.value)} />
          </label>
          <label style={{ width: 110 }}>
            Versión
            <input value={f.v.sistema_version} maxLength={40} onChange={(e) => f.set("sistema_version", e.target.value)} />
          </label>
        </div>
        <div className="row">
          <label className="grow">
            Con qué hacen hoy sus informes
            <select value={f.v.informes_actuales} onChange={(e) => f.set("informes_actuales", e.target.value as Entidad["informes_actuales"])}>
              {Object.entries(INFORMES_ACTUALES).map(([k, t]) => (
                <option key={k} value={k}>{t}</option>
              ))}
            </select>
          </label>
          <label style={{ width: 170 }}>
            Ese contrato vence
            <input type="date" value={f.v.informes_vencen ?? ""} onChange={(e) => f.set("informes_vencen", e.target.value || null)} />
          </label>
          <label style={{ width: 160 }}>
            Aprueban presupuesto en
            <select value={f.v.mes_presupuesto ?? ""} onChange={(e) => f.set("mes_presupuesto", e.target.value ? Number(e.target.value) : null)}>
              <option value="">Sin dato</option>
              {MESES.map((m, i) => (
                <option key={m} value={i + 1}>{m[0].toUpperCase() + m.slice(1)}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="note" style={{ margin: 0 }}>Con estas fechas el CRM crea una tarea 60 días antes del presupuesto y 90 días antes de que venza el contrato actual.</p>
      </fieldset>
      <label>
        Notas
        <textarea value={f.v.notas} onChange={(e) => f.set("notas", e.target.value)} />
      </label>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
export function ContactoForm({
  abierto,
  entidadId,
  contacto,
  onCerrar,
  onGuardado,
}: {
  abierto: boolean;
  entidadId: string;
  contacto?: Contacto | null;
  onCerrar: () => void;
  onGuardado: Guardado<Contacto>;
}) {
  const { confirmar } = useConfirmar();
  const tratamientos = useTratamientos();
  const base = {
    tratamiento: contacto?.tratamiento ?? "",
    nombre: contacto?.nombre ?? "",
    cargo: contacto?.cargo ?? "",
    correo: contacto?.correo ?? "",
    telefono: contacto?.telefono ?? "",
    rol_compra: contacto?.rol_compra ?? ("otro" as Contacto["rol_compra"]),
    es_gerente: contacto?.es_gerente ?? false,
    notas: contacto?.notas ?? "",
  };
  const f = useForm(base, abierto);
  const enviar = async () => {
    if (!limpiar(f.v.nombre)) return f.setError("Escriba el nombre del contacto.");
    if (!correoValido(f.v.correo)) return f.setError(`El correo «${f.v.correo.trim()}» no es válido.`);
    const telefono = telefonoNormalizado(f.v.telefono);
    if (telefono === null) return f.setError("El teléfono debe tener 10 dígitos (celular 3xx o fijo 60x), con o sin +57.");
    f.setOcupado(true);
    // Si se marca como gerente, se desmarca el anterior (solo hay uno por entidad).
    if (f.v.es_gerente) {
      let q = supabase.from("contactos").update({ es_gerente: false }).eq("entidad_id", entidadId).eq("es_gerente", true);
      if (contacto) q = q.neq("id", contacto.id);
      const { error } = await q;
      if (error) {
        f.setOcupado(false);
        return f.setError(errorText(error));
      }
    }
    const datos = { ...f.v, nombre: limpiar(f.v.nombre), correo: f.v.correo.trim().toLowerCase(), telefono, entidad_id: entidadId, rol_compra: f.v.es_gerente ? "gerente" : f.v.rol_compra };
    const q = contacto
      ? supabase.from("contactos").update(datos).eq("id", contacto.id).select().single()
      : supabase.from("contactos").insert(datos).select().single();
    const { data, error } = await q;
    f.setOcupado(false);
    if (error) return f.setError(errorText(error));
    onGuardado(data as Contacto);
  };
  const borrar = async () => {
    if (!contacto || !(await confirmar({ titulo: "Eliminar contacto", mensaje: `¿Eliminar a ${contacto.nombre}?`, textoAceptar: "Eliminar", peligro: true }))) return;
    const { error } = await supabase.from("contactos").delete().eq("id", contacto.id);
    if (error) return f.setError(errorText(error));
    onGuardado({ ...contacto, id: "" });
  };
  return (
    <Modal
      titulo={contacto ? "Editar contacto" : "Nuevo contacto"}
      abierto={abierto}
      onCerrar={onCerrar}
      onEnviar={enviar}
      ocupado={f.ocupado}
      error={f.error}
      extra={contacto ? <button type="button" className="danger" onClick={borrar}>Eliminar</button> : undefined}
    >
      <div className="row">
        <label style={{ width: 150 }}>
          Tratamiento
          <select value={f.v.tratamiento} onChange={(e) => f.set("tratamiento", e.target.value)} title="Va en la carta de la propuesta y en los correos: «Doctora Ana Pérez», «Estimada Dra. Pérez»">
            <option value="">Ninguno</option>
            {tratamientos.map((t) => (
              <option key={t.titulo} value={t.titulo}>
                {t.titulo} ({t.abrev})
              </option>
            ))}
            {f.v.tratamiento && !tratamientos.some((t) => t.titulo === f.v.tratamiento) && <option value={f.v.tratamiento}>{f.v.tratamiento}</option>}
          </select>
        </label>
        <label className="grow">
          Nombre
          <input value={f.v.nombre} onChange={(e) => f.set("nombre", e.target.value)} required autoFocus placeholder="Sin «Dr.» ni «Dra.»: eso va en Tratamiento" />
        </label>
        <label className="grow">
          Cargo
          <input value={f.v.cargo} onChange={(e) => f.set("cargo", e.target.value)} placeholder="Gerente general" />
        </label>
      </div>
      <div className="row">
        <label className="grow">
          Correo
          <input type="email" value={f.v.correo} onChange={(e) => f.set("correo", e.target.value)} />
        </label>
        <label className="grow">
          Teléfono
          <input type="tel" value={f.v.telefono} onChange={(e) => f.set("telefono", e.target.value)} />
        </label>
      </div>
      <div className="row">
        <label className="grow">
          Rol en la compra
          <select value={f.v.es_gerente ? "gerente" : f.v.rol_compra} disabled={f.v.es_gerente} onChange={(e) => f.set("rol_compra", e.target.value as Contacto["rol_compra"])}>
            {Object.entries(ROLES_COMPRA).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="check grow">
          <input type="checkbox" checked={f.v.es_gerente} onChange={(e) => f.set("es_gerente", e.target.checked)} />
          Es el gerente de la entidad (va en la propuesta)
        </label>
      </div>
      <label>
        Notas
        <textarea value={f.v.notas} onChange={(e) => f.set("notas", e.target.value)} />
      </label>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
export function OportunidadForm({
  abierto,
  oportunidad,
  entidadId,
  onCerrar,
  onGuardado,
}: {
  abierto: boolean;
  oportunidad?: Oportunidad | null;
  entidadId?: string;
  onCerrar: () => void;
  onGuardado: Guardado<Oportunidad>;
}) {
  const empresa = useNombreEmpresa();
  const { avisar } = useConfirmar();
  const { session, puede, nombre } = useSession();
  const [entidades, setEntidades] = useState<Pick<Entidad, "id" | "nombre">[]>([]);
  const base = {
    entidad_id: oportunidad?.entidad_id ?? entidadId ?? "",
    nueva_entidad: "",
    titulo: oportunidad?.titulo ?? `Tableros ${empresa}`,
    etapa: oportunidad?.etapa ?? ("prospecto" as Oportunidad["etapa"]),
    valor_mensual: oportunidad?.valor_mensual ?? 0,
    probabilidad: oportunidad?.probabilidad ?? 10,
    cierre_estimado: oportunidad?.cierre_estimado ?? "",
    categoria_pronostico: (oportunidad?.categoria_pronostico ?? "") as CategoriaPronostico | "",
    inicio_servicio: oportunidad?.inicio_servicio ?? "",
    motivo_perdida: oportunidad?.motivo_perdida ?? "",
    responsable_id: oportunidad?.responsable_id ?? session?.user.id ?? null,
    paso_titulo: "Primer contacto con el gerente",
    paso_tipo: "llamada" as Tarea["tipo"],
    paso_vence: hoy(),
    perdida: perdidaVacia(oportunidad),
  };
  const f = useForm(base, abierto);
  // Probabilidad sugerida por etapa: la que calcula la base de datos (real o fija según Configuración).
  const [probSugerida, setProbSugerida] = useState<Partial<Record<Oportunidad["etapa"], number>>>({});
  useEffect(() => {
    if (!abierto) return;
    Promise.all(
      ETAPAS.filter((e) => !etapaFinal(e.id)).map((e) =>
        supabase.rpc("prob_por_etapa", { p_etapa: e.id }).then(({ data }) => [e.id, data as number | null] as const),
      ),
    ).then((pares) => setProbSugerida(Object.fromEntries(pares.filter(([, v]) => typeof v === "number"))));
  }, [abierto]);
  const pidePrimerPaso = !oportunidad && !etapaFinal(f.v.etapa);
  useEffect(() => {
    if (!abierto || entidadId || oportunidad) return;
    supabase
      .from("entidades")
      .select("id,nombre")
      .order("nombre")
      .then(({ data }) => setEntidades((data as Pick<Entidad, "id" | "nombre">[]) ?? []));
  }, [abierto, entidadId, oportunidad]);

  const enviar = async () => {
    if (!f.v.titulo.trim()) return f.setError("Escriba un nombre para la oportunidad.");
    const perd = f.v.etapa === "perdida" ? columnasPerdida(f.v.perdida) : null;
    if (perd && "error" in perd) return f.setError(perd.error);
    if (pidePrimerPaso && !f.v.paso_titulo.trim()) return f.setError("Escriba el primer paso: toda oportunidad abierta debe tener una tarea pendiente.");
    if (pidePrimerPaso && (!f.v.paso_vence || f.v.paso_vence < hoy())) return f.setError("El primer paso necesita una fecha de hoy en adelante.");
    f.setOcupado(true);
    let entidad_id = f.v.entidad_id;
    if (!oportunidad && !entidadId && entidad_id === "__nueva") {
      if (!f.v.nueva_entidad.trim()) {
        f.setOcupado(false);
        return f.setError("Escriba el nombre de la nueva entidad.");
      }
      const { data, error } = await supabase
        .from("entidades")
        .insert({ nombre: f.v.nueva_entidad.trim(), responsable_id: f.v.responsable_id })
        .select("id")
        .single();
      if (error) {
        f.setOcupado(false);
        return f.setError(errorText(error));
      }
      entidad_id = (data as { id: string }).id;
    }
    if (!entidad_id) {
      f.setOcupado(false);
      return f.setError("Elija la entidad.");
    }
    const datos = {
      entidad_id,
      titulo: f.v.titulo.trim(),
      etapa: f.v.etapa,
      valor_mensual: Math.max(0, Number(f.v.valor_mensual) || 0),
      probabilidad: Math.min(100, Math.max(0, Number(f.v.probabilidad) || 0)),
      cierre_estimado: f.v.cierre_estimado || null,
      categoria_pronostico: etapaFinal(f.v.etapa) ? null : f.v.categoria_pronostico || null,
      ...(f.v.etapa === "ganada" && f.v.inicio_servicio ? { inicio_servicio: f.v.inicio_servicio } : {}),
      motivo_perdida: "",
      responsable_id: f.v.responsable_id,
      ...(perd && "cols" in perd ? perd.cols : {}),
    };
    const q = oportunidad
      ? supabase.from("oportunidades").update(datos).eq("id", oportunidad.id).select("*, entidades(id,nombre,ciudad)").single()
      : supabase.from("oportunidades").insert(datos).select("*, entidades(id,nombre,ciudad)").single();
    const { data, error } = await q;
    if (error) {
      f.setOcupado(false);
      return f.setError(errorText(error));
    }
    const nueva = data as Oportunidad;
    if (pidePrimerPaso) {
      const { error: e2 } = await supabase.from("tareas").insert({
        oportunidad_id: nueva.id,
        entidad_id: nueva.entidad_id,
        titulo: f.v.paso_titulo.trim(),
        tipo: f.v.paso_tipo,
        vence: f.v.paso_vence,
        responsable_id: nueva.responsable_id,
      });
      if (e2) {
        f.setOcupado(false);
        // La oportunidad ya quedó creada: se avisa y se abre igual para agendar desde allí.
        await avisar("La oportunidad se creó, pero no pude agendar el primer paso: " + errorText(e2) + ". Agéndelo desde la oportunidad.", "Primer paso sin agendar");
      }
    }
    f.setOcupado(false);
    onGuardado(nueva);
  };

  return (
    <Modal titulo={oportunidad ? "Editar oportunidad" : "Nueva oportunidad"} abierto={abierto} onCerrar={onCerrar} onEnviar={enviar} ocupado={f.ocupado} error={f.error}>
      {!oportunidad && !entidadId && (
        <div className="row">
          <label className="grow">
            Entidad
            <select value={f.v.entidad_id} onChange={(e) => f.set("entidad_id", e.target.value)} required>
              <option value="">Elija una entidad…</option>
              <option value="__nueva">＋ Crear entidad nueva</option>
              {entidades.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.nombre}
                </option>
              ))}
            </select>
          </label>
          {f.v.entidad_id === "__nueva" && (
            <label className="grow">
              Nombre de la nueva entidad
              <input value={f.v.nueva_entidad} onChange={(e) => f.set("nueva_entidad", e.target.value)} autoFocus />
            </label>
          )}
        </div>
      )}
      <label>
        Nombre de la oportunidad
        <input value={f.v.titulo} onChange={(e) => f.set("titulo", e.target.value)} required />
      </label>
      <div className="row">
        <label className="grow">
          Etapa
          <select
            value={f.v.etapa}
            onChange={(e) => {
              const et = e.target.value as Oportunidad["etapa"];
              f.set("etapa", et);
              f.set("probabilidad", probSugerida[et] ?? ETAPAS.find((x) => x.id === et)?.prob ?? f.v.probabilidad);
            }}
            disabled={!!oportunidad && etapaFinal(oportunidad.etapa)}
          >
            {(oportunidad ? etapasPermitidas(oportunidad.etapa) : ETAPAS).map((e) => (
              <option key={e.id} value={e.id}>
                {e.nombre}
              </option>
            ))}
          </select>
        </label>
        <label style={{ width: 110 }}>
          Probabilidad
          <NumeroInput tipo="porcentaje" max={100} value={f.v.probabilidad} onChange={(n) => f.set("probabilidad", Math.round(n ?? 0))} />
        </label>
      </div>
      {f.v.etapa === "perdida" && <PerdidaCampos v={f.v.perdida} onChange={(d) => f.set("perdida", d)} />}
      <div className="row">
        <label className="grow">
          Valor mensual estimado (COP)
          <NumeroInput tipo="pesos" value={f.v.valor_mensual} onChange={(n) => f.set("valor_mensual", n ?? 0)} />
        </label>
        <label className="grow">
          Cierre estimado
          <input type="date" value={f.v.cierre_estimado} onChange={(e) => f.set("cierre_estimado", e.target.value)} />
        </label>
        <label className="grow">
          Responsable
          {puede("reasignar") ? (
            <ResponsableSelect value={f.v.responsable_id} onChange={(id) => f.set("responsable_id", id)} />
          ) : (
            <input value={nombre(f.v.responsable_id)} readOnly title="Su rol no reasigna oportunidades" />
          )}
        </label>
      </div>
      {f.v.etapa === "ganada" && (
        <label>
          Inicio del servicio
          <input type="date" value={f.v.inicio_servicio} onChange={(e) => f.set("inicio_servicio", e.target.value)} />
          <span className="note">
            Vacío = hoy. Con la fecha se calcula la renovación anual. Si es un cliente antiguo (inicio hace más de 30 días), no se agendan tareas de implementación.
          </span>
        </label>
      )}
      {!etapaFinal(f.v.etapa) && (
        <label>
          Pronóstico
          <select value={f.v.categoria_pronostico} onChange={(e) => f.set("categoria_pronostico", e.target.value as CategoriaPronostico | "")}>
            <option value="">Automático según la etapa ({CATEGORIAS_PRONOSTICO[categoriaEfectiva(f.v.etapa, null) as CategoriaPronostico].nombre})</option>
            {(Object.keys(CATEGORIAS_PRONOSTICO) as CategoriaPronostico[]).map((c) => (
              <option key={c} value={c}>
                {CATEGORIAS_PRONOSTICO[c].nombre}: {CATEGORIAS_PRONOSTICO[c].ayuda}
              </option>
            ))}
          </select>
        </label>
      )}
      {pidePrimerPaso && (
        <div className="proximo">
          <div className="proximo-head">
            <b>Primer paso</b>
            <span className="note">Obligatorio: toda oportunidad abierta debe tener una tarea pendiente.</span>
          </div>
          <label>
            Qué sigue
            <input value={f.v.paso_titulo} onChange={(e) => f.set("paso_titulo", e.target.value)} maxLength={300} />
          </label>
          <div className="row">
            <label className="grow">
              Tipo
              <select value={f.v.paso_tipo} onChange={(e) => f.set("paso_tipo", e.target.value as Tarea["tipo"])}>
                {Object.entries(TIPOS_TAREA).map(([k, t]) => (
                  <option key={k} value={k}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label className="grow">
              Fecha
              <input type="date" value={f.v.paso_vence} min={hoy()} onChange={(e) => f.set("paso_vence", e.target.value)} />
            </label>
          </div>
        </div>
      )}
      <p className="note">El valor mensual se actualiza solo cuando se envía una propuesta desde el cotizador.</p>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
export function TareaForm({
  abierto,
  tarea,
  oportunidadId,
  entidadId,
  onCerrar,
  onGuardado,
  sugerida,
}: {
  abierto: boolean;
  tarea?: Tarea | null;
  oportunidadId?: string | null;
  entidadId?: string | null;
  onCerrar: () => void;
  onGuardado: Guardado<Tarea>;
  /** Tarea nueva ya llena (por ejemplo, el siguiente paso que sugiere el asistente con IA). */
  sugerida?: Pick<Tarea, "titulo" | "tipo" | "vence"> | null;
}) {
  const { confirmar } = useConfirmar();
  const { session } = useSession();
  const base = {
    titulo: tarea?.titulo ?? sugerida?.titulo ?? "",
    tipo: tarea?.tipo ?? sugerida?.tipo ?? ("llamada" as Tarea["tipo"]),
    vence: tarea?.vence ?? sugerida?.vence ?? hoy(),
    responsable_id: tarea?.responsable_id ?? session?.user.id ?? null,
    resultado: tarea?.resultado ?? "",
  };
  const f = useForm(base, abierto);
  const enviar = async () => {
    if (!f.v.titulo.trim()) return f.setError("Escriba qué hay que hacer.");
    f.setOcupado(true);
    const datos = {
      ...f.v,
      titulo: f.v.titulo.trim(),
      oportunidad_id: tarea ? tarea.oportunidad_id : oportunidadId ?? null,
      entidad_id: tarea ? tarea.entidad_id : entidadId ?? null,
    };
    const q = tarea
      ? supabase.from("tareas").update(datos).eq("id", tarea.id).select("*, entidades(nombre), oportunidades(titulo)").single()
      : supabase.from("tareas").insert(datos).select("*, entidades(nombre), oportunidades(titulo)").single();
    const { data, error } = await q;
    f.setOcupado(false);
    if (error) return f.setError(errorText(error));
    onGuardado(data as Tarea);
  };
  const borrar = async () => {
    if (!tarea || !(await confirmar({ titulo: "Eliminar tarea", mensaje: "¿Eliminar esta tarea?", textoAceptar: "Eliminar", peligro: true }))) return;
    const { error } = await supabase.from("tareas").delete().eq("id", tarea.id);
    if (error) return f.setError(errorText(error));
    onGuardado({ ...tarea, id: "" });
  };
  return (
    <Modal
      titulo={tarea ? "Editar tarea" : "Nueva tarea de seguimiento"}
      abierto={abierto}
      onCerrar={onCerrar}
      onEnviar={enviar}
      ocupado={f.ocupado}
      error={f.error}
      extra={tarea ? <button type="button" className="danger" onClick={borrar}>Eliminar</button> : undefined}
    >
      <label>
        Qué hay que hacer
        <input value={f.v.titulo} onChange={(e) => f.set("titulo", e.target.value)} placeholder="Llamar al gerente para agendar la demo" required autoFocus />
      </label>
      <div className="row">
        <label className="grow">
          Tipo
          <select value={f.v.tipo} onChange={(e) => f.set("tipo", e.target.value as Tarea["tipo"])}>
            {Object.entries(TIPOS_TAREA).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="grow">
          Fecha límite
          <input type="date" value={f.v.vence} onChange={(e) => f.set("vence", e.target.value)} required />
        </label>
        <label className="grow">
          Responsable
          <ResponsableSelect value={f.v.responsable_id} onChange={(id) => f.set("responsable_id", id)} />
        </label>
      </div>
      {tarea && (
        <label>
          Resultado
          <textarea value={f.v.resultado} onChange={(e) => f.set("resultado", e.target.value)} placeholder="Qué pasó y qué sigue" />
        </label>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
/** Corrección de etapa (retroceder o reabrir), solo para el gerente comercial o el administrador. */
export function CorregirEtapaForm({
  abierto,
  oportunidad,
  onCerrar,
  onGuardado,
}: {
  abierto: boolean;
  oportunidad: Oportunidad;
  onCerrar: () => void;
  onGuardado: () => void;
}) {
  const f = useForm({ etapa: "" as Oportunidad["etapa"] | "", motivo: "", motivo_perdida: "" }, abierto);
  const enviar = async () => {
    if (!f.v.etapa) return f.setError("Elija la etapa correcta.");
    if (!f.v.motivo.trim()) return f.setError("Escriba el motivo de la corrección: queda en el historial.");
    if (f.v.etapa === "perdida" && !f.v.motivo_perdida) return f.setError("Elija el motivo de pérdida.");
    f.setOcupado(true);
    const { error } = await supabase.rpc("corregir_etapa", {
      p_oportunidad: oportunidad.id,
      p_etapa: f.v.etapa,
      p_motivo: f.v.motivo.trim(),
      p_motivo_perdida: f.v.motivo_perdida,
    });
    f.setOcupado(false);
    if (error) return f.setError(errorText(error));
    onGuardado();
  };
  return (
    <Modal titulo="Corregir la etapa" abierto={abierto} onCerrar={onCerrar} onEnviar={enviar} ocupado={f.ocupado} error={f.error}>
      <p className="note">
        El embudo solo avanza. Como director puede devolver la oportunidad o reabrirla si está ganada o perdida. El cambio y el motivo quedan en el historial.
      </p>
      <label>
        Etapa correcta
        <select value={f.v.etapa} onChange={(e) => f.set("etapa", e.target.value as Oportunidad["etapa"])}>
          <option value="">Elija…</option>
          {ETAPAS.filter((e) => e.id !== oportunidad.etapa).map((e) => (
            <option key={e.id} value={e.id}>
              {e.nombre}
            </option>
          ))}
        </select>
      </label>
      {f.v.etapa === "perdida" && (
        <label>
          Motivo de pérdida
          <select value={f.v.motivo_perdida} onChange={(e) => f.set("motivo_perdida", e.target.value)}>
            <option value="">Elija el motivo…</option>
            {Object.entries(MOTIVOS_PERDIDA).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Motivo de la corrección
        <textarea value={f.v.motivo} onChange={(e) => f.set("motivo", e.target.value)} placeholder="Ej.: se marcó Ganada por error; el cliente aún no firma." />
      </label>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
/** Lo que se pide al marcar una oportunidad como perdida. */
export interface DatosPerdida {
  motivo: string;
  competidor: string;
  comentario: string;
  reactivar: boolean;
  reactivar_en: string;
}
export const perdidaVacia = (o?: Partial<Oportunidad> | null): DatosPerdida => ({
  motivo: o?.motivo_perdida ?? "",
  competidor: o?.competidor ?? "",
  comentario: o?.comentario_perdida ?? "",
  reactivar: !!o?.reactivar_en,
  reactivar_en: o?.reactivar_en ?? "",
});
/** Valida y convierte a columnas de oportunidades; devuelve el error si falta algo. */
export function columnasPerdida(d: DatosPerdida): { error: string } | { cols: Partial<Oportunidad> } {
  if (!d.motivo) return { error: "Elija el motivo de pérdida." };
  if (d.reactivar && (!d.reactivar_en || d.reactivar_en <= hoy())) return { error: "La fecha para volver a intentar debe ser posterior a hoy." };
  return {
    cols: {
      motivo_perdida: d.motivo,
      competidor: d.competidor.trim(),
      comentario_perdida: d.comentario.trim(),
      reactivar_en: d.reactivar ? d.reactivar_en : null,
    },
  };
}

/** Motivo, competidor, comentario y fecha para volver a intentar. */
export function PerdidaCampos({ v, onChange, sinComentario }: { v: DatosPerdida; onChange: (v: DatosPerdida) => void; sinComentario?: boolean }) {
  const set = (c: Partial<DatosPerdida>) => onChange({ ...v, ...c });
  return (
    <>
      <label>
        ¿Por qué se perdió?
        <select
          value={v.motivo}
          onChange={(e) => {
            const m = e.target.value;
            const sug = sugerirReactivacion(m);
            set({ motivo: m, reactivar: !!sug, reactivar_en: sug || v.reactivar_en });
          }}
          required
        >
          <option value="">Elija el motivo…</option>
          {Object.entries(MOTIVOS_PERDIDA).map(([k, t]) => (
            <option key={k} value={k}>
              {t}
            </option>
          ))}
        </select>
      </label>
      {(v.motivo === "otro_proveedor" || v.motivo === "precio") && (
        <label>
          {v.motivo === "otro_proveedor" ? "¿Con quién se fue?" : "¿Contra qué proveedor o precio se comparó?"}
          <input value={v.competidor} onChange={(e) => set({ competidor: e.target.value })} maxLength={200} placeholder="Nombre del competidor" />
        </label>
      )}
      {!sinComentario && (
        <label>
          Qué pasó (opcional)
          <textarea
            value={v.comentario}
            onChange={(e) => set({ comentario: e.target.value })}
            maxLength={2000}
            placeholder="Ej.: el presupuesto 2027 se aprueba en noviembre; pidió que lo llamemos en octubre."
          />
        </label>
      )}
      <div className="proximo">
        <label className="check">
          <input
            type="checkbox"
            checked={v.reactivar}
            onChange={(e) => set({ reactivar: e.target.checked, reactivar_en: v.reactivar_en || sugerirReactivacion(v.motivo) || sumarDias(hoy(), 180) })}
          />
          Volver a intentar más adelante
        </label>
        {v.reactivar && (
          <label style={{ maxWidth: 220 }}>
            Fecha
            <input type="date" value={v.reactivar_en} min={sumarDias(hoy(), 1)} onChange={(e) => set({ reactivar_en: e.target.value })} />
          </label>
        )}
        <p className="note" style={{ margin: 0 }}>
          {v.reactivar ? "Ese día el CRM le pondrá la tarea «Reactivar» con este contexto." : "No se agenda nada; la oportunidad queda solo como historia."}
        </p>
      </div>
    </>
  );
}
