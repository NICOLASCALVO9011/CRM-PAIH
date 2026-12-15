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
5. **Clientes instalados (cartera)**: cada vendedor tiene la cartera que atiende («Cargar la cartera actual» la trae
   de las oportunidades ganadas). Cada cliente renueva en su mes; lo que no renueva es baja; cada mes se le vende
   una ampliación (módulos, venta cruzada) como % del valor de la cartera. De ahí salen sus metas de renovación y
   ampliación.
6. **KPIs: plan frente a real**: mes a mes, lo real contra el plan oficial con semáforo (cumple, cerca desde 80 %,
   bajo): entidades nuevas, valor mensual nuevo, valor de la cartera, oportunidades abiertas, conversión, valor
   promedio, ciclo de venta, renovaciones, bajas y ampliaciones; y el cumplimiento de cada vendedor en el mes.
7. **Hacer oficial y cargar metas**: el escenario queda como plan oficial del año (uno por año) y escribe en `metas`
   una meta por usuario y mes (entidades enteras y su valor, más renovación y ampliación de su cartera). No toca meses pasados. Cuando se contrata a alguien,
   se vincula su puesto a su usuario y se vuelve a cargar.

## Cálculo

Todo está en `src/lib/planVentas.ts` (TypeScript puro, sin base de datos) para que sea igual en cualquier ambiente.
Pruebas: `npm run probar:plan`.

- Curva de arranque del mes k desde que entra: 0 durante «meses sin cierre»; luego sube en línea recta
  durante la rampa (rampa 3: 25 %, 50 %, 75 %, 100 %).
- Entidades del mes = cuota × curva.
- Cartera: lo que vence en m = cartera inicial × (proporción de renovaciones de ese mes); bajas = vence × (1 − renovación);
  ampliación = valor del mes anterior × ampliación mensual. Se lleva por vendedor (más un grupo «sin vendedor»).
- MRR(m) = MRR(m−1) − bajas + ampliación + entidades × valor mensual.
- Facturación del mes = MRR del mes (se cobra anticipado) + implementaciones.
- Costo comercial = costo mensual de cada vendedor activo + comisiones (nuevas y ampliaciones sobre el año, renovación
  con su propio %).
- Oportunidades por abrir en m = entidades de (m + ciclo) ÷ conversión.
- Metas enteras con redondeo acumulado, para que el total del año cuadre.
- Histórico (últimos 12 meses, solo oportunidades nuevas): conversión (con 5 o más cerradas), valor mensual e
  implementación promedio, ciclo de venta, entidades ganadas por vendedor al mes.

- Real del mes (`medirReal`): ganadas por tipo (nueva, renovación, ampliación) según la fecha en que se cerraron,
  oportunidades nuevas creadas, conversión, valor promedio y ciclo de las ganadas del mes, y la cartera al cierre.

## Base de datos

`supabase/migrations/20270410000000_plan_ventas.sql`: tabla `planes_venta` (supuestos y vendedores en JSON, un
oficial por año, nombres únicos por año), permisos con `puede_aprobar()` y auditoría. `metas` gana `renovacion_valor`
y `ampliacion_valor`. La vista `pronostico_mensual` separa dos tipos: las columnas de siempre (ganado, comprometido,
embudo…) cuentan solo **ventas nuevas**, y al final agrega la **base instalada**: `meta_renovacion`, `meta_ampliacion`,
`renovado`, `ampliado`, `renovacion_abierta`, `ampliacion_abierta` y `base_atrasadas`. El Pronóstico muestra un panel
para cada tipo. Para otra base (SQL Server)
basta una tabla equivalente con columnas JSON; el cálculo no cambia.
