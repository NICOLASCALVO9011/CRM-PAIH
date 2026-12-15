# Módulos del sistema

El sistema se organiza por módulos. La barra superior muestra los módulos y la segunda barra, el menú del módulo activo.

| Módulo | Opciones |
|---|---|
| CRM | Inicio, Embudo, Entidades, Visitas, Propuestas, Tareas, Pronóstico, Informes, Calificación, WhatsApp, Comisiones |
| ERP | Terceros (`/erp/terceros`), Contratos, Facturas, Emisor, Plan de cuentas |
| Administración | Configuración, Seguridad (solo administrador) |

- Todo se define en `src/lib/modulos.ts`. Para una opción o un módulo nuevo (por ejemplo Tesorería en el ERP o el agente comercial) se agrega ahí, con el permiso que la deja ver, y su ruta en `src/App.tsx`.
- Una opción se ve solo si el rol tiene el permiso (Seguridad › Roles y permisos). Un módulo sin opciones visibles no aparece.
- Los enlaces viejos `/erp?pestana=...` siguen funcionando.
- No depende de la base de datos: es portable a otro ambiente.
