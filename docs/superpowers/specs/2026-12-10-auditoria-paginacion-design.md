# Auditoría: ver todos los movimientos del rango — diseño

Fecha: 2026-12-10. Encontrado al revisar el backup; aprobado por Enzo.

## Por qué

`/auditoria` trae los 1000 movimientos más recientes del rango
(`listarAuditoria`, `.limit(1000)`). Con el rango por defecto de 30 días
hay unos 13.000, así que la pantalla cubre solo los últimos 2–3 días sin
avisarlo. Los filtros de Usuario y Tipo se aplican en el navegador sobre
esas 1000, así que "los recargos de tal empleado en tal mes" (el uso
real de la pantalla) se ve incompleto, y el Excel exporta lo mismo.

## Objetivo

- Que con cualquier rango y filtros se puedan ver todos los movimientos.
- Que "Exportar Excel" baje todos los del rango con los filtros elegidos.

## Fuera de alcance

- No se toca la vista `auditoria_movimientos` ni las políticas RLS (la
  lentitud por fila es otro cambio: migración de permisos aparte).
- No se agregan índices.
- No se cambia qué tipos se muestran ni el orden (más reciente primero).

## Enfoques

1. **"Cargar 1000 más" con cursor (elegido).** Primera tanda de 1000;
   un botón trae la siguiente siguiendo desde la última fila (fecha, id),
   no por número de página: cada tanda cuesta lo mismo aunque se avance.
2. Cargar todo de una: ~13 consultas de varios segundos antes de ver
   nada, y una tabla de 13.000 filas. Descartado.
3. Páginas numeradas: necesita contar el total (otra consulta lenta) y
   saltar a una página lejana con offset es lo más caro. Descartado.

## Diseño

- `listarAuditoria(supabase, { desde, hasta, usuarioId?, tipo?, despuesDe? })`
  devuelve `{ movimientos, hayMas }`. Usuario y Tipo van en la consulta.
  Orden `fecha desc, id desc` (varios movimientos de una misma venta
  comparten `fecha` exacta, por eso el desempate por `id`). `despuesDe`
  = última fila ya cargada → `fecha < f` o (`fecha = f` e `id < i`).
  `hayMas` = la tanda vino completa (1000).
- Panel: cambiar fechas, usuario o tipo vuelve a pedir la primera tanda.
  Al pie, "Cargar 1000 más" mientras `hayMas`; si no, "Se ven todos los
  movimientos del rango". Se saca el aviso de "hasta 1000 movimientos".
- Excel: recorre todas las tandas del rango con los filtros (mismo
  cursor), mostrando cuántos lleva, y arma el archivo con todo.

## Restricciones

- Cada consulta a la vista tarda ~3 s hoy para un dueño logueado (límite
  de la base: 8 s por consulta); el cursor evita que crezca con el avance.
- Sigue siendo dueño-only por el `where` de la vista.
