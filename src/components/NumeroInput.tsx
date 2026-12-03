import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";

/**
 * Campo numérico con formato colombiano mientras se escribe:
 *  - pesos: «$ 4.000.000» (enteros, separador de miles con punto)
 *  - entero: «1.200»
 *  - porcentaje: «12,5 %» (admite decimales con coma)
 * El valor que entrega onChange es un número (o null si el campo queda vacío).
 */
export type TipoNumero = "pesos" | "entero" | "porcentaje";

const miles = (digitos: string) => digitos.replace(/\B(?=(\d{3})+(?!\d))/g, ".");

export function formatear(n: number | null | undefined, tipo: TipoNumero): string {
  if (n === null || n === undefined || !isFinite(n)) return "";
  if (tipo === "porcentaje") {
    const [ent, dec] = String(Math.round(n * 100) / 100).split(".");
    return miles(ent) + (dec ? "," + dec : "");
  }
  return miles(String(Math.round(n)));
}

/** Texto escrito → texto con formato y su número. */
function limpiar(texto: string, tipo: TipoNumero): { texto: string; valor: number | null } {
  if (tipo === "porcentaje") {
    const [ent, ...resto] = texto.replace(/[^\d,]/g, "").split(",");
    const dec = resto.join("").slice(0, 2);
    const entero = ent.replace(/^0+(?=\d)/, "");
    const tieneComa = texto.includes(",");
    if (!entero && !tieneComa) return { texto: "", valor: null };
    const t = miles(entero || "0") + (tieneComa ? "," + dec : "");
    return { texto: t, valor: Number(`${entero || "0"}.${dec || "0"}`) };
  }
  const d = texto.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  if (!d) return { texto: "", valor: null };
  return { texto: miles(d), valor: Number(d) };
}

/** Posición del cursor tras reformatear: después del mismo número de dígitos que antes. */
function posicionTras(texto: string, digitosAntes: number) {
  if (digitosAntes <= 0) return 0;
  let n = 0;
  for (let i = 0; i < texto.length; i++) {
    if (/[\d,]/.test(texto[i])) n++;
    if (n === digitosAntes) return i + 1;
  }
  return texto.length;
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: number | null | undefined;
  onChange: (valor: number | null) => void;
  tipo: TipoNumero;
  max?: number;
};

export function NumeroInput({ value, onChange, tipo, max, className, ...resto }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const [texto, setTexto] = useState(() => formatear(value, tipo));
  const cursor = useRef<number | null>(null);

  // Si el valor cambia desde fuera (por ejemplo la probabilidad al cambiar de etapa), se muestra.
  useLayoutEffect(() => {
    const actual = limpiar(texto, tipo).valor;
    if ((value ?? null) !== actual) setTexto(formatear(value, tipo));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, tipo]);

  useLayoutEffect(() => {
    if (cursor.current !== null && ref.current && document.activeElement === ref.current) {
      ref.current.setSelectionRange(cursor.current, cursor.current);
      cursor.current = null;
    }
  });

  return (
    <span className={"num " + tipo + (className ? " " + className : "")}>
      <input
        {...resto}
        ref={ref}
        type="text"
        inputMode={tipo === "porcentaje" ? "decimal" : "numeric"}
        autoComplete="off"
        value={texto}
        onChange={(e) => {
          const el = e.target;
          const antes = el.value.slice(0, el.selectionStart ?? el.value.length).replace(/[^\d,]/g, "").length;
          let { texto: t, valor } = limpiar(el.value, tipo);
          if (valor !== null && max !== undefined && valor > max) {
            valor = max;
            t = formatear(max, tipo);
          }
          cursor.current = posicionTras(t, antes);
          setTexto(t);
          onChange(valor);
        }}
        onBlur={(e) => {
          setTexto(formatear(limpiar(texto, tipo).valor, tipo));
          resto.onBlur?.(e);
        }}
      />
    </span>
  );
}
