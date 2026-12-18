import type { Rol } from "./types";

export type Permiso =
  | "embudo" | "entidades" | "visitas" | "propuestas" | "tareas" | "pronostico" | "informes" | "comisiones" | "configuracion"
  | "ver_todo" | "ver_entidades" | "gerencia" | "reasignar" | "eliminar" | "importar" | "exportar" | "asistente"
  | "whatsapp" | "terceros" | "contabilidad" | "facturacion" | "tesoreria" | "agente";

/** Descripción corta de cada rol. */
export const ROLES_AYUDA: Record<Rol, string> = {
  comercial: "Trabaja sus oportunidades, visitas y propuestas.",
  director: "Dirige al equipo: aprueba propuestas, metas y comisiones.",
  admin: "Administra el software: usuarios, roles y seguridad. Siempre tiene todo.",
};

/** Nombre visible de cada rol. */
export const ROLES: Record<Rol, string> = { comercial: "Vendedor", director: "Gerente comercial", admin: "Administrador" };

/** Catálogo que se muestra en Seguridad › Roles y permisos, en este orden. */
export const CATALOGO: { grupo: string; items: { id: Permiso; titulo: string; ayuda: string }[] }[] = [
  {
    grupo: "Pantallas",
    items: [
      { id: "embudo", titulo: "Embudo", ayuda: "Tablero y lista de oportunidades." },
      { id: "entidades", titulo: "Entidades", ayuda: "Clínicas y hospitales, con sus contactos." },
      { id: "visitas", titulo: "Visitas", ayuda: "Plan de visitas por ciudad." },
      { id: "propuestas", titulo: "Propuestas", ayuda: "Crear, cotizar y enviar propuestas." },
      { id: "tareas", titulo: "Tareas", ayuda: "Pendientes y seguimientos." },
      { id: "pronostico", titulo: "Pronóstico", ayuda: "Pronóstico del mes y metas." },
      { id: "informes", titulo: "Informes", ayuda: "Informes de ventas del periodo." },
      { id: "whatsapp", titulo: "WhatsApp", ayuda: "Conversar con los clientes y enviarles plantillas aprobadas. Sin «Ver todo el equipo», solo sus conversaciones." },
      { id: "comisiones", titulo: "Comisiones", ayuda: "Ver la liquidación de todo el equipo, marcar el pago del cliente y cerrar liquidaciones." },
      { id: "configuracion", titulo: "Configuración del negocio", ayuda: "Reglas, guía por etapa, plantillas, avisos y comisiones. «Mi perfil» siempre se ve." },
    ],
  },
  {
    grupo: "ERP",
    items: [
      { id: "terceros", titulo: "Terceros", ayuda: "Clientes, proveedores y empleados del ERP, con sus datos para facturar. Los clientes vienen del CRM." },
      { id: "facturacion", titulo: "Facturación", ayuda: "Contratos, facturas del mes, emisión y datos del emisor. También deja ver la cartera." },
      { id: "tesoreria", titulo: "Tesorería", ayuda: "Cuentas (banco, Nequi, caja), ingresos y egresos, pagos de las facturas, conciliación y flujo de caja." },
      { id: "contabilidad", titulo: "Contabilidad", ayuda: "Plan de cuentas (y más adelante comprobantes y estados financieros). También deja ver los terceros." },
    ],
  },
  {
    grupo: "Agente comercial",
    items: [
      { id: "agente", titulo: "Agente comercial con IA", ayuda: "Ver los prospectos que investigó la IA, aprobarlos (se crean en el CRM) o descartarlos, y ejecutar el agente. Su configuración pide además «Funciones de gerencia»." },
    ],
  },
  {
    grupo: "Datos",
    items: [
      { id: "ver_todo", titulo: "Ver todo el equipo", ayuda: "Ver oportunidades, propuestas, tareas y metas de todos. Sin esta casilla, solo ve las que tiene a cargo." },
      { id: "ver_entidades", titulo: "Ver todas las entidades", ayuda: "Ver todas las clínicas y hospitales con sus contactos. Sin esta casilla, solo ve las que tiene a cargo (es el responsable o tiene una oportunidad en ella)." },
    ],
  },
  {
    grupo: "Acciones",
    items: [
      { id: "gerencia", titulo: "Funciones de gerencia", ayuda: "Aprobar propuestas y editar tarifas, metas, plantillas y reglas." },
      { id: "reasignar", titulo: "Reasignar oportunidades", ayuda: "Cambiar el responsable de una oportunidad a otra persona." },
      { id: "eliminar", titulo: "Eliminar", ayuda: "Borrar entidades y oportunidades." },
      { id: "importar", titulo: "Importar desde Excel", ayuda: "Cargar entidades en bloque." },
      { id: "exportar", titulo: "Exportar a Excel", ayuda: "Descargar listados." },
      { id: "asistente", titulo: "Asistente con IA", ayuda: "Pedir a la IA el resumen de una oportunidad, el siguiente paso y borradores de correo. Cada consulta tiene un costo pequeño." },
    ],
  },
];

const VENDEDOR: Permiso[] = ["embudo", "entidades", "ver_entidades", "visitas", "propuestas", "tareas", "pronostico", "asistente", "whatsapp"];
const TODOS: Permiso[] = CATALOGO.flatMap((g) => g.items.map((i) => i.id));

/** Se usan solo mientras la migración de permisos no se haya ejecutado en Supabase. */
export const PERMISOS_POR_DEFECTO: Record<Rol, Permiso[]> = { comercial: VENDEDOR, director: TODOS, admin: TODOS };
