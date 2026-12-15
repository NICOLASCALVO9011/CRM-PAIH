# Agente comercial con IA (tramo 1: prospectar)

El agente busca clínicas y hospitales en la base del REPS, los investiga en la web con IA,
los clasifica (A, B o C) y deja listo un correo de presentación personalizado. **Nada sale
solo**: una persona revisa cada prospecto en *Agente › Prospectos* y decide si lo aprueba o
lo descarta. Al aprobar, el sistema crea la entidad, el contacto, la oportunidad y una tarea
«Enviar el correo de presentación» para el responsable.

## Cómo funciona

1. **Elegir candidatos** (base de datos, sin IA): toma prestadores del REPS que cumplan los
   criterios de *Configuración del agente* (departamentos, camas, naturaleza, complejidad),
   que no estén ya en el CRM ni revisados antes. Les da un puntaje por reglas.
2. **Investigar** (IA): envía los candidatos en un lote a Claude con búsqueda web. El lote
   cuesta la mitad que una consulta normal y tarda entre minutos y unas horas.
3. **Recoger y clasificar**: cada 15 minutos el sistema revisa si el lote terminó, guarda la
   investigación y calcula la clase: 40 % puntaje por reglas + 60 % encaje según la IA.
   A = 70 o más, B = 45 o más, C = el resto.
4. **Revisar**: en la bandeja se ve lo encontrado (fuentes, señales, contacto sugerido) y el
   correo, que se puede editar. Si el correo nombra el software hospitalario del cliente
   ideal, el sistema lo marca y no deja aprobar hasta quitarlo.

Nunca se envían a la IA teléfonos ni correos de la base. Lo que la IA lee en internet se
trata como dato, no como instrucción.

## Puesta en marcha (una sola vez)

1. **Clave de la IA**: ya está en Cloudflare como `ANTHROPIC_API_KEY` (la misma del asistente).
2. **Dirección del sistema**: en *Configuración › Avisos* debe estar la URL del CRM
   (https://crm-paih.pages.dev). Sin ella el agente no puede correr solo.
3. **Clave del agente**: como administrador, en *Agente › Configuración del agente › Conexión*,
   pulse «Crear la clave del agente». Se muestra una sola vez: cópiela.
4. En Cloudflare (Workers & Pages › crm-paih › Settings › Variables and Secrets) agregue un
   **Secret** llamado `AGENTE_CLAVE` con esa clave y vuelva a desplegar.
5. Revise que el **REPS** esté cargado (lo usa también el CRM).
6. Ajuste los criterios, el perfil del cliente ideal y el software hospitalario de su cliente
   ideal (solo sirve para cuidar que no aparezca en los correos), elija el responsable y
   **encienda el agente**.
7. Pruebe con «Ejecutar ahora» y, pasado un rato, «Revisar resultados».

El cuadro *Conexión* muestra con ✓ o × cada uno de estos pasos.

## Costos

- Sonnet 5.5: cerca de US$ 0,07 por prospecto. Opus 5.5: cerca de US$ 0,11.
- El tope del mes (100 por defecto) limita el gasto: con Sonnet, hasta unos US$ 7 al mes.
- El costo real de cada corrida queda en *Agente › Corridas*.

## Permisos y control

- Permiso **«agente»** (Seguridad › Roles): ver y trabajar la bandeja. Directores lo tienen
  por defecto; comerciales no.
- La configuración la cambia solo gerencia; la clave del agente solo el administrador.
- Los cambios de configuración y las aprobaciones quedan en *Seguridad › Auditoría*; la
  creación de la clave queda en la Bitácora.

## Programación y portabilidad

Un trabajo de pg_cron (`paih-agente`, cada 15 minutos) llama `procesar_agente()`, que decide
si toca correr (día y hora configurados, una vez al día) y llama a `/api/agente` con la clave.
En otro servidor basta con llamar `procesar_agente()` cada 15 minutos, o llamar
`POST /api/agente` con el encabezado `X-Agente-Clave`.

Archivos: `supabase/migrations/20270420000000_agente_comercial.sql`,
`functions/api/agente.ts`, `functions/_agente/investigar.ts`, `src/pages/Agente.tsx`,
`src/lib/agente.ts`. Pruebas: `supabase/tests/agente_comercial.sql`.

## Lo que viene (tramo 2: seguimiento)

Enviar desde el CRM los correos aprobados, detectar respuestas y programar recordatorios.
