export type Rol = "comercial" | "director" | "admin";

export interface Perfil {
  id: string;
  nombre: string;
  correo: string;
  cargo: string;
  rol: Rol;
  activo: boolean;
  /** Debe crear su propia contraseña al entrar (contraseña temporal o invitación). */
  debe_cambiar_clave?: boolean;
}

export interface Entidad {
  id: string;
  nombre: string;
  nit: string;
  tipo: "privada" | "ese";
  complejidad: "Baja" | "Mediana" | "Alta";
  ciudad: string;
  departamento: string;
  municipio_codigo: string | null;
  sedes: number;
  camas: number | null;
  origen: string;
  estado: "prospecto" | "negociacion" | "cliente" | "perdido";
  responsable_id: string | null;
  notas: string;
  sistema_informacion: string;
  sistema_version: string;
  informes_actuales: InformesActuales;
  informes_vencen: string | null;
  mes_presupuesto: number | null;
  ultimo_contacto: string | null;
  reps_codigo?: string | null;
  reps_revisado?: string | null;
  creado_en: string;
  actualizado_en: string;
}

export type InformesActuales = "" | "excel" | "power_bi_propio" | "otro_proveedor" | "modulo_erp" | "ninguno";

export interface Contacto {
  id: string;
  entidad_id: string;
  nombre: string;
  /** Título completo («Doctora»); vacío = sin tratamiento. Ver src/lib/tratamientos.ts. */
  tratamiento: string;
  cargo: string;
  correo: string;
  telefono: string;
  rol_compra: "gerente" | "decisor" | "influenciador" | "tecnico" | "otro";
  es_gerente: boolean;
  notas: string;
}

export type Etapa = "prospecto" | "contacto" | "demo" | "propuesta" | "negociacion" | "ganada" | "perdida";

export interface Oportunidad {
  id: string;
  entidad_id: string;
  titulo: string;
  etapa: Etapa;
  valor_mensual: number;
  valor_primer_anio: number;
  probabilidad: number;
  cierre_estimado: string | null;
  motivo_perdida: string;
  responsable_id: string | null;
  etapa_desde: string;
  criterios_ok?: Partial<Record<Etapa, string[]>>;
  comentario_perdida?: string;
  competidor?: string;
  reactivar_en?: string | null;
  reactivada_desde?: string | null;
  categoria_pronostico?: CategoriaPronostico | null;
  tipo?: "nueva" | "renovacion" | "ampliacion";
  inicio_servicio?: string | null;
  renovacion?: string | null;
  origen_id?: string | null;
  /** Fecha en que el cliente pagó el primer mes (habilita la comisión). */
  pago_recibido?: string | null;
  creado_en: string;
  actualizado_en: string;
  entidades?: (Pick<Entidad, "id" | "nombre" | "ciudad"> & Partial<Pick<Entidad, "departamento">>) | null;
}

/** Una fila de la vista salud_oportunidades (semáforo de cada oportunidad abierta). */
export interface FilaSalud {
  oportunidad_id: string;
  entidad_id: string;
  titulo: string;
  etapa: Etapa;
  valor_mensual: number;
  responsable_id: string | null;
  puntaje: number;
  nivel: "verde" | "amarillo" | "rojo";
  razones: string[];
  dias_etapa: number;
  ultima_actividad: string | null;
  comite: number;
}

/** Una fila de la vista conversion_etapas. */
export interface ConversionEtapa {
  etapa: Etapa;
  orden: number;
  cerradas: number;
  ganadas: number;
  probabilidad_fija: number;
  probabilidad_real: number | null;
  suficiente: boolean;
}

export type CategoriaPronostico = "comprometido" | "mejor_caso" | "embudo" | "omitir";

/** Una fila de la vista pronostico_mensual (por comercial y mes). */
export interface FilaPronostico {
  responsable_id: string | null;
  mes: string | null;
  meta_valor: number;
  meta_ganadas: number;
  ganado: number;
  ganadas: number;
  comprometido: number;
  mejor_caso: number;
  embudo: number;
  ponderado: number;
  abiertas: number;
  atrasadas: number;
  /** Metas de la cartera (clientes instalados) y lo logrado; vienen del plan anual. */
  meta_renovacion?: number;
  meta_ampliacion?: number;
  renovado?: number;
  ampliado?: number;
  renovacion_abierta?: number;
  ampliacion_abierta?: number;
  base_atrasadas?: number;
}

export type EstadoPropuesta = "pendiente" | "aprobada" | "rechazada";
export type EstadoCliente = "sin_enviar" | "enviada" | "aceptada" | "no_aceptada";

export interface Propuesta {
  id: string;
  oportunidad_id: string;
  numero: string;
  version: number;
  estado: EstadoPropuesta;
  estado_cliente: EstadoCliente;
  paquete: string;
  usuarios: number;
  valor_implementacion: number;
  valor_mensual: number;
  valor_primer_anio: number;
  con_iva: boolean;
  cotizacion: Record<string, unknown>;
  enviada_por: string | null;
  enviada_en: string;
  revisada_por: string | null;
  revisada_en: string | null;
  comentario: string;
  enviada_cliente_en: string | null;
  /** A quién le llegó por correo automático: «Ana Pérez <ana@clinica.co>» (vacío si se envió a mano). Migración 20270601. */
  enviada_cliente_a?: string;
  vigente_hasta: string | null;
  actualizado_en: string;
  descuento_especial?: number;
  auto_aprobada?: boolean;
  oportunidades?: { id: string; titulo: string; entidad_id: string; entidades: { nombre: string } | null } | null;
}

export interface Version {
  id: string;
  propuesta_id: string;
  version: number;
  estado: EstadoPropuesta | "reemplazada";
  paquete: string;
  valor_mensual: number;
  valor_primer_anio: number;
  enviada_por: string | null;
  enviada_en: string;
  revisada_por: string | null;
  revisada_en: string | null;
  comentario: string;
}

export interface Tarea {
  id: string;
  entidad_id: string | null;
  oportunidad_id: string | null;
  propuesta_id: string | null;
  titulo: string;
  tipo: "llamada" | "visita" | "correo" | "whatsapp" | "reunion" | "demo" | "propuesta" | "otro";
  vence: string;
  hecha: boolean;
  hecha_en: string | null;
  resultado: string;
  responsable_id: string | null;
  automatica: boolean;
  cadencia_etapa?: Etapa | null;
  cadencia_hasta_respuesta?: boolean;
  creado_en: string;
  entidades?: { nombre: string } | null;
  oportunidades?: { titulo: string } | null;
}

export type Canal = "llamada" | "visita" | "correo" | "whatsapp" | "reunion" | "demo" | "otro";
export type ResultadoActividad = "avanza" | "interesado" | "objecion" | "sin_respuesta" | "no_interesado";

export interface Evento {
  id: string;
  oportunidad_id: string;
  tipo: "etapa" | "nota" | "propuesta" | "tarea" | "actividad";
  detalle: string;
  canal: Canal | null;
  resultado: ResultadoActividad | null;
  contacto_id: string | null;
  tarea_id: string | null;
  contactos?: { nombre: string; cargo: string } | null;
  autor_id: string | null;
  creado_en: string;
}

export interface Configuracion {
  id: 1;
  tarifas: Record<string, number>;
  tratamientos?: import("./tratamientos").Tratamiento[];
  prefijo: string;
  cargo_director: string;
  dias_seguimiento: number;
  dias_sin_actividad: number;
  responsable_solicitudes: string | null;
  reparto_modo?: "fijo" | "turno" | "departamento";
  reparto_turno?: string[];
  reparto_ultimo?: string | null;
  avisos_activos: boolean;
  remitente_avisos: string;
  url_crm: string;
  aviso_resumen: boolean;
  aviso_aprobacion: boolean;
  aviso_quieta: boolean;
  aviso_sin_respuesta: boolean;
  dias_sin_respuesta: number;
  dias_segundo_seguimiento: number;
  aviso_vigencia: boolean;
  dias_aviso_vigencia: number;
  exigir_gerente_correo: boolean;
  exigir_camas: boolean;
  aprobacion_automatica: boolean;
  /** Enviar la propuesta al contacto de la entidad apenas se apruebe (migración 20270601). */
  envio_auto_propuesta?: boolean;
  limite_descuento: number;
  tope_auto_mensual: number;
  limites_etapa: Partial<Record<Etapa, number>>;
  respuesta_contacto: boolean;
  respuesta_asunto: string;
  respuesta_texto: string;
  asistente_activo?: boolean;
  asistente_modelo?: "claude-opus-5-5" | "claude-sonnet-5-5";
  asistente_tope_mes?: number;
  asistente_tope_dia?: number;
  asistente_instrucciones?: string;
  whatsapp_activo?: boolean;
  whatsapp_numero_id?: string;
  whatsapp_cuenta_id?: string;
  whatsapp_numero_visible?: string;
  whatsapp_version?: string;
  whatsapp_proveedor?: "meta" | "zernio";
  zernio_cuenta_id?: string;
  resumen_hora?: number;
  resumen_dias?: number[];
  resumen_roles?: ("comercial" | "director" | "admin")[];
  resumen_vacio?: boolean;
  informe_semanal?: boolean;
  informe_dia?: number;
  informe_hora?: number;
  informe_destinatarios?: string[];
}

export interface Aviso {
  id: string;
  tipo: string;
  correo: string;
  asunto: string;
  estado: "pendiente" | "enviando" | "enviado" | "error";
  intentos: number;
  error: string;
  creado_en: string;
  enviado_en: string | null;
}

export interface PasoCadencia {
  dias: number;
  titulo: string;
  tipo: Tarea["tipo"];
  hasta_respuesta: boolean;
}

export interface GuiaEtapa {
  etapa: Etapa;
  consejo: string;
  criterios: string[];
  cadencia: PasoCadencia[];
  activa: boolean;
}

export type Papel = "decide" | "firma" | "influye" | "tecnico" | "usuario";
export type Postura = "a_favor" | "neutral" | "en_contra" | "sin_conocer";

export interface Participante {
  oportunidad_id: string;
  contacto_id: string;
  papel: Papel;
  postura: Postura;
  nota: string;
  nombre: string;
  cargo: string;
  correo: string;
  telefono: string;
  es_gerente: boolean;
  ultimo_contacto: string | null;
}
