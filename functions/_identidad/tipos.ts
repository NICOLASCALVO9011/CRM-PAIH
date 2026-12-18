// Capa de identidad del CRM: lo que el CRM necesita del servicio que guarda las cuentas (correo y contraseña).
//
// Hoy ese servicio es Supabase Auth (ver ./supabase.ts). Para cambiarlo por otro (Azure AD B2C / Entra ID,
// Auth0, Keycloak, un servidor propio…) se escribe otro archivo que cumpla estas dos interfaces y se cambia
// una línea en functions/api/usuarios.ts. Las reglas (quién puede, bitácora) no cambian: viven en la base.
// Más detalle en docs/identidad.md.

/** Error con un mensaje que se puede mostrar al administrador tal cual. */
export class ErrorIdentidad extends Error {
  constructor(public status: number, mensaje: string) {
    super(mensaje);
  }
}

/** Administración de cuentas. Lo usa solo el servidor, con una clave que nunca llega a la página. */
export interface ProveedorIdentidad {
  /** Envía una invitación por correo; la persona crea su contraseña al abrirla. Devuelve el id de la cuenta. */
  invitar(correo: string, nombre: string, volverA: string): Promise<string>;
  /** Crea la cuenta con una contraseña inicial (ya confirmada) y la marca como creada desde el CRM. */
  crearConClave(correo: string, clave: string, nombre: string): Promise<string>;
  cambiarCorreo(id: string, correo: string): Promise<void>;
  cambiarClave(id: string, clave: string): Promise<void>;
  /** Envía a la persona un enlace para crear una contraseña nueva. */
  enviarEnlaceClave(correo: string, volverA: string): Promise<void>;
  /** Bloquea o desbloquea el inicio de sesión (además de la regla «activo» de la base). */
  bloquear(id: string, bloqueado: boolean): Promise<void>;
  eliminar(id: string): Promise<void>;
  /** Quita los códigos del celular (segundo paso) de la cuenta; al ingresar se le pedirá activar uno nuevo si su rol lo exige. */
  quitarCodigos(id: string): Promise<number>;
}

/** Acceso a la base del CRM con la sesión de quien hace la solicitud (sus reglas de acceso aplican). */
export interface BaseCRM {
  /** Llama una función de la base (p. ej. autorizar_gestion_usuario) y devuelve su resultado. */
  rpc<T>(funcion: string, args: Record<string, unknown>, token: string): Promise<T>;
  /** Cambia nombre, cargo, rol o acceso de un perfil. Falla si las reglas de la base no lo permiten. */
  actualizarPerfil(id: string, datos: Record<string, unknown>, token: string): Promise<void>;
}
