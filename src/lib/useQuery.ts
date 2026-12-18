import { useCallback, useEffect, useRef, useState } from "react";
import { errorText } from "./supabase";

/**
 * Carga datos con una función async y permite recargarlos.
 * Si la consulta pide el total ({ count: "exact" }), queda en `count` (sirve para paginar en la base).
 */
export function useQuery<T>(fn: () => PromiseLike<{ data: T | null; error: unknown; count?: number | null }>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const r = await fnRef.current();
      if (n !== seq.current) return;
      if (r.error) setError(errorText(r.error));
      else {
        setError("");
        setData(r.data);
        setCount(typeof r.count === "number" ? r.count : null);
      }
    } catch (e) {
      if (n === seq.current) setError(errorText(e));
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps

  return { data, count, error, loading, reload, setData };
}
