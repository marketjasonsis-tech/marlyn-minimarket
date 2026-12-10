# Auditoría: ver todos los movimientos del rango — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que `/auditoria` permita recorrer y exportar todos los movimientos del rango, con Usuario y Tipo filtrados en la base.

**Architecture:** `listarAuditoria` pasa a recibir filtros y un cursor (fecha, id) y devuelve `{ movimientos, hayMas }`; `listarTodaLaAuditoria` recorre todas las tandas. El panel pide la primera tanda al cambiar un filtro y agrega tandas con "Cargar 1000 más"; el Excel usa `listarTodaLaAuditoria`.

**Tech Stack:** Next.js 16 (App Router), supabase-js 2.112 (PostgREST), React 19, Vitest + Testing Library, exceljs.

**Spec:** `docs/superpowers/specs/2026-12-10-auditoria-paginacion-design.md`

## Global Constraints

- Tanda de 1000 filas (`TAMANO_TANDA_AUDITORIA = 1000`), orden `fecha desc, id desc`.
- No se tocan la vista `auditoria_movimientos`, las políticas ni índices.
- Textos de UI exactos: "Cargar 1000 más", "Cargando…", "Se ven todos los movimientos del rango.", "Exportando… N".
- Valores del cursor entre comillas dobles en el filtro `or` (las fechas traen `:` `.` `+`, reservados de PostgREST).

## Review Focus

- Varios movimientos con la misma `fecha` exacta (una venta con muchos ítems) cortados entre dos tandas: no se repiten ni se pierden → test del filtro `or` con desempate por id (Task 1).
- Cambiar un filtro mientras la tanda anterior sigue cargando: la respuesta vieja no pisa la nueva → test en el panel (Task 2).
- Falla "Cargar 1000 más": quedan las filas ya cargadas, se ve el error y el botón sigue para reintentar → test en el panel (Task 2).
- "Todos" en Usuario o Tipo no agrega filtro → test (Task 1).
- Exportar con filtros: el Excel pide todo el rango con esos filtros, no las filas en pantalla → test (Task 3).

---

### Task 1: Consulta paginada con filtros

**Files:**
- Modify: `src/modulos/auditoria/consultas/auditoria.ts`
- Test: `src/modulos/auditoria/consultas/auditoria.test.ts` (nuevo)

**Interfaces:**
- Produces:
  - `TAMANO_TANDA_AUDITORIA = 1000`
  - `type FiltrosAuditoria = { desde: string; hasta: string; usuarioId: string | null; tipo: TipoMovimientoAuditoria | null }` (null = todos)
  - `type CursorAuditoria = { fecha: string; id: string }`
  - `filtroDespuesDe(cursor: CursorAuditoria): string` → `fecha.lt."F",and(fecha.eq."F",id.lt."I")`
  - `listarAuditoria(supabase, filtros: FiltrosAuditoria, despuesDe?: CursorAuditoria): Promise<{ movimientos: MovimientoAuditoria[]; hayMas: boolean }>`
  - `listarTodaLaAuditoria(supabase, filtros: FiltrosAuditoria, alAvanzar?: (cantidad: number) => void): Promise<MovimientoAuditoria[]>`

- [ ] Tests con un query builder falso que registra llamadas: sin filtros → sin `eq` ni `or`, `order("fecha", desc)` y `order("id", desc)`, `limit(1000)`; con usuario y tipo → `eq("usuario_id")`, `eq("tipo")`; con cursor → `or(filtroDespuesDe(cursor))`; `hayMas` true con 1000 filas y false con menos; `filtroDespuesDe` exacto con una fecha `+00:00`; `listarTodaLaAuditoria` pasa la última fila de cada tanda como cursor, para cuando una tanda viene incompleta y llama `alAvanzar` con el acumulado.
- [ ] Correr: `npx vitest run src/modulos/auditoria/consultas/auditoria.test.ts` → FAIL.
- [ ] Implementar en `auditoria.ts`.
- [ ] Correr de nuevo → PASS.

### Task 2: Panel con "Cargar 1000 más"

**Files:**
- Modify: `src/modulos/auditoria/componentes/PanelAuditoria.tsx`, `src/app/(app)/auditoria/page.tsx`
- Test: `src/modulos/auditoria/componentes/PanelAuditoria.test.tsx` (nuevo)

**Interfaces:**
- Consumes: Task 1.
- Produces: `PanelAuditoria({ movimientosIniciales, hayMasInicial, usuarios })`.

- [ ] Tests (mock de `../consultas/auditoria` y del cliente): con `hayMasInicial` se ve "Cargar 1000 más" y al tocarlo llama `listarAuditoria` con los filtros y el cursor de la última fila, y agrega; con `hayMas` false se ve "Se ven todos los movimientos del rango."; elegir un Tipo llama `listarAuditoria` con ese tipo y sin cursor y reemplaza; una respuesta vieja que llega después de una nueva no pisa; si falla "Cargar 1000 más" quedan las filas y se ve el error.
- [ ] Correr → FAIL. Implementar (contador de pedido en un ref para descartar respuestas viejas; se saca el filtrado en el cliente y el aviso de "Hasta 1000"). La página pasa `hayMasInicial`.
- [ ] Correr → PASS.

### Task 3: Excel con todo el rango

**Files:**
- Modify: `src/modulos/auditoria/componentes/BotonExportarAuditoria.tsx`
- Test: `src/modulos/auditoria/componentes/BotonExportarAuditoria.test.tsx` (nuevo)

**Interfaces:**
- Consumes: `listarTodaLaAuditoria`, `FiltrosAuditoria`.
- Produces: `BotonExportarAuditoria({ filtros, deshabilitado, nombrePorId })`.

- [ ] Test: al exportar llama `listarTodaLaAuditoria` con los filtros recibidos (stub de `URL.createObjectURL`).
- [ ] Correr → FAIL. Implementar (muestra "Exportando… N" con `alAvanzar`). Correr → PASS.
- [ ] `npm run test:unit`, `npm run typecheck`, `npx eslint src/modulos/auditoria "src/app/(app)/auditoria"` limpios; probar en la app con sesión de dueño.
