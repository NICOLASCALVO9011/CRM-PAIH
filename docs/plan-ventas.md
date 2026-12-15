# Plan estratégico de ventas (CRM › Plan anual)

Proyecta las ventas de un año mes a mes según el equipo comercial y convierte el escenario elegido en las metas
mensuales del Pronóstico. Solo lo ve quien tiene «Funciones de gerencia».

## Cómo se usa

1. **Escenario nuevo**: arranca con los usuarios activos que venden y con los promedios del embudo (histórico).
   Se pueden crear varios por año: «4 vendedores», «10 vendedores, 6 desde marzo», etc. «Copiar» duplica el abierto.
2. **Equipo y supuestos**: cada puesto tiene cuota a plena capacidad (entidades nuevas al mes), mes en que entra y
   sale, meses sin cierre (ciclo de venta) y meses de rampa. Los puestos por contratar no tienen usuario.
3. **Proyección mes a mes**: entidades nuevas, valor mensual nuevo, retiros, valor mensual recurrente (MRR) al cierre,
   facturación (mensualidades anticipadas + implementaciones), costo comercial y oportunidades que hay que abrir.
4. **Comparar escenarios**: hasta 4 lado a lado, con la curva del valor mensual.
5. **Hacer oficial y cargar metas**: el escenario queda como plan oficial del año (uno por año) y escribe en `metas`
   una meta por usuario y mes (entidades enteras y su valor). No toca meses pasados. Cuando se contrata a alguien,
   se vincula su puesto a su usuario y se vuelve a cargar.

## Cálculo

Todo está en `src/lib/planVentas.ts` (TypeScript puro, sin base de datos) para que sea igual en cualquier ambiente.
Pruebas: `npm run probar:plan`.

- Curva de arranque del mes k desde que entra: 0 durante «meses sin cierre»; luego sube en línea recta
  durante la rampa (rampa 3: 25 %, 50 %, 75 %, 100 %).
- Entidades del mes = cuota × curva. MRR(m) = MRR(m−1) × (1 − retiro) + entidades × valor mensual.
- Facturación del mes = MRR del mes (se cobra anticipado) + implementaciones.
- Costo comercial = costo mensual de cada vendedor activo + comisión sobre el valor del primer año.
- Oportunidades por abrir en m = entidades de (m + ciclo) ÷ conversión.
- Metas enteras con redondeo acumulado, para que el total del año cuadre.
- Histórico (últimos 12 meses, solo oportunidades nuevas): conversión (con 5 o más cerradas), valor mensual e
  implementación promedio, ciclo de venta, entidades ganadas por vendedor al mes.

## Base de datos

`supabase/migrations/20270405000000_plan_ventas.sql`: tabla `planes_venta` (supuestos y vendedores en JSON, un
oficial por año, nombres únicos por año), permisos con `puede_aprobar()` y auditoría. Para otra base (SQL Server)
basta una tabla equivalente con columnas JSON; el cálculo no cambia.
