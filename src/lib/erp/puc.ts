/**
 * Plan de cuentas con la estructura del PUC. Misma lógica que las funciones SQL nivel_cuenta(),
 * padre_cuenta() y naturaleza_clase() de 20270325000000_erp_bases.sql, para poder llevarla a otro motor.
 */
export type Naturaleza = "debito" | "credito";
export type NivelCuenta = "clase" | "grupo" | "cuenta" | "subcuenta" | "auxiliar";

export interface Cuenta {
  codigo: string;
  nombre: string;
  naturaleza: Naturaleza;
  exige_tercero: boolean;
  activa: boolean;
  descripcion: string;
  padre: string | null;
  nivel: NivelCuenta;
  recibe_movimientos: boolean;
}

export const NIVELES: Record<NivelCuenta, string> = {
  clase: "Clase",
  grupo: "Grupo",
  cuenta: "Cuenta",
  subcuenta: "Subcuenta",
  auxiliar: "Auxiliar",
};

export const NATURALEZAS: Record<Naturaleza, string> = { debito: "Débito", credito: "Crédito" };

/** Nivel según los dígitos: 1 clase, 2 grupo, 4 cuenta, 6 subcuenta, 8 a 12 (pares) auxiliar. */
export function nivelCuenta(codigo: string): NivelCuenta | null {
  if (!/^[1-9][0-9]*$/.test(codigo)) return null;
  const n = codigo.length;
  if (n === 1) return "clase";
  if (n === 2) return "grupo";
  if (n === 4) return "cuenta";
  if (n === 6) return "subcuenta";
  if (n >= 8 && n <= 12 && n % 2 === 0) return "auxiliar";
  return null;
}

/** Código de la cuenta de la que depende (null para una clase). */
export function padreCuenta(codigo: string): string | null {
  if (codigo.length <= 1) return null;
  if (codigo.length === 2) return codigo.slice(0, 1);
  return codigo.slice(0, -2);
}

/** Activos, gastos y costos son débito; pasivo, patrimonio, ingresos y orden acreedoras son crédito. */
export function naturalezaClase(codigo: string): Naturaleza {
  return ["2", "3", "4", "9"].includes(codigo.charAt(0)) ? "credito" : "debito";
}

/** Qué le falta a un código nuevo para poder crearse, o "" si está bien. */
export function errorCodigo(codigo: string, existentes: Set<string>): string {
  if (!codigo) return "Escriba el código.";
  if (!nivelCuenta(codigo)) return "El código debe tener 1, 2, 4, 6 u 8 a 12 dígitos (en pares) y no empezar en 0.";
  if (existentes.has(codigo)) return "Ese código ya existe.";
  const p = padreCuenta(codigo);
  if (p && !existentes.has(p)) return `Primero debe existir la cuenta ${p}.`;
  return "";
}
