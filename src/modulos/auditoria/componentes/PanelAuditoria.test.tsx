import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MovimientoAuditoria } from "../tipos";
import { PanelAuditoria } from "./PanelAuditoria";

const { listarAuditoria, clienteFalso } = vi.hoisted(() => ({ listarAuditoria: vi.fn(), clienteFalso: {} }));
vi.mock("@/lib/supabase/cliente", () => ({ crearClienteNavegador: () => clienteFalso }));
vi.mock("../consultas/auditoria", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../consultas/auditoria")>()),
  listarAuditoria,
}));

function movimiento(descripcion: string, fecha: string): MovimientoAuditoria {
  return { id: `id-${descripcion}`, fecha, usuarioId: null, tipo: "stock_venta", descripcion, monto: -1 };
}

const nuevo = movimiento("ARROZ", "2026-12-10T22:00:00+00:00");
const viejo = movimiento("FIDEOS", "2026-12-08T10:00:00+00:00");

function renderizar(hayMasInicial: boolean) {
  render(
    <PanelAuditoria
      movimientosIniciales={[nuevo, viejo]}
      hayMasInicial={hayMasInicial}
      usuarios={[{ id: "candela", nombre: "candela" }]}
    />,
  );
}

// Usuario y Tipo, en ese orden: los dos <select> del panel.
const selectUsuario = () => screen.getAllByRole("combobox")[0];
const selectTipo = () => screen.getAllByRole("combobox")[1];

describe("PanelAuditoria", () => {
  beforeEach(() => listarAuditoria.mockReset());

  it("con más movimientos en el rango, 'Cargar 1000 más' trae la tanda siguiente desde la última fila", async () => {
    listarAuditoria.mockResolvedValueOnce({ movimientos: [movimiento("YERBA", "2026-12-01T09:00:00+00:00")], hayMas: false });
    renderizar(true);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cargar 1000 más" })));

    expect(listarAuditoria).toHaveBeenCalledWith(
      clienteFalso,
      expect.objectContaining({ usuarioId: null, tipo: null }),
      { fecha: viejo.fecha, id: viejo.id },
    );
    expect(screen.getByText("ARROZ")).toBeTruthy();
    expect(screen.getByText("YERBA")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cargar 1000 más" })).toBeNull();
    expect(screen.getByText("Se ven todos los movimientos del rango.")).toBeTruthy();
  });

  it("elegir un Tipo vuelve a pedir la primera tanda con ese tipo y reemplaza la lista", async () => {
    listarAuditoria.mockResolvedValueOnce({ movimientos: [movimiento("RECARGO", "2026-12-09T12:00:00+00:00")], hayMas: false });
    renderizar(true);

    await act(async () => fireEvent.change(selectTipo(), { target: { value: "cta_cte_recargo" } }));

    expect(listarAuditoria).toHaveBeenCalledTimes(1);
    const [, filtros, cursor] = listarAuditoria.mock.calls[0];
    expect(filtros).toMatchObject({ usuarioId: null, tipo: "cta_cte_recargo" });
    expect(cursor).toBeUndefined();
    expect(screen.getByText("RECARGO")).toBeTruthy();
    expect(screen.queryByText("ARROZ")).toBeNull();
  });

  it("si cambia un filtro mientras carga el anterior, la respuesta vieja no pisa la nueva", async () => {
    let responderVieja!: (valor: unknown) => void;
    listarAuditoria
      .mockReturnValueOnce(new Promise((resolver) => (responderVieja = resolver)))
      .mockResolvedValueOnce({ movimientos: [movimiento("DE CANDELA", "2026-12-09T12:00:00+00:00")], hayMas: false });
    renderizar(false);

    await act(async () => fireEvent.change(selectTipo(), { target: { value: "cta_cte_recargo" } }));
    await act(async () => fireEvent.change(selectUsuario(), { target: { value: "candela" } }));
    await act(async () => responderVieja({ movimientos: [movimiento("VIEJA", "2026-12-09T12:00:00+00:00")], hayMas: false }));

    expect(screen.getByText("DE CANDELA")).toBeTruthy();
    expect(screen.queryByText("VIEJA")).toBeNull();
  });

  it("si falla 'Cargar 1000 más', quedan las filas cargadas, se ve el error y se puede reintentar", async () => {
    listarAuditoria.mockRejectedValueOnce(new Error("statement timeout"));
    renderizar(true);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cargar 1000 más" })));

    expect(screen.getByText("ARROZ")).toBeTruthy();
    expect(screen.getByText("FIDEOS")).toBeTruthy();
    expect(screen.getByText(/No se pudieron cargar más movimientos/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cargar 1000 más" })).toBeTruthy();
  });
});
