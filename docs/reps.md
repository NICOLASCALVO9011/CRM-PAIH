# REPS: cargar y depurar antes de crear entidades

El archivo del REPS **nunca entra directo al CRM**. Se guarda como copia en `reps_prestadores` y al CRM solo
pasa lo que alguien elige en *Entidades › REPS › Prospectar* o aprueba en la bandeja del agente comercial.

## Al cargar (navegador, `src/lib/reps.ts`)

- Deja fuera profesionales independientes, transporte especial y objeto social diferente («Solo instituciones»).
- Deja fuera cerrados, inactivos o no habilitados, filas sin código o sin nombre, y códigos repetidos.
- No guarda correos mal escritos. Recupera el cero inicial del código que Excel quita.
- El portal trae «gerente» vacío: se usa el representante legal.
- Muestra un **informe de calidad** antes de guardar y lo guarda (solo conteos) en `reps_cargas`.

Con el archivo real de Bogotá (dic-2026): 14.004 filas → 1.552 IPS; solo 85 con camas. Las demás son
consultorios, laboratorios u odontología, por eso «Solo con camas» viene marcado al prospectar.

## Al prospectar (`reps_prospectos_depurados`, migración 20270425)

- No muestra lo que ya está en el CRM (por código o NIT), lo excluido ni lo que el agente descartó.
- Un NIT con varios códigos sale una vez (el de más camas) y las camas suman todo el NIT.
- **Posible duplicado**: si en el mismo municipio hay una entidad con nombre clave igual (base de datos,
  `nombre_clave`) o muy parecido (navegador, `src/lib/similares.ts`), la fila sale en amarillo y
  «Marcar todos» no la incluye.
- **Excluir** (permiso «entidades», con motivo): no vuelven a salir aunque se cargue el REPS otra vez, y el
  agente comercial tampoco los propone. Restaurar exige «importar». Todo queda en la auditoría.
