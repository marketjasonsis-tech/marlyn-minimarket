"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { crearClienteNavegador } from "@/lib/supabase/cliente";
import { useEsDueño } from "@/lib/supabase/PerfilContext";
import { eliminarCliente } from "../consultas/eliminarCliente";
import type { Cliente } from "../tipos";

// Dueño-only, igual que BotonEliminarProveedor.tsx. A diferencia de
// ese, pide confirmación: un cliente con deuda desaparece de la lista
// de fiados (el historial de ventas queda).
export function BotonEliminarCliente({ cliente }: { cliente: Cliente }) {
  const esDueño = useEsDueño();
  const router = useRouter();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!esDueño) return null;

  async function eliminar() {
    const aviso =
      cliente.saldoCuentaCorriente > 0
        ? `¿Eliminar a ${cliente.nombre}? Todavía debe plata y dejará de aparecer en la lista de fiados.`
        : `¿Eliminar a ${cliente.nombre}?`;
    if (!window.confirm(aviso)) return;

    setError(null);
    setOcupado(true);
    const resultado = await eliminarCliente(crearClienteNavegador(), cliente.id);
    setOcupado(false);

    if (resultado === "error") {
      setError("No se pudo eliminar. Probá de nuevo.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={eliminar}
        disabled={ocupado}
        className="text-xs text-texto-suave underline decoration-dotted underline-offset-2 hover:text-alerta disabled:opacity-50"
      >
        Eliminar
      </button>
      {error && <p className="max-w-[170px] text-right text-[10px] text-alerta">{error}</p>}
    </div>
  );
}
