# ERP de PAIH

El ERP vive en el mismo sistema del CRM: mismos usuarios, roles, permisos y auditoría. Roadmap completo en el
documento «Roadmap ERP y agente de recursos PAIH».

## Fase 0: bases comunes (migración 20270325000000_erp_bases.sql)

### Terceros, sin duplicar la base de clientes

- La base de clientes sigue siendo la tabla `entidades` del CRM. Un cliente del CRM **no se copia** al ERP:
  la fila de `terceros` guarda solo `entidad_id` y los datos que el CRM no tiene (tipo de persona, IVA,
  responsabilidades del RUT, correo de facturación, dirección, teléfono).
- Nombre, NIT con su DV, ciudad y departamento se leen siempre de la entidad. Una regla de la base
  (`terceros_sin_duplicar`) impide escribirlos en un tercero vinculado.
- Cuando una entidad pasa a «cliente» se crea sola su ficha (disparador `tercero_desde_entidad`). También se
  puede vincular a mano cualquier entidad (ERP › Terceros › Vincular entidad del CRM).
- Proveedores, empleados y clientes que no son clínicas son terceros «propios», con su nombre y documento.
  No se puede crear un tercero propio con un NIT que ya es entidad del CRM.
- La vista `terceros_lista` une los dos casos con las mismas columnas. Las pantallas e informes leen de ella.

### Plan de cuentas

- `cuentas_contables` sigue la estructura del PUC: clase (1 dígito), grupo (2), cuenta (4), subcuenta (6),
  auxiliar (8 a 12, en pares). El padre se calcula del código y debe existir.
- La naturaleza se hereda de la clase (1, 5, 6, 7 y 8 débito; 2, 3, 4 y 9 crédito) y se puede cambiar para
  cuentas correctoras (depreciación, provisiones, devoluciones).
- Solo subcuentas y auxiliares sin hijas activas reciben movimientos (`cuentas_lista.recibe_movimientos`).
- Una cuenta con hijas no se borra ni se desactiva mientras sus hijas estén activas. El código no se cambia.
- La base sembrada es de referencia. El contador la revisa y crea las subcuentas y auxiliares que falten.

### Permisos

- `terceros`: ver y editar terceros. `contabilidad`: plan de cuentas (y ver terceros).
- Por defecto el gerente comercial los tiene y el vendedor no. Borrar exige además el permiso «Eliminar».

## Fase 1: facturación (migración 20270330000000_erp_facturacion.sql)

- **erp_emisor** (una sola fila): persona natural o empresa, documento, IVA, resolución de numeración DIAN,
  `modo_emision` (`dian_gratuita` | `cuenta_cobro` | `alegra`), día de facturación y días para pagar. Pasar a
  empresa o a Alegra es cambiar esta fila; las facturas emitidas guardan su propio prefijo y número.
- **contratos**: un contrato por oportunidad ganada (`contrato_desde_oportunidad` lo crea en borrador desde la
  propuesta aprobada, prefiriendo la aceptada). Activo exige fecha de inicio (primer día del mes) y valor.
- **facturas** + **factura_items**: los totales los recalcula la base desde las líneas. `proteger_factura` vuelve
  inmutable una factura emitida (salvo PDF y notas), valida el número contra el rango de la resolución y numera
  sola las cuentas de cobro. Anular exige motivo y, si es factura, la nota crédito hecha en la DIAN.
- **generar_facturas(mes)**: mensualidad anticipada dentro de la vigencia y cuotas de implementación (la última
  absorbe el redondeo), sin duplicar (índice único por contrato, concepto, periodo y cuota).
  `generar_facturas_programadas` la corre cada día (pg_cron `paih-facturacion`) y respeta el día de facturación.
- PDF en el bucket privado `facturas` (solo PDF, 5 MB, sin borrar).
- Mismos cálculos en `src/lib/erp/facturacion.ts`. Pruebas: `supabase/tests/erp_facturacion.sql`.
- Permiso nuevo `facturacion`.

## Portabilidad

La lógica está en SQL estándar con funciones pequeñas (`nivel_cuenta`, `padre_cuenta`, `naturaleza_clase`,
`dv_nit`) y la misma lógica en TypeScript (`src/lib/erp/puc.ts`, `src/lib/erp/terceros.ts`, `src/lib/nit.ts`).
Para llevarlo a SQL Server: las tablas y vistas se traducen casi igual; las reglas RLS se reemplazan por la
capa de servicios del nuevo ambiente con los mismos permisos; los disparadores son cortos y están comentados.
