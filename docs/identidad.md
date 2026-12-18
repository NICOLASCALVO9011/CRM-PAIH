# Capa de identidad del CRM

**En simple:** el CRM ya no depende del panel de Supabase para manejar usuarios. El administrador crea, edita,
desactiva, restablece contraseñas y elimina usuarios desde **Seguridad › Usuarios**. Lo que sí sigue existiendo por
detrás es un *servicio de autenticación*: el que guarda el correo y la contraseña de cada persona y le da su sesión
al entrar. Hoy ese servicio es Supabase Auth. Todo sistema serio usa uno (Microsoft Entra ID, Auth0, Keycloak…):
guardar contraseñas de forma segura no se hace a mano dentro de la base del negocio.

Para poder cambiar ese servicio más adelante sin rehacer el CRM, todo lo que habla con él quedó en pocos archivos.

## Las tres piezas

| Pieza | Dónde | Qué hace | ¿Cambia si se cambia de proveedor? |
|---|---|---|---|
| Reglas | `supabase/migrations/20270320000000_gestion_usuarios.sql` → `autorizar_gestion_usuario()` | Decide si se puede (solo administrador activo, nunca sobre sí mismo, siempre un administrador, correo único, reasignar antes de eliminar) y deja todo en la Bitácora. | No. Es PostgreSQL estándar. |
| Servidor | `functions/api/usuarios.ts` | Recibe la acción de la pantalla, pide permiso a las reglas y luego aplica el cambio en la cuenta. | Solo las dos líneas marcadas «PROVEEDOR». |
| Adaptador | `functions/_identidad/tipos.ts` (contrato) y `functions/_identidad/supabase.ts` (Supabase) | Crear, invitar, cambiar correo o contraseña, bloquear y eliminar cuentas. | Se escribe otro archivo que cumpla `tipos.ts`. |
| Página | `src/lib/identidad.ts` | Llama al servidor y cambia la contraseña propia. | Solo la función `cambiarMiClave` y el inicio de sesión (`src/pages/Login.tsx`, `src/lib/session.tsx`). |

## Cómo fluye una acción

1. El administrador pulsa, por ejemplo, **Eliminar** en la pantalla.
2. La página llama `POST /api/usuarios` con su sesión.
3. El servidor llama `autorizar_gestion_usuario('eliminar', …)` **con la sesión del administrador**: si no es
   administrador, la base lo rechaza; si sí, reasigna sus datos, le quita el acceso y lo anota en la Bitácora.
4. Solo entonces el servidor usa la clave de administración del proveedor (secreto en Cloudflare, nunca en la página)
   para borrar la cuenta.

Nombre, cargo, rol y acceso se guardan en la tabla `perfiles` del CRM (con sus reglas `proteger_perfil` y su
auditoría). El correo y la contraseña viven en el proveedor; cuando el correo cambia allá, un disparador lo copia a
`perfiles.correo`.

## Para cambiar de proveedor (por ejemplo a Microsoft Entra ID)

1. Crear `functions/_identidad/entra.ts` que cumpla `ProveedorIdentidad` de `tipos.ts`, y cambiar la línea
   «PROVEEDOR de cuentas» de `functions/api/usuarios.ts`.
2. Cambiar el inicio de sesión de la página (`Login.tsx`, `session.tsx`, `cambiarMiClave`).
3. En la base: `perfiles.id` hoy apunta a `auth.users` de Supabase y las reglas usan `auth.uid()` (el usuario de la
   sesión). En otro proveedor, `auth.uid()` se reemplaza por una función que lea el usuario del token del proveedor,
   y el disparador `crear_perfil` por una llamada del servidor al crear la cuenta.

Las reglas de negocio, la Bitácora y la Auditoría no cambian.

## Código del celular (segundo paso)

Seguridad › Acceso › Código del celular define qué roles ingresan con un código de una app autenticadora (TOTP).
La regla la cumple la base: `mi_rol()`, `es_miembro()` y `tiene_permiso()` exigen `sesion_verificada()` (migración
`20270510000000_codigo_celular.sql`). Lo propio del proveedor está en cuatro lugares:

| Pieza | Dónde | Hoy (Supabase Auth) |
|---|---|---|
| Nivel de la sesión | `nivel_sesion()` en la base | claim `aal` del token (`aal2` = verificó el código) |
| Códigos activos | `codigos_activos()` en la base | tabla `auth.mfa_factors` |
| Activar y verificar | `src/lib/codigo.ts` | `supabase.auth.mfa` (enroll, challengeAndVerify) |
| Quitar el código de alguien | `quitarCodigos()` en `functions/_identidad/supabase.ts` | API de administración `/admin/users/{id}/factors` |
