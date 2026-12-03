import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { Perfil } from "./types";

interface Ctx {
  session: Session | null;
  perfil: Perfil | null;
  perfiles: Perfil[];
  cargando: boolean;
  puedeAprobar: boolean;
  esAdmin: boolean;
  nombre: (id: string | null | undefined) => string;
  recargarPerfiles: () => Promise<void>;
  salir: () => Promise<void>;
}

const SessionCtx = createContext<Ctx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [perfiles, setPerfiles] = useState<Perfil[]>([]);
  const [cargando, setCargando] = useState(true);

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
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => {
      vivo = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!session) {
      setPerfiles([]);
      return;
    }
    setCargando(true);
    recargarPerfiles().finally(() => setCargando(false));
  }, [session?.user.id, recargarPerfiles]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo<Ctx>(() => {
    const perfil = perfiles.find((p) => p.id === session?.user.id) ?? null;
    return {
      session,
      perfil,
      perfiles,
      cargando,
      puedeAprobar: !!perfil && perfil.activo && (perfil.rol === "director" || perfil.rol === "admin"),
      esAdmin: !!perfil && perfil.activo && perfil.rol === "admin",
      nombre: (id) => {
        const p = id ? perfiles.find((x) => x.id === id) : undefined;
        return p ? p.nombre.trim() || p.correo : "—";
      },
      recargarPerfiles,
      salir: async () => {
        await supabase.auth.signOut();
      },
    };
  }, [session, perfiles, cargando, recargarPerfiles]);

  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export function useSession() {
  const c = useContext(SessionCtx);
  if (!c) throw new Error("useSession fuera de SessionProvider");
  return c;
}
