import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  TAMANO_TANDA_AUDITORIA,
  filtroDespuesDe,
  listarAuditoria,
  listarTodaLaAuditoria,
  type FiltrosAuditoria,
} from "./auditoria";

type Llamada = { metodo: string; argumentos: unknown[] };

// Un cliente falso que anota cada método encadenado de la consulta y
// responde, en orden, una respuesta por cada `from()`.
function crearSupabaseFalso(respuestas: { data: unknown[] | null; error: unknown }[]) {
  const consultas: Llamada[][] = [];
  const supabase = {
    from(tabla: string) {
      const registro: Llamada[] = [{ metodo: "from", argumentos: [tabla] }];
      consultas.push(registro);
      const respuesta = respuestas[consultas.length - 1] ?? { data: [], error: null };
      const consulta: unknown = new Proxy(
        {},
        {
          get(_, propiedad) {
            if (propiedad === "then") {
              return (resolver: (valor: unknown) => unknown, rechazar: (motivo: unknown) => unknown) =>
                Promise.resolve(respuesta).then(resolver, rechazar);
            }
            return (...argumentos: unknown[]) => {
              registro.push({ metodo: String(propiedad), argumentos });
              return consulta;
            };
          },
        },
      );
      return consulta;
    },
  };
  return { supabase: supabase as unknown as SupabaseClient, consultas };
}

const llamadasA = (consulta: Llamada[], metodo: string) =>
  consulta.filter((llamada) => llamada.metodo === metodo).map((llamada) => llamada.argumentos);

function fila(indice: number) {
  return {
    id: `id-${String(indice).padStart(5, "0")}`,
    fecha: `2026-12-07T02:44:31.${String(indice).padStart(6, "0")}+00:00`,
    usuario_id: "caja",
    tipo: "stock_venta",
    descripcion: `Producto ${indice}`,
    monto: "-1",
  };
}

const filas = (desde: number, cantidad: number) => Array.from({ length: cantidad }, (_, i) => fila(desde + i));

const todos: FiltrosAuditoria = { desde: "2026-11-10", hasta: "2026-12-10", usuarioId: null, tipo: null };

describe("filtroDespuesDe", () => {
  it("sigue después de la última fila: fecha anterior, o la misma fecha con id menor, entre comillas", () => {
    expect(filtroDespuesDe({ fecha: "2026-12-07T02:44:31.510219+00:00", id: "9b5152c7-ad00" })).toBe(
      'fecha.lt."2026-12-07T02:44:31.510219+00:00",and(fecha.eq."2026-12-07T02:44:31.510219+00:00",id.lt."9b5152c7-ad00")',
    );
  });
});

describe("listarAuditoria", () => {
  it("sin filtros pide la primera tanda de 1000, más reciente primero y desempatando por id", async () => {
    const { supabase, consultas } = crearSupabaseFalso([{ data: [], error: null }]);

    await listarAuditoria(supabase, todos);

    const [consulta] = consultas;
    expect(TAMANO_TANDA_AUDITORIA).toBe(1000);
    expect(llamadasA(consulta, "from")).toEqual([["auditoria_movimientos"]]);
    expect(llamadasA(consulta, "gte")).toEqual([["fecha", "2026-11-10T00:00:00"]]);
    expect(llamadasA(consulta, "lte")).toEqual([["fecha", "2026-12-10T23:59:59.999"]]);
    expect(llamadasA(consulta, "eq")).toEqual([]);
    expect(llamadasA(consulta, "or")).toEqual([]);
    expect(llamadasA(consulta, "order")).toEqual([
      ["fecha", { ascending: false }],
      ["id", { ascending: false }],
    ]);
    expect(llamadasA(consulta, "limit")).toEqual([[1000]]);
  });

  it("Usuario y Tipo se filtran en la consulta, no sobre lo que ya llegó", async () => {
    const { supabase, consultas } = crearSupabaseFalso([{ data: [], error: null }]);

    await listarAuditoria(supabase, { ...todos, usuarioId: "candela", tipo: "cta_cte_recargo" });

    expect(llamadasA(consultas[0], "eq")).toEqual([
      ["usuario_id", "candela"],
      ["tipo", "cta_cte_recargo"],
    ]);
  });

  it("con cursor sigue desde la última fila cargada", async () => {
    const { supabase, consultas } = crearSupabaseFalso([{ data: [], error: null }]);
    const cursor = { fecha: "2026-12-07T02:44:31.510219+00:00", id: "9b5152c7-ad00" };

    await listarAuditoria(supabase, todos, cursor);

    expect(llamadasA(consultas[0], "or")).toEqual([[filtroDespuesDe(cursor)]]);
  });

  it("hayMas es true solo si la tanda vino completa", async () => {
    const { supabase } = crearSupabaseFalso([
      { data: filas(0, 1000), error: null },
      { data: filas(0, 999), error: null },
    ]);

    const completa = await listarAuditoria(supabase, todos);
    const incompleta = await listarAuditoria(supabase, todos);

    expect(completa.hayMas).toBe(true);
    expect(completa.movimientos).toHaveLength(1000);
    expect(completa.movimientos[0]).toEqual({
      id: "id-00000",
      fecha: "2026-12-07T02:44:31.000000+00:00",
      usuarioId: "caja",
      tipo: "stock_venta",
      descripcion: "Producto 0",
      monto: -1,
    });
    expect(incompleta.hayMas).toBe(false);
  });

  it("si la base responde con error, lo tira", async () => {
    const { supabase } = crearSupabaseFalso([{ data: null, error: { message: "canceling statement due to statement timeout" } }]);

    await expect(listarAuditoria(supabase, todos)).rejects.toMatchObject({ message: /statement timeout/ });
  });
});

describe("listarTodaLaAuditoria", () => {
  it("recorre todas las tandas siguiendo desde la última fila de cada una", async () => {
    const { supabase, consultas } = crearSupabaseFalso([
      { data: filas(0, 1000), error: null },
      { data: filas(1000, 1000), error: null },
      { data: filas(2000, 3), error: null },
    ]);
    const alAvanzar = vi.fn();

    const movimientos = await listarTodaLaAuditoria(supabase, { ...todos, tipo: "stock_venta" }, alAvanzar);

    expect(movimientos).toHaveLength(2003);
    expect(consultas).toHaveLength(3);
    expect(llamadasA(consultas[0], "or")).toEqual([]);
    expect(llamadasA(consultas[1], "or")).toEqual([[filtroDespuesDe({ fecha: fila(999).fecha, id: fila(999).id })]]);
    expect(llamadasA(consultas[2], "or")).toEqual([[filtroDespuesDe({ fecha: fila(1999).fecha, id: fila(1999).id })]]);
    expect(llamadasA(consultas[2], "eq")).toEqual([["tipo", "stock_venta"]]);
    expect(alAvanzar.mock.calls).toEqual([[1000], [2000], [2003]]);
  });

  it("si el rango entra en una tanda, hace una sola consulta", async () => {
    const { supabase, consultas } = crearSupabaseFalso([{ data: filas(0, 12), error: null }]);

    const movimientos = await listarTodaLaAuditoria(supabase, todos);

    expect(movimientos).toHaveLength(12);
    expect(consultas).toHaveLength(1);
  });
});
