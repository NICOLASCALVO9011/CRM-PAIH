import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { Perfil } from "./types";
import { PERMISOS_POR_DEFECTO, type Permiso } from "./permisos";
import { quePedir, type Pedir } from "./codigo";

interface Ctx {
  session: Session | null;
  perfil: Perfil | null;
  perfiles: Perfil[];
  cargando: boolean;
  puedeAprobar: boolean;
  esAdmin: boolean;
  /** ¿El rol del usuario tiene este permiso? (Seguridad › Roles y permisos) */
  puede: (permiso: Permiso) => boolean;
  recargarPermisos: () => Promise<void>;
  nombre: (id: string | null | undefined) => string;
  recargarPerfiles: () => Promise<void>;
  /** Entró con un enlace para crear una contraseña nueva. */
  recuperando: boolean;
  terminarRecuperacion: () => void;
  salir: () => Promise<void>;
  /** Antes de entrar hay que verificar o activar el código del celular (Seguridad › Acceso). */
  pedirCodigo: Pedir;
  /** Llamar cuando la persona verificó o activó su código: carga su perfil y la deja entrar. */
  codigoListo: () => Promise<void>;
}

const SessionCtx = createContext<Ctx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [perfiles, setPerfiles] = useState<Perfil[]>([]);
  const [cargando, setCargando] = useState(true);
  const [permisos, setPermisos] = useState<Permiso[] | null>(null);
  const [recuperando, setRecuperando] = useState(false);
  const [pedirCodigo, setPedirCodigo] = useState<Pedir>(null);

  const recargarPermisos = useCallback(async () => {
    const { data, error } = await supabase.rpc("mis_permisos");
    // Si la migración de permisos aún no se ha ejecutado, se usan los permisos por defecto del rol.
    setPermisos(error ? null : ((data as Permiso[]) ?? []));
  }, []);

  const recargarPerfiles = useCallback(async () => {
    const { data } = await supabase.from("perfiles").select("*").order("nombre");
    setPerfiles((data as Perfil[]) ?? []);
  }, []);

  useEffect(() => {
    let vivo = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!vivo) return;
      setSession(data.session);
      if (!data.session) setCargando(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((e, s) => {
      if (e === "PASSWORD_RECOVERY") setRecuperando(true);
      setSession(s);
    });
    return () => {
      vivo = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!session) {
      setPerfiles([]);
      setPermisos(null);
      setPedirCodigo(null);
      return;
    }
    let vivo = true;
    setCargando(true);
    // Primero el código del celular: sin él, la base no deja ver nada a los roles que lo exigen.
    quePedir()
      .catch(() => null)
      .then(async (p) => {
        if (!vivo) return;
        setPedirCodigo(p);
        if (!p) await Promise.all([recargarPerfiles(), recargarPermisos()]);
      })
      .finally(() => vivo && setCargando(false));
    return () => {
      vivo = false;
    };
  }, [session?.user.id, recargarPerfiles, recargarPermisos]); // eslint-disable-line react-hooks/exhaustive-deps

  const codigoListo = useCallback(async () => {
    setCargando(true);
    setPedirCodigo(null);
    await Promise.all([recargarPerfiles(), recargarPermisos()]);
    setCargando(false);
  }, [recargarPerfiles, recargarPermisos]);

  const value = useMemo<Ctx>(() => {
    const perfil = perfiles.find((p) => p.id === session?.user.id) ?? null;
    const activo = !!perfil && perfil.activo;
    const lista = permisos ?? (perfil ? PERMISOS_POR_DEFECTO[perfil.rol] : []);
    const puede = (x: Permiso) => activo && (perfil!.rol === "admin" || lista.includes(x));
    return {
      session,
      perfil,
      perfiles,
      cargando,
      puedeAprobar: puede("gerencia"),
      esAdmin: activo && perfil!.rol === "admin",
      puede,
      recargarPermisos,
      nombre: (id) => {
        const p = id ? perfiles.find((x) => x.id === id) : undefined;
        return p ? p.nombre.trim() || p.correo : "—";
      },
      recargarPerfiles,
      recuperando,
      terminarRecuperacion: () => setRecuperando(false),
      salir: async () => {
        await supabase.auth.signOut();
      },
      pedirCodigo,
      codigoListo,
    };
  }, [session, perfiles, cargando, permisos, recuperando, recargarPerfiles, recargarPermisos, pedirCodigo, codigoListo]);

  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export function useSession() {
  const c = useContext(SessionCtx);
  if (!c) throw new Error("useSession fuera de SessionProvider");
  return c;
}
