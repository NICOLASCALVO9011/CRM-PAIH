import { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { configured, supabase } from "./lib/supabase";
import { useSession } from "./lib/session";
import Login from "./pages/Login";
import Inicio from "./pages/Inicio";
import Embudo from "./pages/Embudo";
import OportunidadPage from "./pages/Oportunidad";
import Entidades from "./pages/Entidades";
import EntidadPage from "./pages/Entidad";
import Importar from "./pages/Importar";
import Propuestas from "./pages/Propuestas";
import Tareas from "./pages/Tareas";
import Visitas from "./pages/Visitas";
import Pronostico from "./pages/Pronostico";
import Informes from "./pages/Informes";
import Comisiones from "./pages/Comisiones";
import { usePuedeVerComisiones } from "./lib/comisiones";
import Cotizar from "./pages/Cotizar";
import Configuracion from "./pages/Configuracion";
import Contacto from "./pages/Contacto";
import { Cargando } from "./components/ui";
import { CompletarPerfil, perfilIncompleto } from "./components/CompletarPerfil";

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

function Layout() {
  const { perfil, puedeAprobar, salir } = useSession();
  const verComisiones = usePuedeVerComisiones();
  const [pendientes, setPendientes] = useState(0);
  const loc = useLocation();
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
            <img src="/icono-paih.webp" width={34} height={38} alt="" style={{ borderRadius: 6 }} />
            <span>
              <b>PAIH · CRM</b>
              <small>Oportunidades y propuestas</small>
            </span>
          </NavLink>
          <div className="user">
            <span>
              {perfil?.nombre || perfil?.correo} · {perfil ? { comercial: "Comercial", director: "Director comercial", admin: "Administrador" }[perfil.rol] : ""}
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
          <NavLink to="/embudo">Embudo</NavLink>
          <NavLink to="/entidades">Entidades</NavLink>
          <NavLink to="/visitas">Visitas</NavLink>
          <NavLink to="/propuestas">
            Propuestas {puedeAprobar && pendientes > 0 && <span className="count" aria-label={`${pendientes} por aprobar`}>{pendientes}</span>}
          </NavLink>
          <NavLink to="/tareas">Tareas</NavLink>
          <NavLink to="/pronostico">Pronóstico</NavLink>
          <NavLink to="/informes">Informes</NavLink>
          {verComisiones && <NavLink to="/comisiones">Comisiones</NavLink>}
          <NavLink to="/configuracion">Configuración</NavLink>
        </div>
      </nav>
      <main className="inner">
        {perfilIncompleto(perfil) ? <CompletarPerfil /> : (
        <Routes>
          <Route path="/" element={<Inicio />} />
          <Route path="/embudo" element={<Embudo />} />
          <Route path="/oportunidades/:id" element={<OportunidadPage />} />
          <Route path="/oportunidades/:id/cotizar" element={<Cotizar />} />
          <Route path="/entidades" element={<Entidades />} />
          <Route path="/entidades/importar" element={<Importar />} />
          <Route path="/entidades/:id" element={<EntidadPage />} />
          <Route path="/propuestas" element={<Propuestas />} />
          <Route path="/tareas" element={<Tareas />} />
          <Route path="/visitas" element={<Visitas />} />
          <Route path="/pronostico" element={<Pronostico />} />
          <Route path="/informes" element={<Informes />} />
          <Route path="/comisiones" element={verComisiones ? <Comisiones /> : <Navigate to="/" replace />} />
          <Route path="/configuracion" element={<Configuracion />} />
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
  if (!configured) return <SinConfigurar />;
  if (!session) return <Login />;
  if (cargando && !perfil) return <Cargando texto="Cargando su perfil…" />;
  if (!perfil || !perfil.activo)
    return (
      <div className="login">
        <section className="panel">
          <div className="head">Cuenta sin acceso</div>
          <div className="body">
            <p>Su usuario existe pero no está activo en el CRM. Pida a un administrador que lo active en Configuración.</p>
            <button type="button" onClick={salir}>Salir</button>
          </div>
        </section>
      </div>
    );
  return <Layout />;
}
