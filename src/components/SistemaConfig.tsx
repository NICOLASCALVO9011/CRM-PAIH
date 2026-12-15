import { useEffect, useState } from "react";
import migraciones from "virtual:migraciones";
import { supabase, errorText } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { aplicarNombreSistema, nombreEmpresa, NOMBRE_POR_DEFECTO, useNombreSistema } from "../lib/nombreSistema";
import { ErrorBox, Panel } from "./ui";
import { Ayuda } from "./Ayuda";
import { useConfirmar } from "./Confirmar";
import {
  aplicarMarca, borrarLogo, COLORES_PAIH, HEX, MARCA_VACIA, MAX_LOGO, revisarColores, subirLogo, TIPOS_LOGO, urlLogo, useMarca, type Marca,
} from "../lib/marca";

const NOMBRE_VALIDO = /^[^<>"\r\n]{2,60}$/;

/** Nombre del sistema: solo el administrador. El cambio queda en Seguridad › Auditoría. */
function NombreSistema() {
  const q = useQuery(() => supabase.from("configuracion").select("nombre_sistema").eq("id", 1).maybeSingle(), []);
  const actual = (q.data as { nombre_sistema?: string } | null)?.nombre_sistema;
  const [nombre, setNombre] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (actual) setNombre(actual);
  }, [actual]);
  if (q.error || (q.data && actual === undefined)) {
    return (
      <Panel titulo="Nombre del sistema" color="adm">
        <p className="note">Para cambiar el nombre, primero se debe aplicar en la base la actualización 20270225000000_nombre_sistema (vea «Actualizaciones de la base» aquí al lado).</p>
      </Panel>
    );
  }
  const limpio = nombre.trim().replace(/\s+/g, " ");
  const guardar = async () => {
    setMsg("");
    setError("");
    if (!NOMBRE_VALIDO.test(limpio)) return setError("Escriba un nombre de 2 a 60 caracteres, sin < > ni comillas.");
    const { error } = await supabase.from("configuracion").update({ nombre_sistema: limpio, actualizado_en: new Date().toISOString() }).eq("id", 1);
    if (error) return setError(errorText(error));
    aplicarNombreSistema(limpio);
    setMsg("Guardado. Ya se ve en el menú, en la pestaña del navegador, en las propuestas y en los próximos correos y avisos.");
    q.reload();
  };
  return (
    <Panel titulo="Nombre del sistema" color="adm">
      <label>
        <span>Nombre<Ayuda id="sistema.nombre" /></span>
        <input value={nombre} maxLength={60} placeholder={NOMBRE_POR_DEFECTO} onChange={(e) => setNombre(e.target.value)} />
      </label>
      <p className="note">
        Se usa en todo el sistema de dos formas. Como <b>nombre del sistema</b> («{limpio || NOMBRE_POR_DEFECTO}»): menú, ingreso, pestaña del
        navegador, resúmenes y correos de aviso del equipo. Como <b>nombre de la empresa</b> («{nombreEmpresa(limpio || NOMBRE_POR_DEFECTO)}», el mismo
        sin «CRM» al inicio): lo que ven los clientes (propuesta en Word y PDF, propuesta en línea, formulario de contacto, respuesta automática,
        plantillas de correo y WhatsApp) y textos como «Tableros {nombreEmpresa(limpio || NOMBRE_POR_DEFECTO)}».
      </p>
      <p className="note">
        Al guardar, las plantillas, la guía de etapas, la calificación y las instrucciones del asistente que traen el nombre anterior se
        actualizan solas. Las plantillas de WhatsApp ya aprobadas por Meta no cambian su texto: con un nombre nuevo hay que crearlas de nuevo
        en Meta. Los datos legales de quien factura (razón social, NIT) están en ERP › Emisor, y el prefijo del número de las propuestas, en
        Configuración › Propuestas. Solo el administrador cambia el nombre y el cambio queda en Seguridad › Auditoría.
      </p>
      <ErrorBox error={error} />
      {msg && <div className="okbox">{msg}</div>}
      <div className="actions">
        <button type="button" className="primary" disabled={!limpio || limpio === actual} onClick={guardar}>Guardar nombre</button>
        {actual !== NOMBRE_POR_DEFECTO && (
          <button type="button" onClick={() => setNombre(NOMBRE_POR_DEFECTO)}>Volver a «{NOMBRE_POR_DEFECTO}»</button>
        )}
      </div>
    </Panel>
  );
}

type ClaveColor = "principal" | "acento" | "fondo";
const CAMPOS: { clave: ClaveColor; titulo: string; ayuda: string }[] = [
  { clave: "principal", titulo: "Color principal", ayuda: "Menú, encabezados de paneles y títulos" },
  { clave: "acento", titulo: "Color de botones", ayuda: "Botones principales y pestaña activa" },
  { clave: "fondo", titulo: "Color de fondo", ayuda: "Fondo de todas las pantallas" },
];

/** Colores del sistema: solo el administrador. Revisa el contraste antes de guardar (la base lo vuelve a revisar). */
function Colores() {
  const marca = useMarca();
  const nombre = useNombreSistema();
  const q = useQuery(() => supabase.rpc("marca_sistema"), []);
  const actual = q.data as Partial<Marca> | null;
  const [c, setC] = useState<Record<ClaveColor, string>>({ ...COLORES_PAIH });
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (actual) {
      setC({
        principal: actual.principal ?? COLORES_PAIH.principal,
        acento: actual.acento ?? COLORES_PAIH.acento,
        fondo: actual.fondo ?? COLORES_PAIH.fondo,
      });
    }
  }, [actual]);
  if (q.error) {
    return (
      <Panel titulo="Colores del sistema" color="adm">
        <p className="note">Para cambiar los colores, primero se debe aplicar en la base la actualización 20270318000000_marca_sistema (vea «Actualizaciones de la base» aquí al lado).</p>
      </Panel>
    );
  }
  const validos = CAMPOS.every((f) => HEX.test(c[f.clave]));
  const revision = validos ? revisarColores(c.principal, c.acento, c.fondo) : [];
  const legible = validos && revision.every((r) => r.ok);
  const guardados = {
    principal: actual?.principal ?? COLORES_PAIH.principal,
    acento: actual?.acento ?? COLORES_PAIH.acento,
    fondo: actual?.fondo ?? COLORES_PAIH.fondo,
  };
  const sinCambios = CAMPOS.every((f) => c[f.clave] === guardados[f.clave]);
  const poner = (clave: ClaveColor, valor: string) => {
    setMsg("");
    setC((x) => ({ ...x, [clave]: valor.trim().toLowerCase() }));
  };
  const guardar = async () => {
    setMsg("");
    setError("");
    if (!validos) return setError("Escriba cada color como #RRGGBB, por ejemplo #1b3358.");
    if (!legible) return setError("Con estos colores algunas letras no se leerían bien. Ajuste los que salen en rojo.");
    // Si es igual al color PAIH se guarda vacío: así sigue los colores PAIH por defecto.
    const valor = (k: ClaveColor) => (c[k] === COLORES_PAIH[k] ? null : c[k]);
    const datos = { color_principal: valor("principal"), color_acento: valor("acento"), color_fondo: valor("fondo") };
    const { error } = await supabase.from("configuracion").update({ ...datos, actualizado_en: new Date().toISOString() }).eq("id", 1);
    if (error) return setError(errorText(error));
    aplicarMarca({ ...marca, principal: datos.color_principal, acento: datos.color_acento, fondo: datos.color_fondo });
    setMsg("Guardado. Todos verán los colores nuevos la próxima vez que abran o recarguen el CRM.");
    q.reload();
  };
  const logo = urlLogo(marca.logo);
  return (
    <Panel titulo="Colores del sistema" color="adm">
      <p className="note" style={{ margin: 0 }}>Cómo funcionan los colores<Ayuda id="sistema.colores" /></p>
      <div className="marca-colores">
        {CAMPOS.map((f) => (
          <label key={f.clave}>
            {f.titulo}
            <span className="color">
              <input type="color" value={HEX.test(c[f.clave]) ? c[f.clave] : "#000000"} aria-label={`${f.titulo}: selector`} onChange={(e) => poner(f.clave, e.target.value)} />
              <input value={c[f.clave]} maxLength={7} spellCheck={false} aria-label={`${f.titulo}: código`} onChange={(e) => poner(f.clave, e.target.value)} />
            </span>
            <small>{f.ayuda}</small>
          </label>
        ))}
      </div>
      {validos && (
        <div className="marca-muestra" aria-label="Vista previa" style={{ background: c.fondo }}>
          <div className="barra" style={{ background: c.principal }}>
            {logo && <img src={logo} className="logo-propio" alt="" />}
            {nombre}
          </div>
          <div className="cuerpo">
            <h3 style={{ color: c.principal }}>Así se verán los títulos</h3>
            <span className="boton" style={{ background: c.acento }}>Botón principal</span>
            <small>Y así las notas en gris sobre el fondo.</small>
          </div>
        </div>
      )}
      {validos && (
        <ul className="marca-revision" aria-label="Revisión de legibilidad">
          {revision.map((r) => (
            <li key={r.texto} className={r.ok ? "ok" : "mal"}>
              <b>{r.ok ? "✓" : "✗"} {r.valor.toFixed(1)}:1</b>
              <span>{r.texto} (mínimo {r.minimo}:1)</span>
            </li>
          ))}
        </ul>
      )}
      <p className="note">
        Los colores son del sistema (lo que ve su equipo). Lo que ven los clientes, como propuestas y cotizador, sigue con los colores originales de los tableros. Se
        revisa el contraste para que todo se lea bien; solo el administrador los cambia y el cambio queda en Seguridad › Auditoría.
      </p>
      <ErrorBox error={error} />
      {msg && <div className="okbox">{msg}</div>}
      <div className="actions">
        <button type="button" className="primary" disabled={!legible || sinCambios} onClick={guardar}>Guardar colores</button>
        <button type="button" onClick={() => setC({ ...COLORES_PAIH })}>Volver a los colores originales</button>
      </div>
    </Panel>
  );
}

/** Lee el ancho y alto de la imagen; falla si el navegador no la puede abrir (archivo dañado o que no es imagen). */
function medir(archivo: File): Promise<{ ancho: number; alto: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(archivo);
    const img = new Image();
    img.onload = () => {
      resolve({ ancho: img.naturalWidth, alto: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      reject(new Error("No se pudo abrir la imagen. Revise que sea un PNG, JPG o WEBP válido."));
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });
}

/** Logo de la empresa o entidad: solo el administrador. Se ve en el menú, en el ingreso y en la pestaña del navegador. */
function Logo() {
  const marca = useMarca();
  const { confirmar } = useConfirmar();
  const q = useQuery(() => supabase.rpc("marca_sistema"), []);
  const actual = (q.data as Partial<Marca> | null)?.logo ?? null;
  const [archivo, setArchivo] = useState<File | null>(null);
  const [vista, setVista] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => () => { if (vista) URL.revokeObjectURL(vista); }, [vista]);
  if (q.error) {
    return (
      <Panel titulo="Logo" color="adm">
        <p className="note">Para subir el logo, primero se debe aplicar en la base la actualización 20270318000000_marca_sistema.</p>
      </Panel>
    );
  }
  const elegir = async (f: File | null) => {
    setMsg("");
    setError("");
    setArchivo(null);
    setVista("");
    if (!f) return;
    if (!TIPOS_LOGO[f.type]) return setError("Use una imagen PNG, JPG o WEBP (no SVG ni PDF).");
    if (f.size > MAX_LOGO) return setError(`La imagen pesa ${Math.ceil(f.size / 1024)} KB; el máximo es 512 KB. Redúzcala e intente de nuevo.`);
    try {
      const { ancho, alto } = await medir(f);
      if (ancho < 64 || alto < 32) return setError(`La imagen es muy pequeña (${ancho}×${alto} px). Use una de al menos 64×32 px.`);
      if (ancho > 4000 || alto > 4000) return setError(`La imagen es muy grande (${ancho}×${alto} px). Use una de hasta 4000 px de lado.`);
    } catch (e) {
      return setError((e as Error).message);
    }
    setArchivo(f);
    setVista(URL.createObjectURL(f));
  };
  const cambiar = async (ruta: string | null) => {
    const { error } = await supabase.from("configuracion").update({ logo_ruta: ruta, actualizado_en: new Date().toISOString() }).eq("id", 1);
    if (error) throw new Error(errorText(error));
    if (actual) await borrarLogo(actual);
    aplicarMarca({ ...MARCA_VACIA, ...marca, logo: ruta });
    q.reload();
  };
  const guardar = async () => {
    if (!archivo) return;
    setOcupado(true);
    setError("");
    let ruta = "";
    try {
      ruta = await subirLogo(archivo);
      await cambiar(ruta);
      setArchivo(null);
      setVista("");
      setMsg("Logo guardado. Ya se ve en el menú, en la pantalla de ingreso y en la pestaña del navegador.");
    } catch (e) {
      if (ruta) await borrarLogo(ruta);
      setError((e as Error).message);
    }
    setOcupado(false);
  };
  const quitar = async () => {
    if (!(await confirmar({ titulo: "Quitar logo", mensaje: "¿Quitar el logo? El sistema vuelve a mostrar el logo original.", textoAceptar: "Quitar logo", peligro: true }))) return;
    setOcupado(true);
    setError("");
    try {
      await cambiar(null);
      setMsg("Logo quitado. Se muestra de nuevo el logo original.");
    } catch (e) {
      setError((e as Error).message);
    }
    setOcupado(false);
  };
  const mostrar = vista || urlLogo(actual);
  return (
    <Panel titulo="Logo" color="adm">
      <div className="logo-vista">{mostrar ? <img src={mostrar} alt="Logo" /> : <img src="/icono-paih.webp" alt="Logo original (por defecto)" />}</div>
      <label>
        <span>{actual ? "Cambiar el logo" : "Subir el logo de la empresa o entidad"}<Ayuda id="sistema.logo" /></span>
        <input type="file" accept="image/png,image/jpeg,image/webp" disabled={ocupado} onChange={(e) => elegir(e.target.files?.[0] ?? null)} />
      </label>
      <p className="note">Se ve en el menú, en el ingreso, en el formulario de contacto, en la propuesta en línea y en la propuesta en Word y PDF. PNG, JPG o WEBP, hasta 512 KB. Mejor horizontal y con fondo transparente o blanco. Solo el administrador lo cambia y el cambio queda en Seguridad › Auditoría.</p>
      <ErrorBox error={error} />
      {msg && <div className="okbox">{msg}</div>}
      <div className="actions">
        <button type="button" className="primary" disabled={!archivo || ocupado} onClick={guardar}>{ocupado ? "Guardando…" : "Guardar logo"}</button>
        {actual && <button type="button" className="danger" disabled={ocupado} onClick={quitar}>Quitar logo</button>}
      </div>
    </Panel>
  );
}

interface Estado {
  registro: boolean;
  versiones: string[];
}

/** Qué actualizaciones de la base trae esta versión del CRM y cuáles ya están aplicadas. Solo lectura. */
function Actualizaciones() {
  const q = useQuery(() => supabase.rpc("estado_migraciones"), []);
  const estado = q.data as Estado | null;
  const version = (f: string) => f.slice(0, 14);
  const ultima = migraciones[migraciones.length - 1] ?? "";
  let cuerpo;
  if (q.loading && !estado) cuerpo = <p className="note">Revisando…</p>;
  else if (!estado) {
    cuerpo = (
      <div className="warnbox">
        Su base aún no tiene la actualización <b>{ultima.replace(/\.sql$/, "")}</b> (o una anterior). Ejecútela según el README, sección
        «Actualizaciones automáticas de la base», y vuelva a abrir esta pestaña.
      </div>
    );
  } else if (!estado.registro) {
    cuerpo = (
      <div className="warnbox">
        Las actualizaciones automáticas aún no están activadas: hoy se ejecutan a mano en Supabase. Para activarlas siga el README, sección
        «Actualizaciones automáticas de la base» (una sola vez, unos 10 minutos).
      </div>
    );
  } else {
    const hechas = new Set(estado.versiones);
    const faltan = migraciones.filter((f) => !hechas.has(version(f)));
    cuerpo = faltan.length ? (
      <>
        <div className="warnbox">
          {faltan.length === 1 ? "Falta 1 actualización" : `Faltan ${faltan.length} actualizaciones`} en la base. Se aplican solas unos minutos
          después de unir el cambio en GitHub; si no, revise en GitHub la pestaña Actions › «Base de datos».
        </div>
        <ul className="note">{faltan.map((f) => <li key={f}>{f.replace(/\.sql$/, "")}</li>)}</ul>
      </>
    ) : (
      <div className="okbox">Al día: la base tiene las {migraciones.length} actualizaciones de esta versión del CRM.</div>
    );
  }
  return (
    <Panel titulo="Actualizaciones de la base" color="adm" accion={<button type="button" onClick={q.reload}>Revisar de nuevo</button>}>
      {cuerpo}
      <p className="note">
        Cada mejora del CRM que cambia la base trae un archivo SQL. Con las actualizaciones automáticas, GitHub los aplica en orden al unir el
        cambio y deja el registro aquí. Esta pantalla solo consulta: el CRM no ejecuta SQL escrito a mano, para que nadie pueda dañar o
        extraer datos desde la aplicación.
      </p>
    </Panel>
  );
}

export function SistemaConfig() {
  return (
    <div className="grid2">
      <div className="stack">
        <NombreSistema />
        <Colores />
      </div>
      <div className="stack">
        <Logo />
        <Actualizaciones />
      </div>
    </div>
  );
}
