import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Producto } from "@/modulos/stock/tipos";
import { PanelVentas } from "./PanelVentas";

// Sin tokenPantalla no se abre el canal de la TV, pero el módulo igual
// importa el cliente: que nunca toque la red. Solo `rpc` (cobrar) tiene
// comportamiento, y cada test decide qué responde.
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/cliente", () => ({ crearClienteNavegador: () => ({ rpc }) }));

const jamon: Producto = {
  id: "jamon",
  nombre: "JAMON COCIDO",
  categoriaId: null,
  proveedorId: null,
  codigoBarras: null,
  codigosAdicionales: [],
  precioCosto: null,
  precioVenta: 18000,
  incluyeIva: false,
  porcentajeGanancia: null,
  stockActual: 5,
  stockMinimo: 0,
  unidad: "kg",
  activo: true,
  noComprar: false,
  noComprarMotivo: null,
  noComprarDesde: null,
};

const aceite: Producto = {
  ...jamon,
  id: "aceite",
  nombre: "ACEITE GIRASOL 900ML",
  precioVenta: 4200,
  stockActual: 10,
  unidad: "unidad",
};

describe("PanelVentas", () => {
  const selectOriginal = HTMLInputElement.prototype.select;

  beforeEach(() => {
    vi.useFakeTimers();
    window.sessionStorage.clear();
    rpc.mockReset();
    // jsdom no mueve el foco en select(), Chrome sí (verificado en
    // Chrome headless): sin esto el test no ve el salto que ve el cajero.
    HTMLInputElement.prototype.select = function (this: HTMLInputElement) {
      selectOriginal.call(this);
      this.focus();
    };
  });

  afterEach(() => {
    HTMLInputElement.prototype.select = selectOriginal;
    vi.useRealTimers();
  });

  function renderizarPanel() {
    render(
      <PanelVentas
        productos={[jamon, aceite]}
        clientes={[]}
        turnoCajaId="turno"
        usuarioId="usuario"
        tokenPantalla=""
        promociones={[]}
        onVentaConfirmada={() => {}}
      />,
    );
  }

  it("a los 2 segundos sin tipear en el buscador, selecciona todo para escribir encima", () => {
    renderizarPanel();
    const buscador = screen.getByPlaceholderText<HTMLInputElement>(/Escaneá/);

    act(() => buscador.focus());
    fireEvent.change(buscador, { target: { value: "jamon" } });
    act(() => vi.advanceTimersByTime(2000));

    expect([buscador.selectionStart, buscador.selectionEnd]).toEqual([0, "jamon".length]);
  });

  it("escribir el monto de un suelto no salta al buscador a los 2 segundos", () => {
    renderizarPanel();

    // Un suelto no tiene código: se busca por nombre y se toca en la grilla.
    fireEvent.change(screen.getByPlaceholderText(/Escaneá/), { target: { value: "jamon" } });
    fireEvent.click(screen.getByRole("button", { name: /JAMON COCIDO/ }));

    const monto = screen.getByLabelText("Monto de JAMON COCIDO");
    act(() => monto.focus());
    act(() => vi.advanceTimersByTime(2000));

    expect(document.activeElement).toBe(monto);
  });

  // Fiado duplicado #11791/#11792 (2026-12-06, 1,6 s de diferencia): la
  // venta se guardó pero la respuesta no volvió, el
  // carrito quedó con "Cobrar" habilitado y el segundo intento la
  // registró de nuevo. registrar_venta() deduplica por carrito; para eso
  // el reintento tiene que mandar el mismo id que el primer intento.
  function cargarAceite() {
    fireEvent.change(screen.getByPlaceholderText(/Escaneá/), { target: { value: "aceite" } });
    fireEvent.click(screen.getByRole("button", { name: /ACEITE GIRASOL 900ML/ }));
  }

  async function cobrar() {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Cobrar/ }));
    });
  }

  const ventaRegistrada = (numero: number) => ({
    data: [{ id: `venta-${numero}`, numero, creado_en: "2026-12-07T02:44:31Z" }],
    error: null,
  });

  it("si un cobro falla, el reintento manda el mismo carrito para que no se registre dos veces", async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { message: "TypeError: Failed to fetch" } })
      .mockResolvedValueOnce(ventaRegistrada(11791));
    renderizarPanel();
    cargarAceite();

    await cobrar();
    await cobrar();

    expect(rpc).toHaveBeenCalledTimes(2);
    const [primerIntento, reintento] = rpc.mock.calls.map(([, argumentos]) => argumentos);
    expect(primerIntento.p_carrito_id).toEqual(expect.any(String));
    expect(reintento.p_carrito_id).toBe(primerIntento.p_carrito_id);
  });

  it("después de cobrar bien, la venta siguiente es otro carrito", async () => {
    rpc.mockResolvedValueOnce(ventaRegistrada(11791)).mockResolvedValueOnce(ventaRegistrada(11792));
    renderizarPanel();

    cargarAceite();
    await cobrar();
    fireEvent.click(screen.getByRole("button", { name: "Seguir vendiendo" }));
    cargarAceite();
    await cobrar();

    expect(rpc).toHaveBeenCalledTimes(2);
    const [primera, segunda] = rpc.mock.calls.map(([, argumentos]) => argumentos);
    expect(primera.p_carrito_id).toEqual(expect.any(String));
    expect(segunda.p_carrito_id).toEqual(expect.any(String));
    expect(segunda.p_carrito_id).not.toBe(primera.p_carrito_id);
  });
});
