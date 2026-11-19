import type { SupabaseClient } from "@supabase/supabase-js";

export type ResultadoEliminarCliente = "eliminado" | "marcado_eliminado" | "error";

// Mismo patrón que eliminarProducto.ts. Antes de borrar de verdad se
// mira si el cliente tiene movimientos de cuenta corriente: borrarlo
// los arrastraría por `on delete cascade` y se perdería el rastro de
// pagos sueltos. Si tiene historial, o si el delete choca con ventas
// (23503), cae a ocultarlo con `activo = false`.
export async function eliminarCliente(supabase: SupabaseClient, id: string): Promise<ResultadoEliminarCliente> {
  const { count, error: errorConteo } = await supabase
    .from("movimientos_cuenta_corriente")
    .select("id", { count: "exact", head: true })
    .eq("cliente_id", id);
  if (errorConteo) return "error";

  if (!count) {
    const { error } = await supabase.from("clientes").delete().eq("id", id);
    if (!error) return "eliminado";
    if (error.code !== "23503") return "error";
  }

  const { error: errorSoft } = await supabase.from("clientes").update({ activo: false }).eq("id", id);
  return errorSoft ? "error" : "marcado_eliminado";
}
