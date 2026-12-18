/**
 * Textos de ayuda de las opciones de configuración (el botón «?» de cada opción).
 * Un solo lugar para todos: para explicar una opción nueva, agregue aquí su texto y ponga
 * `<Ayuda id="…" />` junto a la opción. Lenguaje sencillo: qué hace, qué pasa si se marca y si no.
 * Nunca escriba aquí el nombre de la empresa o del sistema: cambia en Configuración › Sistema.
 */
export interface TextoAyuda {
  titulo: string;
  /** Qué hace la opción, en una o dos frases. */
  que: string;
  /** Qué pasa en cada caso: [cuándo, qué pasa]. Por ejemplo ["Si la marca", "…"]. */
  casos?: [string, string][];
  /** Recomendación para empezar. */
  consejo?: string;
}

const MARCA = "Si la marca";
const NO_MARCA = "Si no la marca";
const ENCIENDE = "Encendida";
const APAGA = "Apagada";
const SUBE = "Si sube el número";
const BAJA = "Si baja el número";

export const AYUDAS: Record<string, TextoAyuda> = {
  // ── Calificación ────────────────────────────────────────────────────────────
  "calificacion.exigir": {
    titulo: "Exigir la calificación al avanzar",
    que: "Decide si el puntaje mínimo de cada etapa es una regla obligatoria o solo una recomendación.",
    casos: [
      [ENCIENDE, "Nadie puede pasar una oportunidad a una etapa si sus criterios no llegan al mínimo de esa etapa. El sistema le dice al vendedor qué le falta. Pasar a Perdida siempre se puede, y el gerente comercial puede corregir la etapa."],
      [APAGA, "El vendedor puede avanzar aunque no llegue al mínimo; solo ve un aviso en la oportunidad."],
    ],
    consejo: "Déjela apagada las dos primeras semanas mientras el equipo aprende a calificar, y enciéndala después.",
  },
  "calificacion.minimos": {
    titulo: "Puntaje mínimo por etapa",
    que: "Cuántos puntos de criterios (de 0 a 100) debe tener una oportunidad para entrar a cada etapa. 0 quiere decir que esa etapa no pide mínimo.",
    casos: [
      [SUBE, "Se pide conocer mejor al cliente antes de avanzar: el embudo queda más limpio, pero las oportunidades avanzan más despacio."],
      [BAJA, "Se avanza más fácil, con el riesgo de llenar las últimas etapas de negocios que no se van a cerrar."],
    ],
    consejo: "Un buen punto de partida: Demo 20, Propuesta 40, Negociación 60.",
  },
  "calificacion.cerca": {
    titulo: "🟢 Cerca desde",
    que: "Desde qué puntaje una oportunidad se pinta de verde: es un negocio con buenas posibilidades de cerrarse.",
    casos: [
      [SUBE, "Menos oportunidades quedan en verde; el verde se vuelve más exigente."],
      [BAJA, "Más oportunidades se ven verdes, aunque algunas no estén tan maduras."],
    ],
    consejo: "Debe ser mayor que «En duda». 70 funciona bien para empezar.",
  },
  "calificacion.duda": {
    titulo: "🟡 En duda desde",
    que: "Desde qué puntaje una oportunidad se pinta de amarillo. Por debajo de este número queda en rojo (lejos de cerrarse).",
    casos: [
      [SUBE, "Más oportunidades quedan en rojo."],
      [BAJA, "Menos rojas; el amarillo abarca más negocios."],
    ],
    consejo: "Debe ser menor que «Cerca». 40 es el valor por defecto.",
  },
  "calificacion.peso_senales": {
    titulo: "Peso de las señales automáticas",
    que: "Qué parte del puntaje sale de lo que el sistema ve solo (semáforo de salud: actividad, próximo paso, días en la etapa; y si el cliente abrió la propuesta en línea). El resto sale de los criterios que marca el vendedor.",
    casos: [
      [SUBE, "Pesa más el comportamiento real del negocio y menos lo que el vendedor marca."],
      ["Si lo deja en 0", "El puntaje sale solo de los criterios que marca el vendedor."],
    ],
    consejo: "25 % es un buen equilibrio. Máximo 50 %.",
  },
  "calificacion.brecha_optimismo": {
    titulo: "Brecha para «Optimista»",
    que: "Si la probabilidad que el vendedor escribió supera el puntaje en estos puntos o más, la oportunidad se marca «Optimista»: el vendedor cree más en el negocio de lo que muestran los hechos.",
    casos: [
      [SUBE, "Se marcan menos oportunidades como optimistas (solo las muy infladas)."],
      [BAJA, "Se marcan más, incluso con diferencias pequeñas."],
    ],
    consejo: "25 puntos. Revise las «Optimistas» con cada vendedor en la reunión semanal.",
  },
  "calificacion.criterio": {
    titulo: "Criterio",
    que: "Una pregunta que el vendedor responde con Sí, A medias o No para saber qué tan cerca está el negocio. El nombre es lo que se ve en listas y reportes.",
    consejo: "Pocos criterios y claros funcionan mejor que muchos.",
  },
  "calificacion.peso": {
    titulo: "Peso del criterio",
    que: "Cuánto vale este criterio dentro del puntaje. «Sí» da el peso completo, «A medias» da la mitad y «No» da cero.",
    casos: [
      [SUBE, "Este criterio influye más en si la oportunidad queda verde, amarilla o roja."],
      ["Si lo deja en 0", "El criterio se sigue preguntando, pero no suma puntos."],
    ],
    consejo: "Procure que los pesos de los criterios activos sumen 100.",
  },
  "calificacion.activo": {
    titulo: "Criterio activo",
    que: "Si el criterio se pregunta y cuenta en el puntaje.",
    casos: [
      [MARCA, "Los vendedores lo ven en cada oportunidad y cuenta en el puntaje."],
      [NO_MARCA, "Se oculta y deja de contar, pero no se borra lo que ya se había marcado: si lo vuelve a activar, aparece igual."],
    ],
  },
  "calificacion.textos": {
    titulo: "Pregunta, guía y ejemplo",
    que: "Lo que ve el vendedor al calificar: la pregunta, cómo saber la respuesta y un ejemplo real de una clínica u hospital. No cambian el puntaje; ayudan a que todos califiquen igual.",
  },

  // ── Reglas y tarifas ───────────────────────────────────────────────────────
  "reglas.prefijo": {
    titulo: "Prefijo del consecutivo",
    que: "Las letras con las que empieza el número de cada propuesta (por ejemplo ABC-2027-0001).",
    casos: [["Si lo cambia", "Solo aplica a las propuestas nuevas; las ya numeradas conservan su número."]],
  },
  "reglas.cargo_director": {
    titulo: "Cargo de quien aprueba",
    que: "El cargo que aparece en la propuesta junto a la firma de quien la aprueba.",
  },
  "reglas.dias_seguimiento": {
    titulo: "Seguimiento tras enviar",
    que: "Cuántos días después de enviar una propuesta el sistema le crea al vendedor una tarea para llamar al cliente.",
    casos: [
      [SUBE, "Se le da más tiempo al cliente antes de insistir."],
      ["Si lo deja en 0", "La tarea de llamar queda para el mismo día del envío."],
    ],
    consejo: "3 días es lo usual.",
  },
  "reglas.dias_segundo_seguimiento": {
    titulo: "Segundo seguimiento",
    que: "Si el cliente no responde, a los cuántos días de enviada la propuesta se crea un segundo recordatorio.",
    casos: [["Si lo deja en 0 (o menor que el primero)", "Solo hay un seguimiento."]],
    consejo: "Esta tarea se quita sola si el cliente responde.",
  },
  "reglas.dias_sin_actividad": {
    titulo: "Aviso sin actividad",
    que: "Cuántos días puede pasar una oportunidad sin llamadas, visitas, correos ni cambios antes de considerarse «quieta». Se usa en los avisos por correo y en el resumen diario.",
    casos: [
      [SUBE, "Llegan menos avisos, pero un negocio puede enfriarse sin que nadie lo note."],
      [BAJA, "Avisos más frecuentes y más presión al equipo."],
    ],
  },
  "reglas.exigir_gerente_correo": {
    titulo: "Exigir gerente con correo",
    que: "Pide que la entidad tenga registrado a su gerente con correo antes de pasar a Propuesta, Negociación o Ganada, porque la propuesta sale a su nombre.",
    casos: [
      [MARCA, "Si falta el gerente o su correo, el sistema no deja avanzar y dice qué registrar."],
      [NO_MARCA, "Se puede avanzar sin gerente; la propuesta podría salir sin destinatario."],
    ],
  },
  "reglas.exigir_camas": {
    titulo: "Exigir número de camas",
    que: "Pide el número de camas de la entidad antes de pasar a Propuesta, Negociación o Ganada; con él se dimensiona el paquete.",
    casos: [
      [MARCA, "No se puede avanzar sin ese dato."],
      [NO_MARCA, "Se puede proponer sin saber el tamaño de la entidad."],
    ],
  },
  "reglas.tratamientos": {
    titulo: "Tratamientos de los contactos",
    que: "La lista de tratamientos (Doctor, Doctora, Señor, Señora, Ingeniero…) que se elige en cada contacto. Con él, la carta de la propuesta dice «Doctora / Ana Pérez» en vez de «Señor(a)» y empieza con «Estimada Dra. Ana Pérez:»; los correos y el asistente con IA saludan igual.",
    casos: [
      ["Si el contacto tiene tratamiento", "La propuesta (Word, PDF y en línea), las plantillas con {{saludo}} o {{gerente_con_tratamiento}} y los correos del asistente lo usan."],
      ["Si el contacto no tiene", "La carta dice «Señor(a)» como siempre y no agrega el saludo; en los correos queda «Estimado(a) Ana Pérez». El sistema nunca lo adivina por el nombre."],
      ["Si quita uno de la lista", "Los contactos que ya lo tienen lo conservan; solo deja de ofrecerse para los nuevos."],
    ],
    consejo: "Escriba el nombre del contacto sin «Dr.» ni «Dra.» y elija el tratamiento aparte; así no sale repetido. Para llenarlo en muchos contactos a la vez, use la columna «Gerente - tratamiento» de la plantilla de importación.",
  },
  "reglas.tratamientos_genero": {
    titulo: "Saludo de cada tratamiento",
    que: "Cómo empieza el saludo con ese tratamiento, para que concuerde: «Estimada Dra. Ana Pérez», «Estimado Dr. Luis Gómez».",
    casos: [
      ["Estimada / Estimado", "Para los tratamientos que ya dicen si es mujer u hombre (Doctora, Señor)."],
      ["Estimado(a)", "Para los que sirven para los dos (por ejemplo Magíster)."],
    ],
  },
  "reglas.aprobacion_automatica": {
    titulo: "Aprobación automática",
    que: "Permite que una propuesta se apruebe sola cuando respeta las tarifas vigentes y los límites de abajo.",
    casos: [
      [MARCA, "Las propuestas sin rebajas de precio, con descuento dentro del límite y por debajo del tope, salen aprobadas al instante. Las demás le llegan a usted."],
      [NO_MARCA, "Toda propuesta espera su aprobación antes de enviarse."],
    ],
  },
  "reglas.envio_auto_propuesta": {
    titulo: "Enviar la propuesta al aprobarse",
    que: "Cuando usted aprueba una propuesta (o se aprueba sola), el sistema le escribe al gerente de la entidad con el enlace para verla, descargarla y aceptarla o rechazarla en línea. Si el gerente no tiene correo, se envía a quien decide o firma en el comité de compra.",
    casos: [
      [MARCA, "El correo sale con la plantilla «Envío de propuesta», a nombre del comercial (las respuestas le llegan a él). La propuesta queda «Enviada al cliente» con sus seguimientos. Si el cliente acepta, la oportunidad pasa a Ganada; si rechaza, a Perdida con su motivo."],
      [NO_MARCA, "El comercial envía la propuesta él mismo (Correo o WhatsApp) y la marca como enviada, como antes."],
      ["Si no puede salir", "Sin contacto con correo, sin remitente de dominio propio en Avisos o sin la dirección del sistema, no se envía: el comercial recibe un aviso con el motivo y queda su tarea de enviarla."],
    ],
  },
  "reglas.limite_descuento": {
    titulo: "Descuento sin aprobación",
    que: "El descuento especial máximo (en %) que un vendedor puede dar sin pasar por el gerente comercial.",
    casos: [
      ["Si lo deja en 0", "Cualquier descuento especial necesita aprobación."],
      [SUBE, "Más autonomía al vendedor, menos control sobre el margen."],
    ],
  },
  "reglas.tope_auto_mensual": {
    titulo: "Tope para aprobar sola",
    que: "Valor mensual máximo de una propuesta que se puede aprobar sola. Las más grandes siempre pasan por usted.",
    casos: [["Si lo deja en 0", "No hay tope: el valor no importa para la aprobación automática."]],
  },
  "reglas.limites_etapa": {
    titulo: "Días máximos por etapa",
    que: "Cuántos días se recomienda que una oportunidad dure en cada etapa. Al pasarlos se pone amarilla (enfriándose) y al doblarlos, roja (fría).",
    casos: [
      [SUBE, "El embudo es más paciente: menos alertas."],
      [BAJA, "Más oportunidades aparecen frías o enfriándose."],
    ],
  },

  // ── Guía de venta ──────────────────────────────────────────────────────────
  "guia.activa": {
    titulo: "Crear los seguimientos automáticos",
    que: "Cuando una oportunidad entra a esta etapa, el sistema puede agendarle al vendedor las tareas de la tabla de abajo.",
    casos: [
      [MARCA, "Al entrar a la etapa se crean las tareas en las fechas indicadas."],
      [NO_MARCA, "No se crea ninguna tarea; el consejo y la lista de lo que debe estar listo se siguen mostrando."],
    ],
  },
  "guia.consejo": {
    titulo: "Consejo para el comercial",
    que: "Un texto corto que el vendedor ve en la oportunidad mientras está en esta etapa: qué hacer y qué evitar.",
  },
  "guia.criterios": {
    titulo: "Qué debe estar listo para avanzar",
    que: "Una lista de chequeo (una línea por punto). Si el vendedor intenta pasar a la siguiente etapa sin marcarla, el sistema le recuerda lo que falta, aunque le deja avanzar.",
  },
  "guia.hasta_respuesta": {
    titulo: "Hasta que responda",
    que: "Marca las tareas que solo tienen sentido mientras el cliente no conteste.",
    casos: [
      [MARCA, "Si el cliente responde (llamada o correo registrado), la tarea se quita sola."],
      [NO_MARCA, "La tarea queda aunque el cliente ya haya respondido."],
    ],
  },
  "postventa.pasos": {
    titulo: "Tareas de postventa",
    que: "Al ganar una oportunidad, el sistema agenda estas tareas al responsable, contando los días desde el inicio del servicio.",
  },
  "postventa.renovacion": {
    titulo: "Anticipación de la renovación",
    que: "Cuántos días antes de que termine el contrato se abre sola la oportunidad de renovación en el embudo.",
    casos: [
      [SUBE, "Hay más tiempo para negociar la renovación."],
      [BAJA, "La renovación aparece más cerca del vencimiento."],
    ],
    consejo: "60 días suele ser suficiente en clínicas y hospitales.",
  },
  "probabilidad.real": {
    titulo: "Usar la probabilidad real",
    que: "Al cambiar de etapa, la probabilidad de la oportunidad se toma de lo que realmente ha pasado con sus negocios (cuántos se ganaron desde esa etapa), en vez del número fijo.",
    casos: [
      [MARCA, "Solo cambia en las etapas con 5 o más negocios cerrados; en las demás sigue la fija."],
      [NO_MARCA, "Siempre se usa la probabilidad fija de cada etapa."],
    ],
  },

  // ── Correos y solicitudes ──────────────────────────────────────────────────
  "avisos.activos": {
    titulo: "Enviar avisos por correo",
    que: "El interruptor general de todos los correos automáticos del sistema.",
    casos: [
      [MARCA, "Salen los avisos que estén marcados abajo y los resúmenes automáticos."],
      [NO_MARCA, "No sale ningún correo automático, aunque las demás casillas estén marcadas."],
    ],
  },
  "avisos.aprobacion": {
    titulo: "Aviso de aprobación",
    que: "Correo a la dirección cuando hay una propuesta por aprobar, y al vendedor cuando se la aprueban o rechazan.",
    casos: [[NO_MARCA, "Las propuestas igual quedan por aprobar en el sistema, pero nadie recibe correo."]],
  },
  "avisos.quieta": {
    titulo: "Aviso de oportunidad quieta",
    que: "Correo al responsable y a la dirección cuando una oportunidad pasa los días sin actividad definidos en Reglas.",
  },
  "avisos.sin_respuesta": {
    titulo: "Propuesta sin respuesta",
    que: "Correo al vendedor cuando el cliente no ha respondido una propuesta después de los días indicados.",
  },
  "avisos.vigencia": {
    titulo: "Propuesta por vencer",
    que: "Unos días antes de que venza una propuesta enviada, avisa al vendedor y le crea una tarea para renovarla o cerrarla.",
  },
  "avisos.remitente": {
    titulo: "Remitente",
    que: "El nombre y correo desde el que salen los avisos. Debe ser un correo de un dominio propio verificado; un Gmail no sirve como remitente.",
  },
  "avisos.url": {
    titulo: "Dirección del sistema",
    que: "La dirección web que va en los botones de los correos para abrir el sistema. Si está mal, los enlaces de los correos no abren.",
  },
  "reparto.modo": {
    titulo: "Cómo repartir",
    que: "A quién le llega una solicitud del formulario de la web cuando la entidad no tiene dueño. Si la entidad ya tiene responsable u oportunidad abierta, sigue con esa persona.",
    casos: [
      ["Siempre a la misma persona", "Todo le llega a una sola persona, que luego reparte."],
      ["Por turnos", "Una y una entre las personas marcadas, en el orden de la lista."],
      ["Por departamento", "Según dónde queda la entidad; si el departamento no tiene a nadie, va por turnos."],
    ],
  },
  "respuesta.activa": {
    titulo: "Responder al formulario",
    que: "Envía en el momento un correo a quien llena el formulario de contacto, firmado por el vendedor que lo atiende.",
    casos: [
      [MARCA, "El prospecto recibe la respuesta al instante y, si contesta, le llega al vendedor."],
      [NO_MARCA, "Solo se avisa al equipo; el prospecto no recibe nada hasta que alguien le escriba."],
    ],
  },

  // ── Resúmenes automáticos ──────────────────────────────────────────────────
  "resumen.diario": {
    titulo: "Resumen diario",
    que: "Cada persona recibe en la mañana un correo solo con lo suyo: visitas, tareas, oportunidades en riesgo y su meta del mes.",
    casos: [[NO_MARCA, "No se envía a nadie; cada quien revisa «Mi día» en el sistema."]],
  },
  "resumen.vacio": {
    titulo: "Enviar aunque no haya nada",
    que: "Decide si el resumen sale también a quien no tiene nada pendiente ese día.",
    casos: [
      [MARCA, "Todos lo reciben siempre (aunque diga «nada pendiente»)."],
      [NO_MARCA, "Solo lo recibe quien tiene algo que hacer, y se evitan correos vacíos."],
    ],
  },
  "resumen.semanal": {
    titulo: "Informe semanal",
    que: "Correo a la gerencia con lo ganado y perdido en la semana, oportunidades nuevas, actividades por vendedor y el pronóstico frente a la meta.",
    casos: [["Si no marca a nadie", "Le llega a todos los que tienen el permiso de gerencia."]],
  },

  // ── Comisiones ─────────────────────────────────────────────────────────────
  "comisiones.implementacion": {
    titulo: "% sobre la implementación",
    que: "Porcentaje del valor de implementación que gana el vendedor al cerrar un cliente.",
  },
  "comisiones.anio": {
    titulo: "% del primer año y mensualidades",
    que: "Por tipo de venta: el porcentaje sobre 12 mensualidades del primer año y, si quiere, mensualidades completas adicionales como premio.",
  },
  "comisiones.bono": {
    titulo: "Bono por meta",
    que: "Porcentaje adicional sobre la comisión del mes cuando el vendedor cumple su meta.",
    casos: [["Si lo deja en 0", "No hay bono."]],
  },
  "comisiones.desde": {
    titulo: "Comisionar desde",
    que: "Solo se liquidan las ventas ganadas desde esta fecha. Sirve para no pagar dos veces lo que ya se liquidó por fuera del sistema.",
  },
  "comisiones.exigir_pago": {
    titulo: "Pagar cuando el cliente pague",
    que: "Decide si la comisión espera a que el cliente pague su primer mes.",
    casos: [
      [MARCA, "La comisión se paga en la liquidación del mes siguiente al pago del cliente; el gerente marca el pago."],
      [NO_MARCA, "Se paga el mes siguiente a ganar la venta, haya pagado o no el cliente."],
    ],
  },

  // ── Asistente IA ───────────────────────────────────────────────────────────
  "asistente.activo": {
    titulo: "Asistente encendido",
    que: "Activa la IA que resume cada oportunidad, señala riesgos, sugiere el siguiente paso y redacta correos.",
    casos: [
      [ENCIENDE, "Quienes tengan el permiso «Asistente con IA» lo ven en las oportunidades. Cada consulta tiene un costo pequeño."],
      [APAGA, "No aparece en ninguna parte y no hay gasto."],
    ],
  },
  "asistente.modelo": {
    titulo: "Modelo",
    que: "Qué tan potente es la IA. Un modelo más potente escribe mejor, pero cada consulta cuesta más.",
  },
  "asistente.topes": {
    titulo: "Topes de uso",
    que: "Límite de consultas al mes para todo el equipo y por persona al día. Al llegar al tope, el asistente no deja hacer más consultas hasta el día o el mes siguiente; así el gasto nunca se pasa del máximo.",
  },
  "asistente.instrucciones": {
    titulo: "Lo que la IA debe saber",
    que: "Texto que se le da a la IA en cada consulta: qué vende la empresa, el tono y lo que no debe decir. Mientras más claro, mejores respuestas.",
  },
  // ── Plan anual ─────────────────────────────────────────────────────────────
  "plan.ticket_mensual": {
    titulo: "Valor mensual promedio por entidad",
    que: "Cuánto paga al mes, en promedio, cada cliente nuevo. Con este valor el plan convierte las entidades ganadas en dinero.",
    casos: [
      [SUBE, "El plan proyecta más ingresos con las mismas ventas."],
      [BAJA, "Se necesitan más entidades para llegar a la misma meta."],
    ],
    consejo: "Use el «Histórico» que aparece abajo si ya tiene ventas registradas.",
  },
  "plan.ticket_implementacion": {
    titulo: "Implementación promedio",
    que: "Lo que se cobra una sola vez al empezar con cada cliente nuevo. Suma a la facturación del mes en que se gana.",
  },
  "plan.conversion": {
    titulo: "Conversión",
    que: "De cada 100 oportunidades que se cierran, cuántas se ganan. Con este dato el plan calcula cuántas oportunidades hay que abrir cada mes.",
    casos: [
      [SUBE, "Se necesitan menos oportunidades nuevas para la misma meta."],
      [BAJA, "El plan pide abrir más oportunidades cada mes."],
    ],
  },
  "plan.ciclo_meses": {
    titulo: "Ciclo de venta",
    que: "Cuántos meses pasan desde que se abre una oportunidad hasta que se gana. Un vendedor nuevo pasa este tiempo sin cerrar.",
    casos: [
      [SUBE, "Las ventas llegan más tarde en el año y hay que abrir oportunidades con más anticipación."],
      [BAJA, "Las ventas llegan antes."],
    ],
  },
  "plan.mrr_inicial": {
    titulo: "Cartera al empezar el año",
    que: "El valor mensual de los clientes que ya están instalados el 1 de enero. Es la base sobre la que se calculan renovaciones, bajas y ampliaciones.",
    consejo: "Use «Cargar la cartera actual» para traer el valor real de los clientes ganados.",
  },
  "plan.renovacion": {
    titulo: "Renovación",
    que: "De cada 100 pesos que llegan a su fecha de renovación, cuántos renuevan. El resto se cuenta como bajas.",
    casos: [
      [SUBE, "Se pierden menos clientes y la cartera crece más."],
      [BAJA, "El plan proyecta más bajas y hay que vender más para compensarlas."],
    ],
  },
  "plan.ampliacion_mensual": {
    titulo: "Ampliación mensual",
    que: "Qué porcentaje del valor de la cartera se le vende de más cada mes en módulos nuevos o venta cruzada.",
    casos: [["Si lo deja en 0", "El plan no cuenta ventas adicionales a los clientes actuales."]],
  },
  "plan.costo_vendedor": {
    titulo: "Costo mensual por vendedor",
    que: "Sueldo, prestaciones y viáticos de cada vendedor. Con él se calcula el costo comercial y el retorno de cada puesto.",
  },
  "plan.comision": {
    titulo: "Comisión de nuevas y ampliaciones",
    que: "Porcentaje que se paga sobre el valor del primer año (implementación más 12 mensualidades) de las ventas nuevas y ampliaciones. Solo se usa para proyectar el costo; la liquidación real está en Configuración › Comisiones.",
  },
  "plan.comision_renovacion": {
    titulo: "Comisión de renovación",
    que: "Porcentaje que se paga sobre el valor del año renovado. Solo se usa para proyectar el costo del plan.",
  },
  "plan.usuario": {
    titulo: "Usuario del sistema",
    que: "Une el puesto del plan con una persona que ya usa el sistema.",
    casos: [
      ["Si lo vincula", "Cuando el plan se vuelve oficial, esa persona recibe sus metas del mes y las ve en su pronóstico."],
      ["Si no lo vincula", "El puesto cuenta en la proyección (por ejemplo, alguien por contratar), pero nadie recibe esas metas."],
    ],
  },
  "plan.cuota": {
    titulo: "Cuota al mes",
    que: "Cuántas entidades nuevas gana al mes este vendedor cuando ya está a plena capacidad.",
  },
  "plan.sin_cierre": {
    titulo: "Meses sin cierre",
    que: "Cuántos meses pasa el vendedor, desde que entra, sin cerrar ventas mientras arma su embudo. Por defecto es el ciclo de venta.",
  },
  "plan.rampa": {
    titulo: "Rampa",
    que: "Cuántos meses tarda en llegar a su cuota completa después del periodo sin cierre. Durante la rampa vende una parte de la cuota que va subiendo.",
    casos: [["Si la deja en 0", "Llega a la cuota completa de inmediato."]],
  },
  "plan.valor_propio": {
    titulo: "Valor mensual propio",
    que: "Si este vendedor vende clientes más grandes o más pequeños que el promedio, escriba aquí su valor mensual promedio.",
    casos: [["Si lo deja vacío", "Se usa el valor mensual promedio del plan."]],
  },
  "plan.cartera": {
    titulo: "Cartera del vendedor",
    que: "El valor mensual de los clientes instalados que atiende este vendedor al empezar el año. De ahí salen sus metas de renovación y ampliación.",
  },

  // ── Sistema ────────────────────────────────────────────────────────────────
  "sistema.nombre": {
    titulo: "Nombre del sistema",
    que: "El nombre que se ve en el menú, el ingreso, la pestaña del navegador y los correos del equipo. Sin la palabra «CRM» del inicio, es también el nombre de la empresa que ven los clientes en propuestas, formulario de contacto y plantillas.",
    casos: [["Si lo cambia", "Se actualiza en todo el sistema y en las plantillas guardadas. Las plantillas de WhatsApp ya aprobadas por Meta hay que crearlas de nuevo con el nombre nuevo."]],
  },
  "sistema.colores": {
    titulo: "Colores",
    que: "Los colores del menú, los botones y el fondo de todas las pantallas. El sistema revisa que las letras se sigan leyendo bien antes de guardar.",
    casos: [["Si deja el color original", "Se seguirán usando los colores por defecto, aunque cambien en una versión futura."]],
  },
  "sistema.logo": {
    titulo: "Logo",
    que: "La imagen que se ve en el menú, el ingreso, el formulario de contacto y las propuestas (en línea, Word y PDF).",
    casos: [["Si lo quita", "Se vuelve a mostrar el logo original."]],
    consejo: "Mejor horizontal, con fondo transparente o blanco, de hasta 512 KB.",
  },

  // ── Agente comercial ───────────────────────────────────────────────────────
  "agente.activo": {
    titulo: "Agente encendido",
    que: "Deja que el agente busque, investigue y clasifique prospectos solo, en los días y la hora elegidos.",
    casos: [
      [ENCIENDE, "Corre solo en el horario y también con el botón «Ejecutar ahora». Nada entra al CRM sin que alguien lo apruebe."],
      [APAGA, "No corre ni gasta IA. La bandeja y lo ya investigado se siguen viendo."],
    ],
    consejo: "Enciéndalo después de poner las claves (sección Conexión) y revisar la vista previa.",
  },
  "agente.ejecutar": {
    titulo: "Ejecutar ahora y revisar resultados",
    que: "«Ejecutar ahora» manda a investigar ya mismo los mejores prospectos, sin esperar el horario. La IA trabaja por lotes: los resultados suelen llegar en menos de una hora.",
    casos: [["Revisar resultados", "Trae a la bandeja lo que la IA ya terminó. El sistema también lo revisa solo cada 15 minutos."]],
  },
  "agente.dias": {
    titulo: "Días en que corre solo",
    que: "Los días de la semana en que el agente busca prospectos nuevos por su cuenta.",
    consejo: "Un día a la semana (por ejemplo, el lunes) suele bastar para que el equipo alcance a revisar todo.",
  },
  "agente.hora": {
    titulo: "Hora",
    que: "Hora de Colombia en que empieza la corrida. Si el servidor no responde a esa hora, lo intenta de nuevo durante las 3 horas siguientes.",
    consejo: "Temprano (6 a. m.): a la hora de entrar, la bandeja ya está lista.",
  },
  "agente.por_corrida": {
    titulo: "Prospectos por corrida",
    que: "Cuántos prestadores investiga la IA cada vez que corre. Se escogen los de mayor puntaje por reglas.",
    casos: [
      [SUBE, "Más prospectos por revisar y más costo por corrida."],
      [BAJA, "Menos trabajo de revisión; el agente avanza más despacio por la lista."],
    ],
    consejo: "Empiece con 10: es lo que una persona revisa con calma en una mañana.",
  },
  "agente.tope_mes": {
    titulo: "Tope del mes",
    que: "Máximo de prospectos que la IA investiga en el mes (todo el equipo). Al llegar, el agente para hasta el mes siguiente. Así el costo nunca se sale de lo previsto.",
    casos: [["Si lo deja en 0", "El agente no investiga nada."]],
  },
  "agente.modelo": {
    titulo: "Modelo de IA",
    que: "Qué modelo de Claude hace la investigación.",
    casos: [
      ["Opus 5.5", "Investiga y redacta con más criterio. Cerca de US$0,11 por prospecto."],
      ["Sonnet 5.5", "Más económico (cerca de US$0,07 por prospecto) y suficiente para la mayoría."],
    ],
  },
  "agente.busquedas": {
    titulo: "Búsquedas por prospecto",
    que: "Cuántas búsquedas en internet puede hacer la IA por cada prospecto. Cada búsqueda cuesta US$0,01 más la lectura de los resultados.",
    casos: [
      [SUBE, "Investigación más completa y un poco más cara."],
      [BAJA, "Más rápido y barato, con el riesgo de no encontrar el sitio web o las noticias."],
    ],
    consejo: "4 búsquedas alcanzan para el sitio web, noticias y contratación pública.",
  },
  "agente.departamentos": {
    titulo: "Departamentos",
    que: "Solo se buscan prestadores de estos departamentos. Sin ninguno elegido, se busca en todo el país.",
    consejo: "Empiece por donde puede visitar en persona.",
  },
  "agente.min_camas": {
    titulo: "Mínimo de camas",
    que: "Deja por fuera los prestadores con menos camas que este número (según el REPS). Sirve para no gastar IA en consultorios y centros pequeños.",
    casos: [["Si lo deja en 0", "Entran también los que no tienen camas, como laboratorios o centros ambulatorios."]],
  },
  "agente.naturalezas": {
    titulo: "Naturaleza",
    que: "Pública (incluye las ESE), privada o mixta. Sin ninguna marcada entran todas; las marcadas además suman puntos.",
  },
  "agente.complejidades": {
    titulo: "Complejidad",
    que: "Nivel de complejidad que reporta el REPS. Sin ninguna marcada entran todas.",
  },
  "agente.perfil_ideal": {
    titulo: "Perfil del cliente ideal",
    que: "Lo que la IA debe buscar y cómo es un buen cliente: tamaño, problemas típicos, señales a favor y en contra. Es un texto interno: no va a los clientes.",
    consejo: "Escriba como le explicaría a un vendedor nuevo qué clínica vale la pena. Cambiarlo afecta las corridas siguientes, no las ya hechas.",
  },
  "agente.sistema_objetivo": {
    titulo: "Software hospitalario del cliente ideal",
    que: "El nombre del software de gestión (ERP o HIS) que usan sus mejores clientes. La IA averigua si el prospecto lo usa y eso sube su puntaje.",
    casos: [["Regla fija", "Nunca aparece en los correos: si un borrador lo nombra, el sistema avisa y no deja aprobarlo hasta quitarlo."]],
  },
  "agente.responsable": {
    titulo: "Responsable de lo aprobado",
    que: "A quién quedan asignadas la entidad, la oportunidad y la tarea cuando se aprueba un prospecto. Es también quien firma los correos que redacta la IA.",
    casos: [["Si elige «Quien aprueba»", "Queda a cargo la persona que pulsa «Aprobar»."]],
  },
  "agente.clave": {
    titulo: "Clave del agente",
    que: "Una clave que comparten la base de datos y Cloudflare para que el agente corra solo en el horario, sin que nadie tenga la sesión abierta.",
    casos: [["Si la cambia", "Hay que pegar la nueva en Cloudflare (AGENTE_CLAVE); mientras tanto el agente no corre solo."]],
  },
  "agente.puntaje": {
    titulo: "Puntaje y clasificación",
    que: "De 0 a 100: 40 % sale de reglas del REPS (camas, complejidad, UCI y urgencias, sedes, naturaleza) y 60 % del encaje que encontró la IA. A: 70 o más. B: de 45 a 69. C: menos de 45.",
  },
  "agente.correo": {
    titulo: "Correo para aprobar",
    que: "Borrador que escribió la IA para el gerente. Puede corregirlo. «Aprobar» crea la entidad, el contacto, la oportunidad en Prospecto, una nota con la investigación y la tarea de enviar este correo.",
    casos: [["Envío", "El correo se envía desde su propio buzón con «Abrir en mi correo»; después pulse «Ya lo envié» para dejarlo en el historial."]],
  },
  // ── Actividades ────────────────────────────────────────────────────────────
  "actividad.no_interesado": {
    titulo: "Cuando el cliente no está interesado",
    que: "Toda oportunidad abierta debe tener una tarea pendiente. Si el cliente dijo que no, lo normal es cerrarla como perdida para que deje de pedir tareas.",
    casos: [
      ["Cerrarla como perdida", "Se guarda la actividad, la oportunidad pasa a Perdida con su motivo, se cierran sus tareas pendientes y no se crean más. Sale del embudo y del pronóstico."],
      ["Volver a intentar más adelante", "Si marca esa casilla y una fecha (por ejemplo en 3 o 6 meses), ese día aparece sola la tarea «Reactivar» con el contexto. Es la forma de dejarla «en nutrición» sin inflar el embudo."],
      ["Seguir intentando", "La oportunidad sigue abierta y debe agendar el próximo paso, por ejemplo buscar a otra persona de la entidad que sí decida."],
    ],
    consejo: "Si quien dijo que no es el gerente, ciérrela como perdida y ponga fecha para volver a intentar cuando cambie el presupuesto o la gerencia.",
  },

  // ── Tesorería ──────────────────────────────────────────────────────────────
  "tesoreria.saldo_inicial": {
    titulo: "Saldo inicial",
    que: "Lo que tenía la cuenta el día que empieza a llevarla en el sistema. Desde esa fecha, el saldo es este valor más los ingresos y menos los egresos que registre.",
    casos: [["Si lo cambia", "Cambia el saldo de hoy y el de todos los meses. Cuando la cuenta ya tiene un mes conciliado, no se puede cambiar."]],
    consejo: "Tome el saldo del extracto del último día del mes anterior y ponga como fecha el primer día de este mes.",
  },
  "tesoreria.retencion": {
    titulo: "Retención descontada",
    que: "Lo que el cliente le descontó al pagar (retención en la fuente, ReteICA). No entra a la cuenta, pero sí abona la factura.",
    casos: [
      ["Si la registra", "La factura queda pagada aunque haya entrado menos plata, y el certificado de retención le sirve para su declaración de renta."],
      ["Si no la registra", "La factura queda con un saldo por cobrar que el cliente ya no va a pagar."],
    ],
    consejo: "Pida al cliente el certificado de retención y guárdelo con su contador.",
  },
  "tesoreria.conciliar": {
    titulo: "Conciliar un mes",
    que: "Comparar lo registrado en el sistema con el extracto del banco o de Nequi. Marque cada movimiento que aparece en el extracto y escriba el saldo final del extracto.",
    casos: [
      ["Si cuadra", "Puede cerrar el mes: sus movimientos ya no se pueden cambiar ni borrar."],
      ["Si no cuadra", "Falta registrar algo o hay un valor distinto. Los movimientos sin marcar (por ejemplo, un pago que el banco aplicó al mes siguiente) se marcan en el mes en que salgan en el extracto."],
    ],
    consejo: "Concilie cada mes apenas llegue el extracto, en orden.",
  },
  "tesoreria.flujo": {
    titulo: "Proyección del flujo de caja",
    que: "Una estimación de cuánta plata tendrá los próximos meses.",
    casos: [
      ["Ingresos esperados", "Este mes: lo que le deben las facturas emitidas. Meses siguientes: la mensualidad (con IVA) de los contratos activos dentro de su vigencia."],
      ["Egresos esperados", "El promedio de lo que ha gastado los últimos tres meses, sin contar traslados entre sus cuentas."],
    ],
    consejo: "Es una guía, no una promesa: revísela cada mes y compárela con lo que pasó.",
  },

  // ── REPS: depuración ───────────────────────────────────────────────────────
  "reps.calidad": {
    titulo: "Informe de calidad de la carga",
    que: "Cuenta lo que trae el archivo del REPS y lo que se deja fuera, antes de guardar. Lo guardado es solo una copia: nada entra al CRM hasta que alguien lo elige o lo aprueba en el agente.",
    casos: [
      ["Se deja fuera", "Profesionales independientes, transporte, objeto social diferente, cerrados, filas sin código y códigos repetidos."],
      ["Aviso", "Sin NIT, sin municipio, sin camas o sin gerente: se guardan, pero conviene revisarlos al prospectar."],
    ],
    consejo: "Si el número de «Quedan para guardar» se ve muy bajo, revise que descargó el archivo de Prestadores completo.",
  },
  "reps.con_camas": {
    titulo: "Solo con camas",
    que: "Muestra solo prestadores que tienen camas en la capacidad instalada, es decir, clínicas y hospitales.",
    casos: [
      [MARCA, "Deja fuera consultorios, laboratorios, odontología y demás IPS ambulatorias. En Bogotá, de 1.552 IPS solo unas 85 tienen camas."],
      [NO_MARCA, "Salen todas las IPS, también las que no tienen camas o de las que no se cargó la capacidad."],
    ],
    consejo: "Necesita haber cargado el archivo de Capacidad instalada; sin él nadie tiene camas.",
  },
  "reps.mismo_nit": {
    titulo: "Mismo NIT con varios códigos",
    que: "Una misma empresa puede tener varios códigos de habilitación. Aquí sale una sola vez, con el código de más camas, y las camas suman todo el NIT.",
    casos: [["Al crear", "Se crea una sola entidad. Pase el mouse sobre el aviso para ver los otros códigos."]],
  },
  "reps.parecida": {
    titulo: "Posible duplicado",
    que: "En el mismo municipio ya hay una entidad del CRM con un nombre muy parecido (sin tildes, mayúsculas, «S.A.S.», «ESE» ni «Clínica»). Suele pasar con entidades cargadas a mano sin NIT.",
    casos: [
      ["Si es la misma", "No la cree: abra la entidad y use Entidades › REPS › Completar para vincularla y llenar sus datos."],
      ["Si es otra", "Márquela a mano y créela. «Marcar todos» no la incluye."],
    ],
  },
  "reps.excluir": {
    titulo: "Excluir prestadores",
    que: "Saca de la lista a prestadores que no le sirven (consultorios, cerrados, que no son su cliente) para que no vuelvan a salir aunque se cargue el REPS otra vez.",
    casos: [
      ["Alcance", "Se excluye también todo su NIT, y el agente comercial deja de proponerlos."],
      ["Restaurar", "Quien carga el REPS puede restaurarlos desde la lista de excluidos. Todo queda en la auditoría."],
    ],
    consejo: "Escriba un motivo claro: le sirve a quien revise la lista después.",
  },
  // ── Seguridad › Acceso ─────────────────────────────────────────────────────
  "acceso.inactividad": {
    titulo: "Cerrar la sesión por inactividad",
    que: "Si nadie mueve el mouse, escribe ni toca la pantalla durante el tiempo elegido, el sistema cierra la sesión solo. Protege la información cuando alguien deja el computador abierto.",
    casos: [
      [ENCIENDE, "Antes de cerrar aparece un aviso con cuenta regresiva y el botón «Seguir trabajando». Si el computador estuvo apagado o el navegador cerrado más tiempo del permitido, al volver hay que ingresar de nuevo."],
      [APAGA, "La sesión queda abierta hasta que la persona pulse «Salir»."],
      ["Varias pestañas", "Trabajar en una pestaña mantiene abiertas las demás del mismo navegador."],
    ],
    consejo: "30 minutos es un buen equilibrio. Para equipos compartidos, use 10 o 15.",
  },
  "acceso.aviso": {
    titulo: "Minutos de aviso",
    que: "Cuánto tiempo antes del cierre aparece la cuenta regresiva.",
    casos: [
      [SUBE, "Hay más margen para volver al computador y pulsar «Seguir trabajando»."],
      [BAJA, "El aviso interrumpe menos, pero da menos tiempo para reaccionar."],
    ],
  },
  "acceso.codigo": {
    titulo: "Código del celular",
    que: "Un segundo paso al ingresar: después de la contraseña se escribe un código de 6 números que genera una app gratuita del celular (Google Authenticator, Microsoft Authenticator o Authy). Cambia cada 30 segundos.",
    casos: [
      ["Rol marcado", "Esas personas no pueden ver ni cambiar nada sin el código; la regla la cumple la base de datos, no solo la pantalla. La primera vez lo activan escaneando un código QR."],
      ["Rol sin marcar", "Ingresan solo con contraseña. Si alguien activa su código por su cuenta, igual se le pide."],
    ],
    consejo: "Exíjalo al administrador y al gerente comercial: son quienes ven y cambian todo.",
  },
  "acceso.registro": {
    titulo: "Registro de descargas y consultas",
    que: "Guarda quién descargó un archivo (de cualquier lista o informe, con cuántas filas) y quién abrió la ficha de una entidad u oportunidad. Lo ve solo el administrador en Seguridad › Auditoría › Descargas y consultas.",
    casos: [
      [ENCIENDE, "Cada descarga y cada ficha abierta queda registrada (la misma ficha cuenta una vez cada 10 minutos). Nadie puede borrar el registro."],
      [APAGA, "No se registra nada nuevo ni se dan alertas. Lo ya registrado se conserva."],
    ],
  },
  "acceso.alerta": {
    titulo: "Alerta por descarga masiva",
    que: "Avisa cuando una misma persona descarga o consulta mucha información en poco tiempo, que es la señal típica de alguien que se quiere llevar la base de clientes.",
    casos: [
      [SUBE, "Menos alertas: solo avisa ante descargas muy grandes."],
      [BAJA, "Más alertas: puede avisar también por trabajo normal, como exportar el embudo completo."],
      ["Qué pasa", "Queda en la Bitácora y, si lo elige, llega un correo a los administradores. No bloquea la descarga."],
    ],
    consejo: "Empiece con 500 filas o 100 fichas en una hora, y ajuste según lo que vea en el registro.",
  },
  "acceso.sesiones_max": {
    titulo: "Límite de sesiones por persona",
    que: "Cuántos equipos o navegadores puede tener abiertos cada persona al mismo tiempo.",
    casos: [
      ["Con límite", "Al ingresar en un equipo más, se cierra sola su sesión más antigua. Sirve para evitar que alguien comparta su cuenta."],
      ["Sin límite", "Cada persona puede tener abierto el CRM en el computador, el celular y otros navegadores a la vez."],
    ],
    consejo: "2 o 3 permite computador y celular sin que la cuenta se comparta.",
  },
  "acceso.entidades": {
    titulo: "Ver solo las entidades a cargo",
    que: "Decide si un rol ve todas las clínicas y hospitales del CRM o solo los que tiene a cargo. Protege la base de clientes si un vendedor se va.",
    casos: [
      [ENCIENDE, "Cada persona de ese rol ve, edita y consulta solo sus entidades y sus contactos. Las demás no aparecen en listas, búsquedas ni descargas."],
      [APAGA, "Ven todas las entidades, como hasta ahora."],
    ],
    consejo: "Antes de encenderla, revise que las entidades tengan responsable.",
  },
};
