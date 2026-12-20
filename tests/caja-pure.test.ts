import { describe, expect, it } from "vitest";
import { cajaUrl, chargedMessage, orderForCashier, parseView, safeSaleId, settledMessage, tableTitle } from "@/lib/pos/caja-pure";
import { TABLE_STATE_LABEL, tableState } from "@/lib/pos/orders-pure";

// V2-22: lógica pura de la Caja simplificada.
const d = (n: number) => new Date(2026, 11, 19, 9, n);
describe("V2-22 caja-pure", () => {
  it("la vista por defecto es «cobrar»; solo «resumen» abre el resumen y cierre", () => {
    expect(parseView(undefined)).toBe("cobrar"); expect(parseView("resumen")).toBe("resumen");
    expect(parseView("RESUMEN")).toBe("cobrar"); expect(parseView("<script>")).toBe("cobrar"); expect(parseView(["resumen"])).toBe("cobrar");
  });
  it("«Mesa 1»: no se repite la palabra Mesa", () => {
    expect(tableTitle("1")).toBe("Mesa 1"); expect(tableTitle(" T2 ")).toBe("Mesa T2");
    expect(tableTitle("Mesa 3")).toBe("Mesa 3"); expect(tableTitle("mesa 4")).toBe("mesa 4"); expect(tableTitle("Mesas VIP")).toBe("Mesa Mesas VIP");
  });
  it("el estado sin cuentas abiertas es «Disponible»; con una cuenta abierta deja de serlo", () => {
    expect(TABLE_STATE_LABEL.FREE).toBe("Disponible");
    expect(tableState([])).toBe("FREE");
    expect(tableState([{ billRequested: false, orders: [] }])).toBe("OCCUPIED");
  });
  it("orden de cobro: cuenta solicitada primero, luego con cargos, luego la más antigua; no muta la entrada", () => {
    const a = { id: "a", billRequested: false, openedAt: d(5), totalCents: 0 };
    const b = { id: "b", billRequested: false, openedAt: d(10), totalCents: 500 };
    const c = { id: "c", billRequested: true, openedAt: d(30), totalCents: 100 };
    const e = { id: "e", billRequested: false, openedAt: d(1), totalCents: 900 };
    const input = [a, b, c, e];
    expect(orderForCashier(input).map((x) => x.id)).toEqual(["c", "e", "b", "a"]);
    expect(input.map((x) => x.id)).toEqual(["a", "b", "c", "e"]);
  });
  it("el aviso de cobro dice si la mesa quedó disponible o sigue ocupada", () => {
    expect(settledMessage("Mesa 1", { name: "1", openTabs: 0 })).toBe("Mesa 1 cobrada. Mesa 1 quedó Disponible.");
    expect(settledMessage("Mesa 1 · cuenta 2", { name: "1", openTabs: 1 })).toBe("Mesa 1 · cuenta 2 cobrada. Mesa 1 sigue ocupada: tiene 1 cuenta abierta.");
    expect(settledMessage("Mesa 1", { name: "1", openTabs: 3 })).toContain("tiene 3 cuentas abiertas");
    expect(settledMessage("Para llevar #1", null)).toBe("Para llevar #1 cobrada.");
    expect(chargedMessage("Ana", 2, { name: "T1", openTabs: 0 })).toBe("La cuenta pasó a Ana (2 cargos); se cobra junto con ella. Mesa T1 quedó Disponible.");
    expect(chargedMessage("Ana", 1, null)).toBe("La cuenta pasó a Ana (1 cargo); se cobra junto con ella.");
  });
  it("el id de la venta de la URL solo admite caracteres de un id", () => {
    expect(safeSaleId("c1a2b3c4d5e6f7a8b9")).toBe("c1a2b3c4d5e6f7a8b9"); expect(safeSaleId("abc")).toBeNull();
    for (const bad of ["../../etc/passwd", "a b c d e f g h", "x".repeat(65), undefined, 5, "https://x.com/aaaaaaaa"]) expect(safeSaleId(bad)).toBeNull();
  });
  it("cajaUrl arma la URL solo con lo que tiene valor y codifica los textos", () => {
    expect(cajaUrl({})).toBe("/cash-register");
    expect(cajaUrl({ mesa: "m1" })).toBe("/cash-register?mesa=m1");
    expect(cajaUrl({ vista: "resumen" })).toBe("/cash-register?vista=resumen");
    expect(cajaUrl({ ok: "Mesa 1 cobrada. Mesa 1 quedó Disponible.", venta: "s1" })).toBe("/cash-register?venta=s1&ok=Mesa+1+cobrada.+Mesa+1+qued%C3%B3+Disponible.");
    expect(cajaUrl({ mesa: null, pedido: undefined, e: "a&b=c" })).toBe("/cash-register?e=a%26b%3Dc");
  });
});
