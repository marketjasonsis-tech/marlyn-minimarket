import type { SupabaseClient } from "@supabase/supabase-js";
import { hoyISO } from "@/modulos/reportes/consultas/calculos";
import type { MovimientoAuditoria, TipoMovimientoAuditoria, UsuarioParaFiltro } from "../tipos";

// Función aparte (no inline en un componente/página) a propósito: la
// regla de lint react-hooks/purity no deja llamar Date.now()/new Date()
// directo en el cuerpo de un componente o Server Component — mismo
// motivo por el que hoyISO() (reportes/consultas/calculos.ts) tampoco
// lo hace ahí. Default de la pantalla de Auditoría: últimos 30 días.
export function hace30Dias(): string {
  return hoyISO(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000));
}

type FilaAuditoria = {
  id: string;
  fecha: string;
  usuario_id: string | null;
  tipo: MovimientoAuditoria["tipo"];
  descripcion: string;
  monto: number | string;
};

// PostgREST corta en 1000 filas solo (mismo motivo que
// traerTodasLasFilas en el resto del proyecto).
export const TAMANO_TANDA_AUDITORIA = 1000;

/** null = "Todos" en el filtro de Usuario o de Tipo. */
export type FiltrosAuditoria = {
  desde: string;
  hasta: string;
  usuarioId: string | null;
  tipo: TipoMovimientoAuditoria | null;
};

/** La última fila ya cargada: la tanda siguiente arranca después. */
export type CursorAuditoria = { fecha: string; id: string };

// Seguir desde la última fila en vez de pedir "la página N" (offset):
// con offset la base tiene que recorrer todo lo anterior en cada tanda
// y se pone más lenta a medida que se avanza (es lo que hacía caer el
// backup completo, 2026-12-10). Varios movimientos de una misma venta
// comparten la fecha exacta, por eso el desempate por id. Las fechas
// traen ":", "." y "+", reservados en los filtros de PostgREST: van
// entre comillas.
export function filtroDespuesDe(cursor: CursorAuditoria): string {
  return `fecha.lt."${cursor.fecha}",and(fecha.eq."${cursor.fecha}",id.lt."${cursor.id}")`;
}

// auditoria_movimientos ya viene filtrada a dueño-only por su propio
// where (Fase 4 de PLAN-ROLES-AUDITORIA.md). Antes traía las 1000 más
// recientes del rango y Usuario/Tipo se filtraban en el navegador sobre
// esas: con 30 días (~13.000 movimientos) cubría solo los últimos 2-3
// días, sin avisar. Ahora los filtros van en la consulta y la pantalla
// pide de a una tanda (`hayMas` dice si queda algo).
export async function listarAuditoria(
  supabase: SupabaseClient,
  filtros: FiltrosAuditoria,
  despuesDe?: CursorAuditoria,
): Promise<{ movimientos: MovimientoAuditoria[]; hayMas: boolean }> {
  let consulta = supabase
    .from("auditoria_movimientos")
    .select("id, fecha, usuario_id, tipo, descripcion, monto")
    .gte("fecha", `${filtros.desde}T00:00:00`)
    .lte("fecha", `${filtros.hasta}T23:59:59.999`);

  if (filtros.usuarioId) consulta = consulta.eq("usuario_id", filtros.usuarioId);
  if (filtros.tipo) consulta = consulta.eq("tipo", filtros.tipo);
  if (despuesDe) consulta = consulta.or(filtroDespuesDe(despuesDe));

  const { data, error } = await consulta
    .order("fecha", { ascending: false })
    .order("id", { ascending: false })
    .limit(TAMANO_TANDA_AUDITORIA);

  if (error) throw error;

  const filas = (data ?? []) as FilaAuditoria[];
  return {
    movimientos: filas.map((fila) => ({
      id: fila.id,
      fecha: fila.fecha,
      usuarioId: fila.usuario_id,
      tipo: fila.tipo,
      descripcion: fila.descripcion,
      monto: Number(fila.monto),
    })),
    hayMas: filas.length === TAMANO_TANDA_AUDITORIA,
  };
}

// Para el Excel: todo el rango con los filtros, tanda por tanda (una
// detrás de otra: cada una necesita la última fila de la anterior).
export async function listarTodaLaAuditoria(
  supabase: SupabaseClient,
  filtros: FiltrosAuditoria,
  alAvanzar?: (cantidad: number) => void,
): Promise<MovimientoAuditoria[]> {
  const todos: MovimientoAuditoria[] = [];
  let despuesDe: CursorAuditoria | undefined;

  for (;;) {
    const { movimientos, hayMas } = await listarAuditoria(supabase, filtros, despuesDe);
    todos.push(...movimientos);
    alAvanzar?.(todos.length);
    if (!hayMas) return todos;
    const ultimo = movimientos[movimientos.length - 1];
    despuesDe = { fecha: ultimo.fecha, id: ultimo.id };
  }
}

// Para el filtro "Usuario" del panel — perfiles activos e inactivos
// (un movimiento viejo puede ser de alguien ya desactivado, tiene que
// poder filtrarse igual). Alcanza con la policy de Fase 1
// (perfiles_dueño_ve_y_administra_todos), no hace falta el cliente admin.
export async function listarUsuariosParaFiltro(supabase: SupabaseClient): Promise<UsuarioParaFiltro[]> {
  const { data, error } = await supabase.from("perfiles").select("id, nombre").order("nombre", { ascending: true });

  if (error) throw error;

  return (data ?? []) as UsuarioParaFiltro[];
}
