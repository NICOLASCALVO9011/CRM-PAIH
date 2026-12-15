import { useEffect, useState, type ReactElement } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { configured, supabase } from "./lib/supabase";
import { useSession } from "./lib/session";
import { ROLES, type Permiso } from "./lib/permisos";
import { useNombreSistema } from "./lib/nombreSistema";
import { urlLogo, useMarca } from "./lib/marca";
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
import WhatsApp from "./pages/WhatsApp";
import Cotizar from "./pages/Cotizar";
import Configuracion from "./pages/Configuracion";
import Erp from "./pages/Erp";
import Contacto from "./pages/Contacto";
import PropuestaCliente from "./pages/PropuestaCliente";
import { Cargando } from "./components/ui";
import { CompletarPerfil, perfilIncompleto } from "./components/CompletarPerfil";
import { CambiarClave } from "./components/CambiarClave";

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
      <header className="brand">
        <div className="inner">
          <NavLink to="/" className="logo">
            {logo ? <img src={logo} className="logo-propio" alt="" /> : <img src="/icono-paih.webp" width={34} height={38} alt="" style={{ borderRadius: 6 }} />}
            <span>
              <b>{nombreSistema}</b>
              <small>Oportunidades y propuestas</small>
            </span>
          </NavLink>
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
      <nav className="tabs" aria-label="Secciones">
        <div className="inner">
          <NavLink to="/" end>Inicio</NavLink>
          {puede("embudo") && <NavLink to="/embudo">Embudo</NavLink>}
          {puede("entidades") && <NavLink to="/entidades">Entidades</NavLink>}
          {puede("visitas") && <NavLink to="/visitas">Visitas</NavLink>}
          {puede("propuestas") && (
            <NavLink to="/propuestas">
              Propuestas {puedeAprobar && pendientes > 0 && <span className="count" aria-label={`${pendientes} por aprobar`}>{pendientes}</span>}
            </NavLink>
          )}
          {puede("tareas") && <NavLink to="/tareas">Tareas</NavLink>}
          {puede("pronostico") && <NavLink to="/pronostico">Pronóstico</NavLink>}
          {puede("informes") && <NavLink to="/informes">Informes</NavLink>}
          {puede("gerencia") && <NavLink to="/calificacion">Calificación</NavLink>}
          {puede("whatsapp") && (
            <NavLink to="/whatsapp">
              WhatsApp {sinLeer > 0 && <span className="count" aria-label={`${sinLeer} sin leer`}>{sinLeer}</span>}
            </NavLink>
          )}
          {puede("comisiones") && <NavLink to="/comisiones">Comisiones</NavLink>}
          {(puede("terceros") || puede("facturacion") || puede("contabilidad")) && <NavLink to="/erp">ERP</NavLink>}
          <NavLink to="/configuracion">Configuración</NavLink>
          {esAdmin && <NavLink to="/seguridad">Seguridad</NavLink>}
        </div>
      </nav>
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
          <Route path="/comisiones" element={<Con permiso="comisiones"><Comisiones /></Con>} />
          <Route path="/whatsapp" element={<Con permiso="whatsapp"><WhatsApp /></Con>} />
          <Route path="/erp" element={<Con permiso={puede("contabilidad") ? "contabilidad" : puede("facturacion") ? "facturacion" : "terceros"}><Erp /></Con>} />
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
  const { session, perfil, cargando, salir } = useSession();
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
