import { useEffect, useState, type ReactElement } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { configured, supabase } from "./lib/supabase";
import { useSession } from "./lib/session";
import { ROLES, type Permiso } from "./lib/permisos";
import { useNombreSistema } from "./lib/nombreSistema";
import { urlLogo, useMarca } from "./lib/marca";
import { entradaModulo, moduloDeRuta, modulosVisibles, opcionActiva, opcionesVisibles } from "./lib/modulos";
import Login from "./pages/Login";
import Inicio from "./pages/Inicio";
import Embudo from "./pages/Embudo";
import OportunidadPage from "./pages/Oportunidad";
import Entidades from "./pages/Entidades";
import EntidadPage from "./pages/Entidad";
import Importar from "./pages/Importar";
import Reps from "./pages/Reps";
import Seguridad from "./pages/Seguridad";
import Propuestas from "./pages/Propuestas";
import Tareas from "./pages/Tareas";
import Visitas from "./pages/Visitas";
import Pronostico from "./pages/Pronostico";
import Informes from "./pages/Informes";
import Comisiones from "./pages/Comisiones";
import Calificacion from "./pages/Calificacion";
import PlanVentas from "./pages/PlanVentas";
import WhatsApp from "./pages/WhatsApp";
import Cotizar from "./pages/Cotizar";
import Configuracion from "./pages/Configuracion";
import Erp from "./pages/Erp";
import Agente from "./pages/Agente";
import Contacto from "./pages/Contacto";
import PropuestaCliente from "./pages/PropuestaCliente";
import { Cargando } from "./components/ui";
import { CompletarPerfil, perfilIncompleto } from "./components/CompletarPerfil";
import { CambiarClave } from "./components/CambiarClave";
import { CierreInactividad } from "./components/CierreInactividad";
import { CodigoCelular } from "./components/CodigoCelular";
import { VigilanteSesion } from "./components/VigilanteSesion";

function SinConfigurar() {
  return (
    <div className="login">
      <section className="panel">
        <div className="head">Falta conectar la base de datos</div>
        <div className="body">
          <p>
            Cree el archivo <code>.env.local</code> a partir de <code>.env.example</code> con la URL y la clave pública de su proyecto
            Supabase, y vuelva a iniciar con <code>npm run dev</code>. Los pasos completos están en el README.
          </p>
        </div>
      </section>
    </div>
  );
}

/** Muestra la pantalla solo si el rol tiene el permiso; si no, un aviso. */
function Con({ permiso, children }: { permiso: Permiso; children: ReactElement }) {
  const { puede } = useSession();
  if (puede(permiso)) return children;
  return (
    <section className="panel" style={{ marginTop: 24 }}>
      <div className="head">Sin acceso</div>
      <div className="body">
        <p>Su rol no tiene acceso a esta opción. Si la necesita, pídale al administrador que la active en Seguridad › Roles y permisos.</p>
      </div>
    </section>
  );
}

function Layout() {
  const { perfil, puedeAprobar, puede, esAdmin, salir, recuperando } = useSession();
  const nombreSistema = useNombreSistema(true);
  const logo = urlLogo(useMarca(true).logo);
  const [pendientes, setPendientes] = useState(0);
  const [sinLeer, setSinLeer] = useState(0);
  const loc = useLocation();
  const acceso = { puede, esAdmin };
  const modulos = modulosVisibles(acceso);
  const modulo = moduloDeRuta(loc.pathname);
  const opciones = opcionesVisibles(modulo, acceso);
  // Mensajes de WhatsApp sin leer (se revisa al cambiar de página y cada minuto).
  useEffect(() => {
    if (!puede("whatsapp")) return;
    const contar = () =>
      supabase
        .from("whatsapp_mensajes")
        .select("id", { count: "exact", head: true })
        .eq("direccion", "entrante")
        .is("leido_en", null)
        .then(({ count, error }) => setSinLeer(error ? 0 : count ?? 0));
    contar();
    const t = setInterval(contar, 60000);
    return () => clearInterval(t);
  }, [puede, loc.pathname]);
  useEffect(() => {
    if (!puedeAprobar) return;
    supabase
      .from("propuestas")
      .select("id", { count: "exact", head: true })
      .eq("estado", "pendiente")
      .then(({ count }) => setPendientes(count ?? 0));
  }, [puedeAprobar, loc.pathname]);

  return (
    <>
      <CierreInactividad />
      <VigilanteSesion />
      <header className="brand">
        <div className="inner">
          <NavLink to="/" className="logo">
            {logo ? <img src={logo} className="logo-propio" alt="" /> : <img src="/icono-paih.webp" width={34} height={38} alt="" style={{ borderRadius: 6 }} />}
            <span>
              <b>{nombreSistema}</b>
              <small>{modulo.descripcion}</small>
            </span>
          </NavLink>
          <nav className="modulos" aria-label="Módulos">
            {modulos.map((m) => (
              <Link key={m.id} to={entradaModulo(m, acceso)} className={m.id === modulo.id ? "activo" : ""} aria-current={m.id === modulo.id ? "true" : undefined}>
                {m.titulo}
              </Link>
            ))}
          </nav>
          <div className="user">
            <span>
              {perfil?.nombre || perfil?.correo} · {perfil ? ROLES[perfil.rol] : ""}
            </span>
            <button type="button" onClick={salir}>
              Salir
            </button>
          </div>
        </div>
        <div className="stripe" />
      </header>
      {opciones.length > 0 && (
      <nav className="tabs" aria-label={`Menú de ${modulo.titulo}`}>
        <div className="inner">
          <span className="modulo-actual" aria-hidden="true">{modulo.titulo}</span>
          {opciones.map((o) => {
            const n = o.aviso === "propuestas" ? (puedeAprobar ? pendientes : 0) : o.aviso === "whatsapp" ? sinLeer : 0;
            const etiqueta = o.aviso === "propuestas" ? `${n} por aprobar` : `${n} sin leer`;
            return (
              <Link key={o.ruta} to={o.ruta} className={opcionActiva(o, loc.pathname) ? "active" : ""} aria-current={opcionActiva(o, loc.pathname) ? "page" : undefined}>
                {o.titulo} {n > 0 && <span className="count" aria-label={etiqueta}>{n}</span>}
              </Link>
            );
          })}
        </div>
      </nav>
      )}
      <main className="inner">
        {perfil?.debe_cambiar_clave || recuperando ? <CambiarClave /> : perfilIncompleto(perfil) ? <CompletarPerfil /> : (
        <Routes>
          <Route path="/" element={<Inicio />} />
          <Route path="/embudo" element={<Con permiso="embudo"><Embudo /></Con>} />
          <Route path="/oportunidades/:id" element={<OportunidadPage />} />
          <Route path="/oportunidades/:id/cotizar" element={<Cotizar />} />
          <Route path="/entidades" element={<Con permiso="entidades"><Entidades /></Con>} />
          <Route path="/entidades/importar" element={<Con permiso="importar"><Importar /></Con>} />
          <Route path="/entidades/reps" element={<Con permiso="entidades"><Reps /></Con>} />
          <Route path="/entidades/:id" element={<EntidadPage />} />
          <Route path="/propuestas" element={<Con permiso="propuestas"><Propuestas /></Con>} />
          <Route path="/tareas" element={<Con permiso="tareas"><Tareas /></Con>} />
          <Route path="/visitas" element={<Con permiso="visitas"><Visitas /></Con>} />
          <Route path="/pronostico" element={<Con permiso="pronostico"><Pronostico /></Con>} />
          <Route path="/informes" element={<Con permiso="informes"><Informes /></Con>} />
          <Route path="/calificacion" element={<Con permiso="gerencia"><Calificacion /></Con>} />
          <Route path="/plan" element={<Con permiso="gerencia"><PlanVentas /></Con>} />
          <Route path="/comisiones" element={<Con permiso="comisiones"><Comisiones /></Con>} />
          <Route path="/whatsapp" element={<Con permiso="whatsapp"><WhatsApp /></Con>} />
          <Route path="/erp" element={<Erp />} />
          <Route path="/erp/:seccion" element={<Erp />} />
          <Route path="/agente" element={<Agente />} />
          <Route path="/agente/:seccion" element={<Agente />} />
          <Route path="/configuracion" element={<Configuracion />} />
          <Route path="/seguridad" element={esAdmin ? <Seguridad /> : <Navigate to="/" replace />} />
          <Route path="/tarifas" element={<Cotizar modo="tarifas" />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        )}
      </main>
    </>
  );
}

export default function App() {
  const { session, perfil, cargando, salir, pedirCodigo } = useSession();
  const { pathname } = useLocation();
  // Formulario público para clientes: no pide inicio de sesión.
  if (pathname === "/contacto") return <Contacto />;
  // Propuesta para el cliente, con su enlace privado: tampoco pide inicio de sesión.
  if (pathname.startsWith("/propuesta/"))
    return (
      <Routes>
        <Route path="/propuesta/:token" element={<PropuestaCliente />} />
      </Routes>
    );
  if (!configured) return <SinConfigurar />;
  if (!session) return <Login />;
  if (pedirCodigo) return <CodigoCelular />;
  if (cargando && !perfil) return <Cargando texto="Cargando su perfil…" />;
  if (!perfil || !perfil.activo)
    return (
      <div className="login">
        <section className="panel">
          <div className="head">Cuenta sin acceso</div>
          <div className="body">
            <p>Su usuario existe pero no está activo en el CRM. Pida a un administrador que lo active en Seguridad › Usuarios.</p>
            <button type="button" onClick={salir}>Salir</button>
          </div>
        </section>
      </div>
    );
  return <Layout />;
}
