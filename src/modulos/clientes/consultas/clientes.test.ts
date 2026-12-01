import { describe, expect, it } from "vitest";
import { subtotalItem, textoCantidadItem } from "./clientes";

describe("detalle de ítems de cuenta corriente", () => {
  it("muestra los productos por kilo en gramos", () => {
    expect(textoCantidadItem({ cantidad: 0.222222, unidad: "kg" })).toBe("222 g");
    expect(textoCantidadItem({ cantidad: 0.21875, unidad: "kg" })).toBe("219 g");
  });

  it("muestra los litros en ml y las unidades sin decimales de más", () => {
    expect(textoCantidadItem({ cantidad: 1.5, unidad: "litro" })).toBe("1500 ml");
    expect(textoCantidadItem({ cantidad: 2, unidad: "unidad" })).toBe("2");
  });

  it("calcula lo que se llevó en pesos", () => {
    expect(subtotalItem({ cantidad: 0.21875, precioUnitario: 16000 })).toBeCloseTo(3500);
    expect(subtotalItem({ cantidad: 0.222222, precioUnitario: 9000 })).toBeCloseTo(2000, 0);
  });
});
