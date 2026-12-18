# CRM PAIH

CRM para el equipo comercial de PAIH: entidades de salud y sus contactos, embudo de oportunidades,
control de propuestas con consecutivo, versiones y aprobación del director comercial, y tareas de
seguimiento. Integra el cotizador PAIH existente: las propuestas se arman con él y el CRM guarda el
registro en una base de datos compartida, en lugar del navegador.

- **Aplicación:** React + TypeScript (Vite).
- **Base de datos e inicio de sesión:** [Supabase](https://supabase.com) (Postgres).
- **Publicación:** Cloudflare Pages (o cualquier hosting de sitios estáticos).

## Qué hace

| Sección | Para qué sirve |
|---|---|
| **Inicio** | **Mi día**: tareas vencidas y de hoy, visitas de hoy con el gerente y su teléfono, propuestas enviadas que vencen en 7 días, oportunidades para cerrar este mes, meta del mes contra lo ganado y lo comprometido, y actividades de la semana. El director puede ver el día de cada comercial. Debajo: valor mensual en juego y ponderado, ganadas del mes, tareas, oportunidades en riesgo y propuestas por aprobar. |
| **Embudo** | Tablero por etapa: Prospecto → Primer contacto → Demo del tablero → Propuesta enviada → Negociación → Ganada / Perdida. Se arrastra o se cambia con el selector. Al marcar perdida pide el motivo, el competidor (si se fue con otro o por precio), qué pasó y una fecha para volver a intentar (sugerida según el motivo); ese día aparece la tarea «Reactivar» con el contexto. Una perdida se puede **Reactivar** como oportunidad nueva en Prospecto. Cada tarjeta muestra los días en la etapa contra el máximo recomendado y el próximo paso; se pone **amarilla** al pasar el máximo o con el próximo paso vencido y **roja** al doblarlo o sin próximo paso. Filtros por responsable, departamento y temperatura (frías, enfriándose, al día, sin próximo paso) y orden por días, valor o nombre. Columnas colapsables con conteo y valor siempre visibles, desplazamiento dentro de cada columna (25 tarjetas y «Ver más»), tarjetas compactas que se abren con «+» y una vista de **Lista** como alternativa. El navegador recuerda la vista, los filtros y las columnas colapsadas. |
| **Entidades** | Clínicas, hospitales e IPS con NIT, tipo, complejidad, sedes y camas. Contactos con su rol en la compra; uno se marca como **gerente** y la propuesta sale a su nombre y cargo. **Momento de compra**: sistema de información y versión, con qué hacen hoy sus informes, cuándo vence ese contrato y en qué mes aprueban el presupuesto; el CRM crea una tarea 60 días antes del presupuesto y 90 días antes del vencimiento. El **último contacto** se actualiza solo con cada actividad. Filtro por momento de compra en la lista. **Buscar duplicados** (director): muestra parejas con el mismo NIT o nombre casi igual en el mismo municipio y las **fusiona** sin perder contactos, oportunidades ni tareas. |
| **REPS** (en Entidades) | Usa el registro oficial de prestadores de salud del Ministerio. El administrador carga los archivos que se descargan del portal del REPS (prestadores y, si quiere, capacidad instalada y servicios; en .xlsx, .csv o el .xls del portal). **Completar mis entidades**: busca cada entidad por NIT (o por nombre parecido en su municipio) y propone camas, sedes, tipo, complejidad, municipio, NIT y gerente; solo llena lo vacío salvo que se pida reemplazar. **Prospectar**: lista las clínicas y hospitales que aún no están en el CRM por departamento, municipio, naturaleza, complejidad y camas, y los crea como prospectos con su gerente en un clic. |
| **Oportunidad** | Datos, propuestas con sus versiones, tareas y el historial con notas y actividades. **Registrar actividad** guarda una llamada, visita, correo, WhatsApp, reunión o demo con quién se habló y el resultado, y agenda el próximo paso. Botón para abrir el cotizador. **Semáforo de salud** (verde, amarillo o rojo, de 0 a 100) con las razones: sin próximo paso, días de más en la etapa, sin actividad reciente, un solo contacto, propuesta vencida o cierre pasado. Las rojas salen en Inicio como «En riesgo». **Escribir correo**: plantillas con los datos del cliente (gerente, entidad, propuesta, vigencia, firma) que se abren en el correo de cada comercial y luego se registran como actividad. **Postventa**: al ganar se agendan las tareas de implementación (bienvenida, accesos, primera versión, capacitación, satisfacción y módulos opcionales) y se calcula la renovación anual; 60 días antes se abre sola la oportunidad de renovación con aviso por correo. «Ofrecer módulos» abre una oportunidad para la «Opción de compra». |
| **Propuestas** | Control de todas las propuestas: pendientes de aprobación, aprobadas sin enviar, enviadas, aceptadas, no aceptadas y rechazadas. Al marcarla enviada se crean dos seguimientos (a los 3 y a los 10 días); si el cliente responde se cierran. Unos días antes de vencer llega un aviso y una tarea para renovarla o cerrarla. Para pasar a Propuesta, Negociación o Ganada la entidad debe tener gerente con correo y número de camas (se puede apagar en Configuración). El cotizador tiene un **descuento especial** (0–50 %). Si el director enciende la **aprobación automática**, la propuesta con tarifas vigentes y descuento dentro del límite queda aprobada al enviarla; las demás van al director. |
| **Aceptación en línea** | En una propuesta aprobada, «Enlace para que el cliente la acepte en línea» crea un enlace privado (`/propuesta/…`, sin usuario ni contraseña). El gerente ve la propuesta como en Word, la descarga o imprime, la **acepta** con su nombre y cargo (la oportunidad pasa sola a Ganada con su postventa) o deja una **pregunta** (llega como tarea y aviso al responsable). Cada día que la abre queda en el historial y el responsable recibe un aviso para llamar en ese momento. El enlace se puede cambiar por uno nuevo y la plantilla «Envío de propuesta» lo incluye con `{{enlace_propuesta}}`. |
| **Envío automático y respuesta del cliente** | Al aprobarse una propuesta (por el gerente comercial o automáticamente), el sistema le escribe al gerente de la entidad (o a quien decide o firma en el comité) con la plantilla «Envío de propuesta» y el enlace privado; queda «Enviada al cliente» con sus seguimientos. Si no puede salir (sin correo del contacto, sin remitente de dominio propio o sin dirección del sistema), el comercial recibe un aviso con el motivo. Si el cliente **acepta**, la oportunidad pasa a Ganada; si **rechaza** («No vamos a continuar», con motivo) o el comercial marca «No aceptada», pasa a Perdida con su motivo y fecha para volver a intentar. La respuesta del cliente no se frena por reglas internas de avance (datos obligatorios, calificación). Se apaga en Configuración › Reglas. Migración `20270601000000_propuesta_respuesta_cliente.sql`. |
| **Reparto de solicitudes web** | En Configuración › Reparto de solicitudes web, el gerente comercial elige a quién le llegan las entidades nuevas del formulario: siempre a la misma persona, **por turnos** (uno y uno, en el orden que defina) o **por departamento** (según la ciudad que escriben; los departamentos sin persona van por turnos). Si la entidad ya tiene oportunidad abierta o responsable, sigue con esa persona. Las personas inactivas se saltan y cada solicitud guarda por qué se asignó así. |
| **Tareas** | Vencidas, de hoy y próximas, por responsable. Al marcar hecha una tarea de una oportunidad se registra el resultado y el próximo paso. Se pueden posponer en un clic. |
| **Pronóstico** | Por mes y por comercial: meta, ganado, comprometido, mejor caso, embudo y ponderado, con una barra de avance frente a la meta. El director fija las metas. Cada oportunidad se marca Comprometido, Mejor caso, Embudo o Fuera del pronóstico (por defecto según la etapa). Incluye el resumen de por qué se pierde. |
| **Visitas** | Plan de visitas por municipio: elija departamento y municipio, vea cada entidad con su gerente, oportunidad abierta, último contacto y última visita, marque las que va a visitar y agende la gira en un paso. La agenda muestra las visitas por día (atrasadas primero); al cumplir una se registra el resultado y el próximo paso. En el celular la agenda aparece arriba. |
| **Asistente con IA** | En cada oportunidad, **Analizar oportunidad** le pide a la IA (Claude, de Anthropic) un resumen de lo que ha pasado, las señales a favor, los riesgos, el **siguiente paso** (se vuelve tarea en un clic) y un **correo** listo para revisar y abrir en el correo del comercial. **Redactar correo** escribe uno con la indicación que se le dé («agradecer la demo y proponer reunión»). El gerente comercial lo enciende, elige el modelo, fija topes de consultas y escribe lo que la IA debe saber de PAIH en **Configuración › Asistente IA**, donde también ve el consumo del mes. Quién lo usa se define con el permiso «Asistente con IA». Cada consulta queda en la Auditoría. |
| **Configuración** | Equipo y roles, prefijo del consecutivo, días de seguimiento, aprobación automática (límite de descuento y tope mensual), probabilidad por etapa (la fija o la conversión real del equipo en los últimos 24 meses), plantillas de correo, postventa (tareas de implementación y aviso de renovación), y paquetes y tarifas del cotizador. **Respuesta al formulario de contacto**: el prospecto recibe en el momento un correo a nombre del comercial que lo atiende (solo con un remitente de dominio propio verificado en Resend). |
| **Colores y logo** | En Configuración › Sistema (solo administrador): **colores** principal, de botones y de fondo, con vista previa y revisión de contraste (la base rechaza combinaciones que no se leen), y **logo** de la empresa o entidad (PNG, JPG o WEBP hasta 512 KB) que se ve en el menú, en el ingreso y en la pestaña del navegador. Cada cambio queda en Seguridad › Auditoría. Lo que ven los clientes (propuestas, cotizador, formulario) sigue con la identidad PAIH. |
| **WhatsApp** | Conversaciones con los clientes por el número de WhatsApp de PAIH: lo que escriben llega ligado a su contacto y oportunidad, con aviso al responsable; se responde con texto libre durante 24 horas y, después, con una plantilla aprobada por Meta. Desde la oportunidad, **WhatsApp** envía una plantilla con los datos del cliente. Los avisos del CRM también llegan por WhatsApp a quien lo active. Pestañas: Conversaciones, Plantillas, Avisos al equipo y Conexión con Meta. |
| **Informes** | Para el periodo y el comercial elegidos: ganadas, tasa de cierre, ciclo de venta, ticket promedio, embudo de conversión por etapa, tiempo en cada etapa frente al máximo, ganadas y actividades por comercial (con % de respuesta) y motivos de pérdida. Se exporta a Excel. **Solicitudes de la web** por campaña y fuente (enlaces con utm_source y utm_campaign), con cuántas siguen en el embudo y cuántas se ganaron. **Exportar actividades** del periodo a Excel. |

### Flujo de una propuesta

1. Desde una oportunidad se abre el cotizador con la entidad y el gerente ya llenos.
2. **Enviar a aprobación** le asigna el consecutivo (`PAIH-2026-0001`, sin saltos ni repetidos) y queda *Pendiente*.
3. El **director comercial** la aprueba o la rechaza con un comentario, con su propio usuario.
4. Solo una propuesta aprobada se descarga en Word o PDF. Al aprobarla se crea la tarea «Enviar la propuesta al gerente».
5. Al marcarla **enviada al cliente** se agenda un seguimiento a los 3 días (configurable).
6. Si se modifica, vuelve a aprobación como **nueva versión del mismo consecutivo**; el historial de versiones se conserva.
7. **Aceptada** pasa la oportunidad a *Ganada* y la entidad a *Cliente activo*.

Si una oportunidad abierta pasa 15 días sin actividad (configurable), aparece sola una tarea para retomar el contacto.

### Guía por etapa y seguimientos automáticos

Cada etapa abierta tiene una guía que el director edita en **Configuración › Guía de venta por etapa**:
un consejo para el comercial, lo que debe estar listo para avanzar (se marca en la oportunidad; el embudo
pregunta antes de avanzar si falta algo) y los seguimientos que se agendan solos al entrar en la etapa.
Los seguimientos marcados «hasta que responda» se cancelan cuando se registra una actividad en la que el
cliente respondió; al avanzar de etapa se borran los pendientes de la anterior. Viene cargada con una guía
inicial para clínicas y hospitales.

### Quiénes deciden (comité de compra)

Cada oportunidad lista a las personas de la entidad que participan en la compra, con su papel (firma,
decide, influye, evalúa lo técnico, usará los tableros), su postura (a favor, neutral, en contra) y su último
contacto. El gerente entra solo al crear la oportunidad y quien aparece en una actividad entra solo al
registrarla. El CRM alerta si hay una sola persona, si falta quién decide o si alguien está en contra, y el
embudo marca las oportunidades con menos de dos personas.

### Próximo paso obligatorio

Toda oportunidad abierta debe tener al menos una tarea pendiente. Al crear una oportunidad se pide el primer
paso; al registrar una actividad o cumplir la última tarea pendiente, el CRM no deja guardar sin agendar el
siguiente (la base de datos lo exige). Las oportunidades que quedan sin próximo paso (por ejemplo, las
importadas de Excel) aparecen en **Inicio › Sin próximo paso** y con un aviso en la oportunidad.

### Comisiones de los comerciales

Lo que un comercial gana en un mes se le paga en la liquidación del mes siguiente (pestaña **Comisiones**).
Por defecto: 5 % de la implementación más 5 % del valor del primer año (12 mensualidades) en ventas nuevas y
ampliaciones (sobre el valor que se agrega), y 2,5 % del año en renovaciones. Solo se liquida cuando el director
marca que el cliente pagó el primer mes; si paga tarde, la comisión pasa al mes siguiente al pago.
Los porcentajes, un bono opcional por cumplir la meta y la fecha desde la que se comisiona se cambian en
**Configuración › Comisiones**. Al **cerrar la liquidación** queda guardada tal como está: no cambia si después se
editan los porcentajes y ninguna oportunidad se paga dos veces. Las comisiones las ven solo el director comercial
y el administrador; los comerciales no ven la pestaña ni pueden consultarlas en la base.

### Roles

- **Comercial:** maneja entidades, oportunidades, tareas y propuestas.
- **Director comercial:** además aprueba o rechaza propuestas y cambia tarifas y reglas.
- **Administrador:** además invita, activa y desactiva usuarios y asigna roles. El primer usuario que entra queda como administrador.

La seguridad está en la base de datos (Row Level Security): solo usuarios activos del equipo leen o
escriben, las propuestas solo cambian con las funciones del flujo y solo director o administrador aprueban.

## Puesta en marcha

### 1. Crear el proyecto en Supabase

1. Cree una cuenta en [supabase.com](https://supabase.com) y un proyecto nuevo (región sugerida: `South America (São Paulo)`).
2. En **SQL Editor**, pegue y ejecute, en orden, cada archivo de [`supabase/migrations/`](supabase/migrations/):
   [`20261203000000_crm_inicial.sql`](supabase/migrations/20261203000000_crm_inicial.sql) y luego
   [`20261204000000_calidad_datos.sql`](supabase/migrations/20261204000000_calidad_datos.sql) y
   [`20261205000000_embudo_sin_retroceso.sql`](supabase/migrations/20261205000000_embudo_sin_retroceso.sql) y
   [`20261206000000_nombre_completo.sql`](supabase/migrations/20261206000000_nombre_completo.sql),
   [`20261206000100_versiones_aprobadas.sql`](supabase/migrations/20261206000100_versiones_aprobadas.sql),
   [`20261206000200_responsable_oportunidad.sql`](supabase/migrations/20261206000200_responsable_oportunidad.sql) y
   [`20261207000000_seguridad.sql`](supabase/migrations/20261207000000_seguridad.sql) y
   [`20261208000000_avisos.sql`](supabase/migrations/20261208000000_avisos.sql) y
   [`20261209000000_actividades.sql`](supabase/migrations/20261209000000_actividades.sql) y
   [`20261210000000_avisos_diarios.sql`](supabase/migrations/20261210000000_avisos_diarios.sql) y
   [`20261211000000_dias_por_etapa.sql`](supabase/migrations/20261211000000_dias_por_etapa.sql) y
   [`20261212000000_guia_etapas.sql`](supabase/migrations/20261212000000_guia_etapas.sql) y
   [`20261213000000_comite_compra.sql`](supabase/migrations/20261213000000_comite_compra.sql) y
   [`20261214000000_avisos_diagnostico.sql`](supabase/migrations/20261214000000_avisos_diagnostico.sql) y
   [`20261215000000_plan_visitas.sql`](supabase/migrations/20261215000000_plan_visitas.sql) y
   [`20261216000000_seguimiento_propuestas.sql`](supabase/migrations/20261216000000_seguimiento_propuestas.sql) y
   [`20261217000000_reactivar_perdidas.sql`](supabase/migrations/20261217000000_reactivar_perdidas.sql) y
   [`20261218000000_aprobacion_automatica.sql`](supabase/migrations/20261218000000_aprobacion_automatica.sql) y
   [`20261219000000_pronostico_metas.sql`](supabase/migrations/20261219000000_pronostico_metas.sql) y
   [`20261220000000_salud_oportunidad.sql`](supabase/migrations/20261220000000_salud_oportunidad.sql) y
   [`20261221000000_probabilidad_real.sql`](supabase/migrations/20261221000000_probabilidad_real.sql) y
   [`20261222000000_plantillas_correo.sql`](supabase/migrations/20261222000000_plantillas_correo.sql) y
   [`20261223000000_informes_ventas.sql`](supabase/migrations/20261223000000_informes_ventas.sql) y
   [`20261224000000_postventa.sql`](supabase/migrations/20261224000000_postventa.sql) y
   [`20261225000000_mi_dia.sql`](supabase/migrations/20261225000000_mi_dia.sql) y
   [`20261226000000_entidades_momentos_compra.sql`](supabase/migrations/20261226000000_entidades_momentos_compra.sql) y
   [`20261227000000_formulario_contacto.sql`](supabase/migrations/20261227000000_formulario_contacto.sql) y
   [`20261228000000_fusionar_entidades.sql`](supabase/migrations/20261228000000_fusionar_entidades.sql),
   [`20270101000000_comisiones.sql`](supabase/migrations/20270101000000_comisiones.sql),
   [`20270110000000_permisos_roles.sql`](supabase/migrations/20270110000000_permisos_roles.sql),
   [`20270115000000_reps.sql`](supabase/migrations/20270115000000_reps.sql),
   [`20270120000000_aceptacion_en_linea.sql`](supabase/migrations/20270120000000_aceptacion_en_linea.sql),
   [`20270125000000_reparto_solicitudes.sql`](supabase/migrations/20270125000000_reparto_solicitudes.sql),
   [`20270201000000_seguridad_controles.sql`](supabase/migrations/20270201000000_seguridad_controles.sql),
   [`20270205000000_auditoria.sql`](supabase/migrations/20270205000000_auditoria.sql),
   [`20270210000000_asistente_ia.sql`](supabase/migrations/20270210000000_asistente_ia.sql),
   [`20270215000000_whatsapp.sql`](supabase/migrations/20270215000000_whatsapp.sql),
   [`20270220000000_endurecer_permisos.sql`](supabase/migrations/20270220000000_endurecer_permisos.sql),
   [`20270225000000_nombre_sistema.sql`](supabase/migrations/20270225000000_nombre_sistema.sql),
   [`20270301000000_revision_seguridad.sql`](supabase/migrations/20270301000000_revision_seguridad.sql),
   [`20270305000000_invitar_usuario.sql`](supabase/migrations/20270305000000_invitar_usuario.sql),
   [`20270310000000_resumenes_automaticos.sql`](supabase/migrations/20270310000000_resumenes_automaticos.sql) y
   [`20270318000000_marca_sistema.sql`](supabase/migrations/20270318000000_marca_sistema.sql) y
   [`20270320000000_gestion_usuarios.sql`](supabase/migrations/20270320000000_gestion_usuarios.sql), y las que siguen en la carpeta, en orden de nombre.
   Cuando llegue una versión nueva con otro archivo en esa carpeta, ejecute solo el archivo nuevo, o mejor active las
   [actualizaciones automáticas de la base](#8-actualizaciones-automáticas-de-la-base) y GitHub lo hará por usted.
3. En **Authentication › Sign In / Providers**, desactive **Allow new users to sign up**. Así solo entra quien usted invite.
4. En **Authentication › URL Configuration**, ponga en *Site URL* la dirección donde publicará el CRM (por ejemplo `https://crm.paih.co`) y agregue `http://localhost:5173` en *Redirect URLs* para trabajar en su computador.
5. En **Authentication › Users › Invite user**, invítese primero a usted (quedará como administrador). Al resto del equipo
   lo crea después desde el CRM, en **Seguridad › Usuarios › Nuevo usuario** (ver [Gestión de usuarios](#gestión-de-usuarios-desde-el-crm)).
   Use siempre *Invite user*: una cuenta creada de otra forma queda inactiva hasta que un administrador la active en **Configuración**.

> El plan gratis de Supabase sirve para desarrollar, pero pausa el proyecto tras una semana sin uso. Para trabajar en serio use el plan Pro (US$25 al mes).

### Roles y permisos

Hay tres roles: **Administrador**, **Gerente comercial** y **Vendedor**. El administrador decide qué ve y qué hace cada uno en
**Seguridad › Roles y permisos** (el administrador siempre tiene todo). Por defecto el vendedor ve Inicio, Embudo, Entidades,
Visitas, Propuestas, Tareas y Pronóstico, solo de sus propias oportunidades; no ve Informes, Comisiones ni la configuración del
negocio. Las reglas se aplican también en la base de datos.

### 2. Abrirlo en su computador

Necesita [Node.js 20 o superior](https://nodejs.org) y Visual Studio Code (o Visual Studio).

```bash
git clone https://github.com/NICOLASCALVO9011/CRM-PAIH.git
cd CRM-PAIH
npm install
cp .env.example .env.local   # en Windows: copy .env.example .env.local
```

Edite `.env.local` con los datos de **Supabase › Project Settings › API**: la *Project URL* y la clave *anon public*.
Luego:

```bash
npm run dev
```

y abra <http://localhost:5173>.

### 3. Publicarlo en Cloudflare Pages

1. En [Cloudflare](https://dash.cloudflare.com) › **Workers & Pages › Create › Pages › Connect to Git**, elija este repositorio.
2. Configuración de compilación: *Framework preset* **Vite**, comando `npm run build`, carpeta de salida `dist`.
3. En **Environment variables** agregue `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` con los mismos valores del paso anterior.
4. Guarde. Cada cambio que llegue a la rama `main` se publica solo.
5. Si quiere un dominio propio (por ejemplo `crm.paih.co`), agréguelo en **Custom domains** y actualice la *Site URL* de Supabase.

### 4. Avisos por correo y formulario de contacto

El formulario público para clientes está en `https://<su-crm>/contacto` (no pide inicio de sesión; puede
enlazarlo desde su página web o compartirlo por WhatsApp). Cada solicitud crea la entidad (o usa la que ya
existe, por NIT o nombre), el contacto, una oportunidad en *Prospecto* y una tarea para responder hoy, y le
envía un correo al responsable. Los correos salen con [Resend](https://resend.com) (gratis hasta 3.000 al mes).

1. **Cuenta de Resend.** Cree la cuenta en resend.com. En **API Keys › Create API key** cree una clave con
   permiso *Sending access* y cópiela (empieza por `re_`).
   - Sin dominio propio, Resend solo deja enviar al correo con el que abrió la cuenta. Para que les llegue a
     todos los comerciales, en **Domains › Add domain** agregue su dominio (por ejemplo `paih.co`) y copie los
     registros DNS que le muestra en el panel de su dominio. Luego cambie el remitente en el CRM
     (paso 5) a algo como `CRM PAIH <avisos@paih.co>`.
2. **Guardar las claves en Supabase.** En **SQL Editor** ejecute, cambiando `re_xxx` por su clave:
   ```sql
   select vault.create_secret('re_xxx', 'resend_api_key');
   select vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'contacto_clave');
   select decrypted_secret from vault.decrypted_secrets where name = 'contacto_clave';
   ```
   La última línea le muestra la clave del formulario: cópiela para el paso 3. Las claves quedan cifradas en
   el Vault de Supabase; no las pegue en el código ni en `.env.local`.
3. **Cloudflare.** En su proyecto de Pages, **Settings › Variables and Secrets › Add**, tipo **Secret**,
   nombre `CONTACTO_CLAVE` y como valor la clave del paso anterior. Vuelva a publicar (**Deployments ›
   Retry deployment**). El formulario usa además `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`, que ya están.
4. **Revisar que el envío quedó activo.** En el CRM, **Configuración › Avisos por correo › Estado del envío**
   muestra con ✓ o ✗ qué falta (clave de Resend, extensiones, envío cada minuto) y el botón **Enviar ahora**.
   Si un aviso falla, ahí mismo aparece el error de Resend explicado. También puede revisarlo así: En **Integrations › Cron** debe aparecer `paih-avisos`
   cada minuto. Si no aparece, active **pg_cron** y **pg_net** en **Database › Extensions** y vuelva a ejecutar
   la migración `20261208000000_avisos.sql`.
5. **En el CRM, Configuración › Avisos por correo** (director o administrador): elija quién recibe las
   solicitudes de entidades nuevas, ponga la dirección del CRM para el enlace de los correos y pulse
   **Enviarme un correo de prueba**. Ahí mismo ve los últimos avisos y si alguno falló.

**Avisos de seguimiento** (sobre la misma cola, cada uno se apaga en Configuración):

| Aviso | Cuándo | A quién |
|---|---|---|
| Resumen del día | Los días y la hora que elija la gerencia (por defecto lunes a viernes, 7 a. m.) | Cada persona, solo con lo suyo: visitas y tareas de hoy, vencidas, oportunidades en riesgo y sin próximo paso, propuestas por vencer y su meta |
| Informe semanal | El día y la hora que elija la gerencia (por defecto lunes, 7 a. m.) | Solo personas con «Funciones de gerencia»: ganadas, perdidas, movimiento, pronóstico del mes y en riesgo. Sin comisiones |
| Propuesta por aprobar | Al enviarla a aprobación (o una versión nueva) | Directores y administradores, menos quien la envió |
| Propuesta aprobada o rechazada | Al revisarla | Quien la envió, con el comentario |
| Oportunidad quieta | Sin movimiento en 15 días (configurable), una vez por cada periodo quieto | Responsable y dirección |
| Propuesta sin respuesta | Enviada al cliente hace 5 días (configurable) y sigue «enviada» | Responsable |

La revisión de las 7 a. m. también crea las tareas de «Retomar contacto» aunque nadie abra el CRM. En
**Integrations › Cron** debe aparecer `paih-revision-diaria` (`0 12 * * 1-5`, que son las 7 a. m. de Colombia).

**Resúmenes automáticos** (Configuración › Resúmenes automáticos, solo «Funciones de gerencia»): encender o apagar
cada uno, la hora, los días, quiénes reciben el resumen diario (vendedores, gerentes, administradores) y quiénes reciben
el informe semanal. Botones para ver cómo se ve hoy y para enviárselo a uno mismo. Cada cambio queda en
Seguridad › Auditoría. Salen por la misma cola de avisos, así que también llegan por WhatsApp a quien lo active en
Mi perfil. En **Integrations › Cron** debe aparecer `paih-automatizaciones` (`5,20,35,50 * * * *`): cada 15 minutos
revisa si ya es la hora y envía una sola vez por día; si el servidor estuvo caído, se pone al día dentro de las 3 horas
siguientes. **En otro servidor** (otro PostgreSQL, u otro motor reescribiendo estas funciones) basta con que cualquier
programador llame `select public.procesar_automatizaciones();` cada 15 minutos: toda la lógica vive en esa función y
en `texto_resumen_diario` y `texto_informe_semanal`, sin nada propio de Supabase salvo la cola de envío.

Para cambiar la clave de Resend: `select vault.update_secret((select id from vault.secrets where name = 'resend_api_key'), 're_nueva');`

### 5. WhatsApp (avisos y conversaciones con clientes)

El CRM se conecta a WhatsApp de dos maneras (se elige en **WhatsApp › Conexión › Proveedor**): por
**[Zernio](https://zernio.com)**, que conecta la cuenta de WhatsApp Business de Meta sin crear una app de desarrollador,
o por la **WhatsApp Cloud API de Meta** directamente. Todo lo demás funciona igual con las dos:

- **Avisos al equipo:** cada aviso que llega por correo (solicitud web nueva, propuesta por aprobar, cliente que
  escribió…) también llega por WhatsApp a quien lo active en **Configuración › Mi perfil**.
- **Mensajes a clientes:** en la oportunidad, **WhatsApp** envía una plantilla aprobada por Meta al contacto (con los
  datos del cliente ya llenos) y luego abre «Registrar actividad». La primera vez pide confirmar que el contacto
  aceptó recibir WhatsApp; queda registrado quién lo confirmó y cuándo.
- **Conversaciones:** la sección **WhatsApp** muestra lo que escriben los clientes, ligado a su contacto, entidad y
  oportunidad, con aviso al responsable. Se responde con texto libre durante 24 horas desde el último mensaje del
  cliente (regla de Meta); después, solo con plantilla.
- **Permisos:** casilla «WhatsApp» en Seguridad › Roles y permisos. Sin «Ver todo el equipo», cada vendedor solo
  ve sus conversaciones. Plantillas y conexión: gerencia. Claves: solo el administrador.
- **Control:** cada mensaje queda con su autor y estado (enviado, entregado, leído o el error de Meta explicado).
  Plantillas, configuración y autorizaciones quedan en Seguridad › Auditoría; el cambio de claves, en la Bitácora.

**Costos (diciembre de 2026, Colombia).** Meta no cobra mensualidad; cobra por mensaje entregado, a la tarjeta
registrada en la cuenta. Plantilla de **utilidad** (avisos, confirmaciones, seguimiento) ≈ US$0,0008 (unos 3 pesos);
plantilla de **marketing** (presentación, ofertas) ≈ US$0,0125 (unos 50 pesos). Desde el 1 de octubre de 2026 las
respuestas dentro de las 24 horas también se cobran, a la tarifa de utilidad. Los mensajes que llegan de los clientes
son gratis. Un equipo de 5 personas con avisos diarios y unas 300 plantillas al mes a clientes gasta en total menos
de 30.000 pesos al mes. Supabase y Cloudflare no cobran nada adicional. Tarifas vigentes:
[precios de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing).

**Límite al empezar:** una cuenta nueva puede escribir primero a 250 números distintos al día; al verificar el negocio
sube a 2.000. Las respuestas dentro de las 24 horas no cuentan.

#### Con Zernio (unos 15 minutos si ya tiene la cuenta y el número)

Zernio no le suma nada a lo que cobra Meta por mensaje e incluye 10.000 mensajes salientes al mes (luego US$1 por cada
10.000); revise en su cuenta el valor del complemento *Inbox*, que es el que habilita WhatsApp.

1. **Cuenta de WhatsApp en Zernio.** Conecte o compre el número en Zernio (sirve el número de prueba). Copie el
   **accountId** de esa cuenta de WhatsApp.
2. **Clave de API.** En Zernio › **Settings › API Keys** cree una clave y cópiela.
3. **En el CRM, WhatsApp › Conexión** (administrador): Proveedor **Zernio**, pegue el accountId y **Guardar**; pegue la
   clave de API y **Guardar** (queda cifrada en el Vault). Pulse **Mostrar secreto de firma** y cópielo.
4. **Webhook en Zernio.** En Zernio › **Webhooks** › crear: URL `https://<su-crm>/api/zernio` (en el CRM está con su
   botón Copiar), eventos `message.received`, `message.delivered`, `message.read` y `message.failed`, y como
   *secret* el del paso 3. Puede usar **Send test** para ver en el CRM «Zernio ya entregó eventos».
5. **Plantillas.** Créelas en Zernio (WhatsApp › Templates) con el mismo nombre, idioma y texto que muestra el CRM en
   **WhatsApp › Plantillas**, y actívelas en el CRM cuando Meta las apruebe.
6. **Encender y probar.** Igual que el paso 12 de abajo. Con un **número de prueba**, Meta solo deja escribir a los
   números que agregó como destinatarios de prueba (hasta 5) y solo con plantillas aprobadas.

#### Con Meta directo (unos 60 minutos más la espera de aprobaciones)

1. **Número.** Consiga un celular para el CRM que **no** tenga WhatsApp instalado (una SIM prepago sirve). Debe
   poder recibir un SMS o una llamada para el código. Ese será el número de WhatsApp de PAIH.
2. **Portafolio comercial.** En [business.facebook.com](https://business.facebook.com) cree el portafolio de PAIH
   (nombre legal, sitio web, correo de la empresa). En **Configuración › Centro de seguridad** inicie la
   **verificación del negocio** con el RUT o el certificado de Cámara de Comercio (tarda de 1 a 5 días; se puede
   seguir con los pasos mientras tanto).
3. **App de Meta.** En [developers.facebook.com](https://developers.facebook.com/apps) › **Crear app** › caso de uso
   «Conectarse con clientes a través de WhatsApp», tipo **Negocio**, ligada al portafolio de PAIH.
4. **Agregar el número.** En la app › **WhatsApp › Configuración de la API** › **Agregar número de teléfono**: nombre
   para mostrar (por ejemplo «PAIH»), categoría, el número del paso 1 y el código que llega. Copie el
   **Identificador del número de teléfono** y el **Identificador de la cuenta de WhatsApp Business**.
5. **Método de pago.** En [WhatsApp Manager](https://business.facebook.com/wa/manage/home/) › **Configuración de la
   cuenta › Método de pago**, agregue una tarjeta de crédito.
6. **Token permanente.** En el portafolio › **Configuración › Usuarios › Usuarios del sistema** › **Agregar**
   (rol Administrador). Pulse **Asignar activos**: la app (control total) y la cuenta de WhatsApp (control total).
   Luego **Generar token**, elija la app, caducidad **Nunca** y los permisos `whatsapp_business_messaging` y
   `whatsapp_business_management`. Copie el token (empieza por `EAA`); Meta no lo vuelve a mostrar.
7. **Secreto de la app.** En la app › **Configuración de la app › Básica** › **Clave secreta de la app** › Mostrar.
8. **En el CRM, WhatsApp › Conexión con Meta** (administrador):
   - Pegue el identificador del número y el de la cuenta y pulse **Guardar**.
   - Pegue el **token** y el **secreto de la app**, cada uno con su **Guardar**. Quedan cifrados en el Vault de
     Supabase y no se vuelven a mostrar.
   - Pulse **Mostrar token de verificación** y cópielo.
9. **Webhook.** En la app › **WhatsApp › Configuración** › **Webhook** › Editar: en *URL de devolución de llamada*
   pegue `https://<su-crm>/api/whatsapp` (aparece en el CRM con su botón Copiar) y en *Token de verificación* el del
   paso 8. Pulse **Verificar y guardar** y luego **Administrar › messages › Suscribirse**.
10. **Plantillas.** En WhatsApp Manager › **Plantillas de mensajes**, cree las cuatro que trae el CRM (en
    **WhatsApp › Plantillas** están el nombre, la categoría y el texto exactos). Cuando Meta las apruebe, actívelas
    en el CRM.
11. **Publicar la app.** En la app › **Publicar** (modo Activo). Meta pide la dirección de la política de privacidad
    (la de su página web, la misma de la Ley 1581). Mientras la app esté en desarrollo, Meta no le entrega al CRM los
    mensajes reales de los clientes.
12. **Encender y probar.** En **Configuración › Mi perfil** escriba su celular y marque «Recibir también por
    WhatsApp…». En **WhatsApp › Conexión con Meta** encienda WhatsApp y pulse **Enviarme un mensaje de prueba**.
    Escríbale algo al número de PAIH desde su celular: debe aparecer en **Conversaciones**.

Nada de esto pide variables nuevas en Cloudflare: `/api/whatsapp` (Meta) y `/api/zernio` usan las que ya tiene y la base
comprueba la firma con el secreto guardado en el Vault. Los mensajes salen cada minuto con la tarea `paih-whatsapp` (Integrations › Cron),
igual que los correos.

### 6. Conectar Power BI (opcional)

La vista `v_embudo` resume cada oportunidad con su entidad, etapa, valor mensual y valor ponderado. Para un
tablero comercial con la paleta PAIH, conecte Power BI a la base de Supabase con el conector **PostgreSQL**
(datos en **Project Settings › Database › Connection string**). Use un usuario de solo lectura; los pasos
están en la documentación de Supabase.

### 7. Asistente con IA (opcional)

El asistente usa la API de Anthropic (los modelos Claude). La clave vive solo en Cloudflare: nunca va en el
código, en la página ni en Supabase.

1. **Supabase.** En **SQL Editor** ejecute [`20270210000000_asistente_ia.sql`](supabase/migrations/20270210000000_asistente_ia.sql).
2. **Cuenta y clave de Anthropic.** Entre a [console.anthropic.com](https://console.anthropic.com) (es distinta de claude.ai),
   cargue saldo en **Settings › Billing** (es prepago; con US$20 alcanza para unas 400 consultas) y, si quiere, ponga un tope
   mensual en **Settings › Limits**. En **Settings › API Keys › Create Key** cree una clave llamada `crm-paih` y cópiela
   (empieza por `sk-ant-`; se ve una sola vez).
3. **Cloudflare.** En su proyecto de Pages, **Settings › Variables and Secrets › Add**, tipo **Secret**, nombre
   `ANTHROPIC_API_KEY` y como valor la clave. Vuelva a publicar (**Deployments › … › Retry deployment**).
4. **CRM.** En **Configuración › Asistente IA** debe decir «La clave de Anthropic está puesta en el servidor». Encienda el
   asistente y guarde. Por defecto lo pueden usar el gerente comercial y el vendedor (se cambia en **Seguridad › Roles y permisos**).

**Costo.** Cada consulta cuesta cerca de US$0,05 con Claude Opus 5.5 (unos $200) y la mitad con Claude Sonnet 5.5.
Con el tope por defecto de 300 consultas al mes, el máximo es cerca de US$15 (unos $60.000). El consumo real se ve en
**Configuración › Asistente IA** y la factura en console.anthropic.com.

**Privacidad.** A la IA solo van los datos comerciales de la oportunidad consultada (entidad, etapa, valores, historial,
tareas, propuestas y nombre y cargo de los contactos). No se envían correos ni teléfonos de los contactos. Anthropic no
usa para entrenar lo que se envía por su API. El asistente solo funciona en el sitio publicado (no con `npm run dev`).

### 8. Actualizaciones automáticas de la base

Con esto ya no hay que pegar cada SQL en el SQL Editor: al unir un cambio a `main`, GitHub aplica en la base las
actualizaciones nuevas de [`supabase/migrations/`](supabase/migrations/), en orden, y anota cuáles quedaron aplicadas
(flujo [`.github/workflows/base-de-datos.yml`](.github/workflows/base-de-datos.yml)). El estado se ve en el CRM, en
**Configuración › Sistema › Actualizaciones de la base** (solo administrador). Se hace una sola vez, unos 10 minutos:

1. **Contraseña de la base.** En Supabase, **Project Settings › Database › Database password › Reset database password**.
   Use una contraseña larga **solo con letras y números** (sin símbolos, para que no haya que codificarla). Guárdela en su gestor de
   contraseñas. Cambiarla no afecta al CRM publicado: la página y Cloudflare usan otras claves.
2. **Cadena de conexión.** En Supabase, botón **Connect** (arriba) › pestaña **Connection String** › tipo **URI** › método
   **Session pooler**. Copie el texto, que empieza por `postgresql://postgres.xxxx:[YOUR-PASSWORD]@aws-...pooler.supabase.com:5432/postgres`,
   y cambie `[YOUR-PASSWORD]` (con los corchetes) por la contraseña del paso 1.
3. **Guardarla en GitHub.** En el repositorio: **Settings › Environments › New environment**, nombre `produccion` ›
   **Configure environment**. En **Environment secrets › Add environment secret**: nombre `SUPABASE_DB_URL`, valor la cadena del
   paso 2. GitHub la guarda cifrada y nadie la vuelve a ver, ni siquiera usted.
   En la misma pantalla del ambiente, en **Deployment branches and tags**, elija **Selected branches and tags › Add rule** y
   escriba `main`. Así solo lo que ya está unido a `main` puede tocar la base (el flujo también lo revisa por su cuenta).
4. **Anotar lo que ya ejecutó a mano.** En Supabase › **SQL Editor**, pegue y ejecute
   [`supabase/scripts/registrar_migraciones_aplicadas.sql`](supabase/scripts/registrar_migraciones_aplicadas.sql). Debe terminar con
   la lista de actualizaciones anotadas. Revisa que las tres más recientes estén de verdad en la base y, si falta alguna, la deja
   para que GitHub la aplique. No cambia datos del CRM.
5. **Probar.** En GitHub, **Actions › Base de datos › Run workflow** (deje `produccion` y marque *Solo mostrar*). En el registro del
   paso «Qué se va a aplicar» verá lo pendiente. Desde ahora, cada vez que una al `main` un cambio con un SQL nuevo, se aplica solo
   en uno o dos minutos; si algo falla, GitHub le envía un correo y la base queda como estaba antes de esa actualización.

El CRM no tiene una consola para escribir SQL a mano, a propósito: sería la puerta para dañar o extraer datos que la revisión de
seguridad cerró. Para revisar o corregir algo puntual, siga usando el SQL Editor de Supabase.

#### Gestión de usuarios desde el CRM

En **Seguridad › Usuarios** el administrador hace todo sin entrar al panel de Supabase:

- **Nuevo usuario**: con invitación por correo o con una contraseña inicial que usted le entrega (sirve si el correo no llega).
  Se eligen nombre, cargo y rol desde el principio. Al entrar por primera vez, la persona crea su propia contraseña.
- **Editar** (pestañas Datos, Acceso, Contraseña, Eliminar): nombre, cargo, correo para entrar, rol; activar o desactivar;
  enviar un enlace para restablecer la contraseña o poner una temporal; eliminar la cuenta pasando antes sus oportunidades,
  entidades y tareas pendientes a otra persona. Lo recomendado para quien se va es **desactivar**: conserva su historial.
- Nadie se desactiva, se elimina ni se cambia el rol o el correo a sí mismo, y siempre queda un administrador activo.
  Todo queda en la Bitácora y en la Auditoría (con el nombre de quien lo hizo, aunque luego se elimine su cuenta).

El inicio de sesión (correo y contraseña) lo sigue guardando un servicio de autenticación por detrás, hoy Supabase Auth.
El CRM lo administra a través de una capa propia y fácil de cambiar: ver [docs/identidad.md](docs/identidad.md).

Se configura una sola vez:

1. En Supabase, **Project Settings › API Keys**, copie la clave secreta (`service_role` o `sb_secret_…`).
2. En Cloudflare, **Workers & Pages › crm-paih › Settings › Variables and Secrets › Add**: tipo **Secret**, nombre
   `SUPABASE_SERVICE_ROLE_KEY`, valor la clave. Nunca la ponga en `.env.local` ni con prefijo `VITE_`: daría acceso total a la base.
3. Vuelva a publicar (Deployments › Retry deployment) para que la función la tome.
4. En Supabase, **Authentication › URL Configuration › Redirect URLs**, agregue la dirección del CRM (por ejemplo
   `https://crm-paih.pages.dev/**`) para que los enlaces de invitación y de restablecer contraseña vuelvan al CRM.

Con `npm run dev` las funciones de Cloudflare no corren, así que crear y editar usuarios solo funciona en el CRM publicado.

#### Llevar el CRM a otro ambiente

El proceso es el mismo para una base de pruebas o para otro servidor: cree otro ambiente en **Settings › Environments** (por ejemplo
`pruebas`) con su propio `SUPABASE_DB_URL` y corra **Actions › Base de datos › Run workflow** escribiendo ese nombre. Si la base
está vacía, el flujo aplica todas las actualizaciones en orden (no ejecute ahí `registrar_migraciones_aplicadas.sql`). La base debe ser PostgreSQL con lo que el CRM
usa de Supabase (usuarios y acceso, Vault, `pg_net`, `pg_cron`): un proyecto Supabase en otra región o cuenta, o Supabase instalado
en un servidor propio (Docker, Azure, AWS). SQL Server no sirve sin reescribir la base: las reglas de seguridad por fila, las
funciones y la auditoría están hechas para PostgreSQL. La página se publica en otro Cloudflare Pages (o cualquier hosting de
archivos estáticos) con `npm run build` y las variables de `.env.example` del ambiente nuevo.

### 9. ERP (terceros, plan de cuentas, facturación y tesorería)

Pestaña **ERP** (permisos «Terceros», «Facturación», «Tesorería» y «Contabilidad» en Seguridad › Roles y permisos):

- **Terceros:** clientes, proveedores y empleados. Los clientes vienen de Entidades sin copiarse: nombre, NIT y
  ciudad se editan en la entidad; aquí se guardan los datos para facturar. Una entidad que pasa a «Cliente»
  aparece sola.
- **Plan de cuentas:** base con la estructura del PUC para revisar con el contador y completar con subcuentas
  y auxiliares.
- **Contratos:** cuando una oportunidad pasa a «Ganada» aparece su contrato «Por revisar» con los valores de la
  propuesta aceptada. Al activarlo, el ERP prepara cada mes la factura anticipada y las cuotas de implementación.
- **Facturas:** «Emitir» muestra los datos listos para copiar en el
  [portal gratuito de la DIAN](https://micrositios.dian.gov.co/sistema-de-facturacion-electronica/facturacion-gratuita-dian/);
  después se escribe aquí el número, el CUFE y se sube el PDF. Una factura emitida no se edita: se anula con nota crédito.
- **Cartera:** lo que deben las facturas emitidas, con su edad; «Registrar pago» anota el ingreso y la retención.
- **Tesorería:** saldos de Banco de Bogotá, Nequi y caja; ingresos, egresos y traslados.
- **Conciliación:** marcar contra el extracto y cerrar el mes cuando cuadra.
- **Flujo de caja:** seis meses reales y tres estimados.
- **Emisor:** quién factura (hoy persona natural), cómo se emite (portal DIAN, cuenta de cobro o Alegra más adelante)
  y la resolución de numeración.

Detalle técnico y cómo se mantiene portable: `docs/erp.md`.

## Cotizador

El cotizador vive en [`public/cotizador/index.html`](public/cotizador/index.html). Es el mismo cotizador
PAIH, con un bloque al final («Puente con el CRM PAIH») que lo conecta con el CRM cuando se abre con
`?crm=1`. Abierto directamente sigue funcionando solo, como antes. Si se actualiza el cotizador, copie el
archivo nuevo y vuelva a pegar ese bloque antes de `</body>`.

El generador de Word (`public/cotizador/docx.umd.js`, librería [docx](https://github.com/dolanmiu/docx) 8.5.0, licencia MIT) va incluido para no depender de un CDN.

## Importar clientes desde Excel

En **Entidades → Importar desde Excel** se carga la base de clientes con la plantilla
`public/plantilla-importar-clientes.xlsx` (también se descarga desde esa pantalla).

- Hoja **Clientes**: una fila por entidad con su gerente, etapa inicial, valor estimado y próxima visita.
- Hoja **Otros contactos**: contactos adicionales de cada entidad.
- El CRM lee el archivo, muestra las filas con errores y una vista previa, y solo guarda cuando usted confirma.
- Por cada entidad crea el gerente, una oportunidad «Tableros PAIH» en la etapa indicada y, si hay fecha, una tarea de visita.
- Las entidades que ya existen (mismo nombre o NIT) se omiten, así que puede volver a subir el archivo corregido.

La plantilla se regenera con `python3 scripts/crear_plantilla.py` (requiere `openpyxl`).

### Departamentos y municipios

Departamento y municipio se eligen de la lista oficial DIVIPOLA del DANE (`src/data/divipola.json`,
1.122 municipios con su código). El CRM guarda el nombre oficial y el código DANE de 5 dígitos
(`municipio_codigo`), útil para cruzar con otros datos en Power BI. En la plantilla de Excel, la
columna Municipio muestra solo los municipios del departamento elegido. El importador acepta nombres
comunes como «Cali», «Cúcuta» o «Bogotá» y avisa cuando un municipio no es del departamento escrito.

### Otras validaciones

- No se pueden crear dos entidades con el mismo NIT (la base lo impide) ni con el mismo nombre en el mismo municipio.
- El NIT se guarda siempre como `900123456-8`; al aplicar la migración se corrigen los NIT ya guardados.
- Teléfonos de 10 dígitos (celular 3xx o fijo 60x, con o sin +57), guardados como `300 123 4567`.
- Correos con formato válido, guardados en minúsculas.

### Dígito de verificación del NIT

El NIT se escribe sin dígito de verificación; el CRM lo calcula con el algoritmo de la DIAN
(`src/lib/nit.ts`) en el formulario de entidades y en el importador, y lo guarda como `900123456-8`.
La plantilla de Excel lo calcula con una fórmula en la columna DV.

## Seguridad

- **Claves:** el sitio solo lleva la URL de Supabase y la clave pública (*anon* o *publishable*). La clave
  *service_role* o *secret* nunca va en `.env.local`, en Cloudflare ni en el código. `.env.local` no se sube a GitHub.
- **Acceso:** solo entran cuentas invitadas. Si alguien se registra por su cuenta queda inactivo y no ve nada
  hasta que un administrador lo active. Comerciales crean y editan; solo director o administrador aprueban,
  corrigen etapas y eliminan entidades u oportunidades.
  Una oportunidad solo pasa a *Ganada* con una propuesta aceptada por el cliente, y nadie aprueba su propia
  propuesta mientras haya otro director o administrador activo.
- **Formulario de contacto y avisos:** el formulario pasa por el servidor de Cloudflare
  ([`functions/api/contacto.ts`](functions/api/contacto.ts)), que agrega la clave del formulario. Sin esa clave
  la base rechaza la solicitud, y la clave solo sirve para registrar solicitudes (no da acceso a nada más).
  Hay un campo trampa para robots y un tope de 3 solicitudes por correo o teléfono al día y 30 por hora.
  La clave de Resend vive en el Vault de Supabase; la cola de avisos solo la ven director y administrador.
- **Límites:** textos, cotizaciones y tarifas tienen tope de tamaño en la base; el importador acepta hasta
  5 MB y 2.000 filas por archivo.
- **Confirmaciones:** toda confirmación o aviso sale en una ventana propia del CRM ([`src/components/Confirmar.tsx`](src/components/Confirmar.tsx)),
  nunca en las ventanas del navegador (`confirm`, `alert`, `prompt`). En acciones que borran, el botón es rojo y el foco
  queda en «Cancelar».
- **Logo:** se guarda en el almacenamiento de Supabase (carpeta `marca`, lectura pública porque se ve en el ingreso).
  Solo el administrador sube, cambia o borra; no se aceptan SVG (pueden llevar código). En otro ambiente basta
  cambiar [`src/lib/marca.ts`](src/lib/marca.ts), el único archivo que usa ese almacenamiento.
- **Encabezados:** [`public/_headers`](public/_headers) le pide a Cloudflare bloquear código de terceros (CSP),
  que el sitio se abra dentro de otro sitio y que los buscadores lo indexen.

## Pruebas de la base de datos

Las reglas y el flujo de propuestas se prueban en un Postgres local (nunca contra la base real):

```bash
bash scripts/probar-base.sh
```

El script crea la base vacía `crmtest`, aplica todas las migraciones en orden con las imitaciones de Supabase y corre todas
las pruebas; la lista de archivos está en [`scripts/probar-base.sh`](scripts/probar-base.sh) y una migración nueva debe
agregarse ahí (si se olvida, el script lo dice). GitHub corre lo mismo, más la compilación y el lint, en cada cambio
(flujo [`.github/workflows/pruebas.yml`](.github/workflows/pruebas.yml)).



Debe terminar con `PRUEBAS OK`, `SEGURIDAD OK`, `AVISOS OK`, `ACTIVIDADES OK`, `AVISOS DIARIOS OK`, `DIAS POR ETAPA OK`, `GUIA OK`, `COMITE OK`, `DIAGNOSTICO OK`, `VISITAS OK`, `SEGUIMIENTO PROPUESTAS OK`, `PERDIDAS OK`, `APROBACION AUTOMATICA OK`, `PRONOSTICO OK`, `SALUD OK`, `PROBABILIDAD OK`, `PLANTILLAS OK`, `INFORMES OK`, `POSTVENTA OK`, `MI DIA OK`, `MOMENTOS OK`, `FORMULARIO OK`, `FUSION OK`, `COMISIONES OK`, `PERMISOS OK`, `REPS OK`, `ACEPTACION OK`, `REPARTO OK`, `SEGURIDAD CONTROLES OK`, `AUDITORIA OK`, `ASISTENTE OK`, `WHATSAPP OK`, `ENDURECER PERMISOS OK`, `NOMBRE SISTEMA OK`, `REVISION SEGURIDAD OK`, `INVITAR OK`, `RESUMENES AUTOMATICOS OK`, `MARCA SISTEMA OK` y `PLAN VENTAS OK` (más `npm run probar:plan` para el cálculo del plan anual, ver [docs/plan-ventas.md](docs/plan-ventas.md)). `endurecer_permisos.sql` revisa que no haya procedimientos almacenados, que toda función SECURITY DEFINER fije search_path, que no haya SQL dinámico nuevo y que el visitante anónimo solo pueda llamar las 7 funciones públicas (formulario, propuesta en línea y webhooks de WhatsApp): una función nueva debe cerrarse con `revoke execute ... from public, anon`. `avisos.sql` prueba el formulario de contacto
(sin clave no entra nada, entidad nueva o existente, freno contra abuso) y el envío de correos con una imitación
de Resend; `stub_avisos.sql` imita pg_net y el Vault. `seguridad.sql` intenta abusos por la API (registrarse sin
invitación, borrar oportunidades siendo comercial, textos gigantes, tarifas con código) y comprueba que la base los rechaza. `stub_supabase.sql` imita lo mínimo de Supabase (usuarios y roles) y no se usa en producción.

## Estructura

```
src/
  pages/        Inicio, Embudo, Entidades, Entidad, Oportunidad, Propuestas, Tareas, Cotizar, Configuracion, Login, Contacto (público)
  components/   formularios, lista de tareas, acciones de propuesta, piezas de interfaz
  lib/          cliente de Supabase, sesión y roles, tipos, formatos y etapas
public/cotizador/   cotizador PAIH con el puente al CRM
functions/api/      servidor de Cloudflare: recibe el formulario de contacto, los webhooks de WhatsApp (Meta y Zernio) y habla con la IA (asistente.ts)
supabase/           migración SQL y pruebas
```
