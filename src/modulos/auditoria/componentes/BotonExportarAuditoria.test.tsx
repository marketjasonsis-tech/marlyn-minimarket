import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FiltrosAuditoria } from "../consultas/auditoria";
import { BotonExportarAuditoria } from "./BotonExportarAuditoria";

const { listarTodaLaAuditoria, clienteFalso } = vi.hoisted(() => ({
  listarTodaLaAuditoria: vi.fn(),
  clienteFalso: {},
}));
vi.mock("@/lib/supabase/cliente", () => ({ crearClienteNavegador: () => clienteFalso }));
vi.mock("../consultas/auditoria", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../consultas/auditoria")>()),
  listarTodaLaAuditoria,
}));

const filtros: FiltrosAuditoria = { desde: "2026-11-01", hasta: "2026-11-30", usuarioId: "candela", tipo: "cta_cte_recargo" };

describe("BotonExportarAuditoria", () => {
  const crearUrlOriginal = URL.createObjectURL;
  const revocarUrlOriginal = URL.revokeObjectURL;

  beforeEach(() => {
    listarTodaLaAuditoria.mockReset();
    // jsdom no implementa descargas: alcanza con que no explote.
    URL.createObjectURL = vi.fn(() => "blob:auditoria");
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    URL.createObjectURL = crearUrlOriginal;
    URL.revokeObjectURL = revocarUrlOriginal;
  });

  it("exporta todo el rango con los filtros elegidos, no solo lo que está en pantalla", async () => {
    listarTodaLaAuditoria.mockResolvedValueOnce([
      {
        id: "1",
        fecha: "2026-11-15T12:00:00+00:00",
        usuarioId: "candela",
        tipo: "cta_cte_recargo",
        descripcion: "SEÑORA X",
        monto: 500,
      },
    ]);
    render(<BotonExportarAuditoria filtros={filtros} deshabilitado={false} nombrePorId={new Map()} />);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Exportar Excel" })));

    expect(listarTodaLaAuditoria).toHaveBeenCalledWith(clienteFalso, filtros, expect.any(Function));
    // Cargar exceljs y armar el archivo lleva más que un tick (con toda
    // la suite corriendo en paralelo, más de 1 s).
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1), { timeout: 10_000 });
    expect(screen.queryByText(/No se pudo generar el Excel/)).toBeNull();
  });

  it("mientras baja las tandas muestra cuántos movimientos lleva", async () => {
    let terminar!: (valor: unknown) => void;
    listarTodaLaAuditoria.mockImplementationOnce((_cliente, _filtros, alAvanzar: (cantidad: number) => void) => {
      alAvanzar(3000);
      return new Promise((resolver) => (terminar = resolver));
    });
    render(<BotonExportarAuditoria filtros={filtros} deshabilitado={false} nombrePorId={new Map()} />);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Exportar Excel" })));

    expect(screen.getByRole("button", { name: "Exportando… 3.000" })).toBeTruthy();
    await act(async () => terminar([]));
  });
});
