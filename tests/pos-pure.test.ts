import { describe, expect, it } from "vitest";
import { AREAS, AREA_LABEL, allocateAreas, areaOfItem, isAreaKey, proportional, sumAreas, type AreaKey } from "@/lib/pos/areas";
import { DEFAULT_METHODS, differenceLabel, equalShares, legacyLines, normalizeCode, resolvePayment, validateMethod, type PaymentMethodDef } from "@/lib/pos/payments-pure";
import { NEXT, ORDER_STATUSES, canTransition, cancelNeedsAuthorization, isFinal, tableState, tabLabel, urgency, validateReason, validateTable, waitMinutes } from "@/lib/pos/orders-pure";
import { expectedCash } from "@/lib/billing/money";

const none = new Map<string, AreaKey>();

describe("áreas de caja", () => {
  it("hay siete áreas con nombre y se reconocen por clave", () => {
    expect(AREAS).toHaveLength(7);
    for (const a of AREAS) { expect(AREA_LABEL[a].length).toBeGreaterThan(2); expect(isAreaKey(a)).toBe(true); }
    expect(isAreaKey("OTRA")).toBe(false); expect(isAreaKey(null)).toBe(false);
  });
  it("cada tipo de renglón cae en su área; un producto usa su área configurada o Cafetería", () => {
    expect(areaOfItem({ kind: "BASE_RATE", totalCents: 1 }, "PLAYGROUND", none)).toBe("LUDOTECA");
    expect(areaOfItem({ kind: "EXTRA_MINUTES", totalCents: 1 }, "PLAYGROUND", none)).toBe("LUDOTECA");
    expect(areaOfItem({ kind: "PREPAID_PACKAGE", totalCents: 1 }, "PREPAID_PACKAGE", none)).toBe("MEMBRESIAS");
    expect(areaOfItem({ kind: "RESERVATION_PAYMENT", totalCents: 1 }, "RESERVATION_PAYMENT", none)).toBe("CUMPLEANOS");
    expect(areaOfItem({ kind: "MONTHLY_FEE", totalCents: 1 }, "DAYCARE_FEE", none)).toBe("GUARDERIA");
    expect(areaOfItem({ kind: "PRODUCT", productId: "p1", totalCents: 1 }, "POS", none)).toBe("CAFETERIA");
    expect(areaOfItem({ kind: "PRODUCT", productId: "p1", totalCents: 1 }, "POS", new Map([["p1", "ADICIONALES"]]))).toBe("ADICIONALES");
    expect(areaOfItem({ kind: "PRODUCT", productId: "p1", totalCents: 1 }, "POS", none, "TALLERES")).toBe("TALLERES");
    expect(areaOfItem({ kind: "PRODUCT", totalCents: 1 }, "PLAYGROUND", none)).toBe("LUDOTECA");        // cargo libre en la cuenta de una sesión
    expect(areaOfItem({ kind: "PRODUCT", totalCents: 1 }, "POS", none)).toBe("ADICIONALES");
    expect(areaOfItem({ kind: "COUPON_DISCOUNT", totalCents: -5 }, "POS", none)).toBeNull();
  });
  it("una venta de ludoteca con consumo reparte entre Ludoteca y Cafetería y suma exactamente el total", () => {
    const items = [{ kind: "BASE_RATE", totalCents: 2000 }, { kind: "EXTRA_MINUTES", totalCents: 300 }, { kind: "PRODUCT", productId: "waffle", totalCents: 1200 }, { kind: "PRODUCT", productId: "toy", totalCents: 800 }];
    const a = allocateAreas(items, "PLAYGROUND", new Map<string, AreaKey>([["toy", "ADICIONALES"]]));
    expect(Object.fromEntries(a)).toEqual({ LUDOTECA: 2300, CAFETERIA: 1200, ADICIONALES: 800 });
    expect([...a.values()].reduce((n, v) => n + v, 0)).toBe(4300);
  });
  it("el crédito de cuponera resta en Ludoteca y un descuento se reparte en proporción sin perder céntimos", () => {
    const a = allocateAreas([{ kind: "BASE_RATE", totalCents: 2000 }, { kind: "PREPAID_CREDIT", totalCents: -2000 }, { kind: "PRODUCT", productId: "x", totalCents: 500 }], "PLAYGROUND", none);
    expect(Object.fromEntries(a)).toEqual({ CAFETERIA: 500 });                                    // lo de ludoteca queda en cero y no aparece
    const d = allocateAreas([{ kind: "PRODUCT", productId: "a", totalCents: 1000 }, { kind: "PRODUCT", productId: "b", totalCents: 333 }, { kind: "COUPON_DISCOUNT", totalCents: -101 }], "POS", new Map<string, AreaKey>([["b", "TALLERES"]]));
    expect([...d.values()].reduce((n, v) => n + v, 0)).toBe(1000 + 333 - 101);
    expect(d.get("CAFETERIA")! + d.get("TALLERES")!).toBe(1232);
  });
  it("proportional no pierde ni inventa céntimos, con pesos raros y totales negativos", () => {
    for (const [total, w] of [[100, [1, 1, 1]], [-101, [1000, 333]], [7, [0, 0]], [0, [5, 5]], [1, [3, 3, 3]], [-1, [2, 1]]] as [number, number[]][]) {
      const out = proportional(total, w);
      expect(out.reduce((n, v) => n + v, 0)).toBe(total);
      expect(out).toHaveLength(w.length);
    }
    expect(proportional(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(proportional(5, [])).toEqual([]);
  });
  it("sumAreas junta ventas", () => {
    const t = sumAreas([new Map<AreaKey, number>([["LUDOTECA", 5], ["CAFETERIA", 2]]), new Map<AreaKey, number>([["LUDOTECA", 1]])]);
    expect(Object.fromEntries(t)).toEqual({ LUDOTECA: 6, CAFETERIA: 2 });
  });
});

describe("métodos de pago configurables", () => {
  const methods: PaymentMethodDef[] = [...DEFAULT_METHODS, { code: "LINK", label: "Link de pago", base: "TARJETA", requiresReference: true, isActive: true, sortOrder: 9 }, { code: "VALE", label: "Vale", base: "TRANSFERENCIA", requiresReference: false, isActive: false, sortOrder: 10 }];
  it("Yape y Plin se guardan por separado pero suman en la misma columna de caja", () => {
    const r = resolvePayment(5000, [{ code: "YAPE", amountCents: 2000 }, { code: "PLIN", amountCents: 1500 }, { code: "EFECTIVO", amountCents: null }], methods);
    expect(r.ok && r.lines.map((l) => [l.code, l.amountCents])).toEqual([["YAPE", 2000], ["PLIN", 1500], ["EFECTIVO", 1500]]);
    expect(r.ok && r.split).toEqual({ cash: 1500, yapePlin: 3500, card: 0, transfer: 0 });
  });
  it("el último medio sin importe toma el resto; uno intermedio sin importe es un error", () => {
    expect(resolvePayment(1000, [{ code: "TARJETA", amountCents: null }], methods)).toMatchObject({ ok: true, split: { card: 1000 } });
    expect(resolvePayment(1000, [{ code: "TARJETA", amountCents: null }, { code: "EFECTIVO", amountCents: 100 }], methods)).toMatchObject({ ok: false });
  });
  it("rechaza importes que no cuadran, métodos inactivos o inexistentes y demasiados medios", () => {
    expect(resolvePayment(1000, [{ code: "EFECTIVO", amountCents: 900 }], methods)).toEqual({ ok: false, error: "Falta cobrar S/ 1.00" });
    expect(resolvePayment(1000, [{ code: "EFECTIVO", amountCents: 1100 }], methods)).toEqual({ ok: false, error: "Los importes superan el total en S/ 1.00" });
    expect(resolvePayment(1000, [{ code: "VALE", amountCents: 1000 }], methods)).toMatchObject({ ok: false });
    expect(resolvePayment(1000, [{ code: "NADA", amountCents: 1000 }], methods)).toMatchObject({ ok: false });
    expect(resolvePayment(1000, [{ code: "EFECTIVO", amountCents: 0 }, { code: "YAPE", amountCents: null }], methods)).toMatchObject({ ok: false });
    expect(resolvePayment(1000, Array.from({ length: 5 }, () => ({ code: "EFECTIVO", amountCents: 200 })), methods)).toMatchObject({ ok: false });
    expect(resolvePayment(-1, [], methods)).toMatchObject({ ok: false });
    expect(resolvePayment(0, [], methods)).toMatchObject({ ok: true, lines: [] });
  });
  it("un método que exige referencia no se acepta sin número de operación", () => {
    expect(resolvePayment(1000, [{ code: "LINK", amountCents: 1000 }], methods)).toEqual({ ok: false, error: "Link de pago requiere el número de operación" });
    const ok = resolvePayment(1000, [{ code: "LINK", amountCents: 1000, reference: "  OP-123 " }], methods);
    expect(ok.ok && ok.lines[0]).toMatchObject({ reference: "OP-123", base: "TARJETA" });
  });
  it("valida y normaliza códigos y nombres", () => {
    expect(normalizeCode(" link de pago ")).toBe("LINK_DE_PAGO"); expect(normalizeCode("a")).toBeNull(); expect(normalizeCode("ñandú")).toBeNull();
    expect(validateMethod({ code: "vale", label: "  Vale  de  consumo ", base: "TARJETA" })).toEqual({ ok: true, code: "VALE", label: "Vale de consumo", base: "TARJETA" });
    expect(validateMethod({ code: "x", label: "ok", base: "TARJETA" }).ok).toBe(false);
    expect(validateMethod({ code: "xx", label: "", base: "TARJETA" }).ok).toBe(false);
    expect(validateMethod({ code: "xx", label: "ok", base: "OTRO" }).ok).toBe(false);
  });
  it("las ventas de siempre se reconstruyen por columna; el reparto en partes iguales no pierde céntimos", () => {
    expect(legacyLines({ cash: 500, yapePlin: 0, card: 300, transfer: 0 }).map((l) => [l.code, l.amountCents])).toEqual([["EFECTIVO", 500], ["TARJETA", 300]]);
    expect(equalShares(1000, 3)).toEqual([334, 333, 333]); expect(equalShares(1000, 3).reduce((a, b) => a + b, 0)).toBe(1000);
    expect(equalShares(100, 0)).toEqual([]); expect(equalShares(100, 51)).toEqual([]);
  });
  it("faltante, sobrante y efectivo esperado con ingresos y retiros", () => {
    expect(differenceLabel(0).kind).toBe("EXACT"); expect(differenceLabel(-1)).toMatchObject({ kind: "SHORT", label: "Faltante" }); expect(differenceLabel(5)).toMatchObject({ kind: "OVER", label: "Sobrante" });
    expect(expectedCash(10_000, 50_000, 2_000, 3_000)).toBe(55_000);                      // como siempre
    expect(expectedCash(10_000, 50_000, 2_000, 3_000, 20_000 - 15_000)).toBe(60_000);      // + ingresos − retiros
  });
});

describe("comandas y mesas", () => {
  it("el flujo es recibido → confirmado → en preparación → listo → entregado y no se salta ni retrocede", () => {
    expect(ORDER_STATUSES).toEqual(["RECEIVED", "CONFIRMED", "PREPARING", "READY", "DELIVERED", "CANCELLED"]);
    expect(NEXT.RECEIVED).toBe("CONFIRMED"); expect(NEXT.CONFIRMED).toBe("PREPARING"); expect(NEXT.PREPARING).toBe("READY"); expect(NEXT.READY).toBe("DELIVERED"); expect(NEXT.DELIVERED).toBeUndefined();
    expect(canTransition("RECEIVED", "CONFIRMED")).toBe(true); expect(canTransition("RECEIVED", "PREPARING")).toBe(false); expect(canTransition("READY", "PREPARING")).toBe(false);
    expect(canTransition("DELIVERED", "CANCELLED")).toBe(false); expect(canTransition("CANCELLED", "CANCELLED")).toBe(false); expect(canTransition("PREPARING", "CANCELLED")).toBe(true);
    expect(isFinal("DELIVERED") && isFinal("CANCELLED") && !isFinal("READY")).toBe(true);
  });
  it("cancelar en preparación o lista exige autorización; antes no", () => {
    expect(["RECEIVED", "CONFIRMED"].map((s) => cancelNeedsAuthorization(s as never))).toEqual([false, false]);
    expect(["PREPARING", "READY"].map((s) => cancelNeedsAuthorization(s as never))).toEqual([true, true]);
  });
  it("estado de la mesa: gana lo más urgente y una mesa sin cuentas está libre", () => {
    expect(tableState([])).toBe("FREE");
    expect(tableState([{ billRequested: false, orders: ["DELIVERED"] }])).toBe("OCCUPIED");
    expect(tableState([{ billRequested: false, orders: ["CONFIRMED"] }])).toBe("ORDER_PENDING");
    expect(tableState([{ billRequested: false, orders: ["RECEIVED", "PREPARING"] }])).toBe("PREPARING");
    expect(tableState([{ billRequested: false, orders: ["PREPARING", "READY"] }])).toBe("READY");
    expect(tableState([{ billRequested: true, orders: ["READY"] }])).toBe("BILL_REQUESTED");
    expect(tableState([{ billRequested: false, orders: ["CANCELLED"] }, { billRequested: true, orders: [] }])).toBe("BILL_REQUESTED");     // varias cuentas
  });
  it("valida mesas, motivos y etiquetas", () => {
    expect(validateTable({ name: "  M  1 ", zone: "", capacity: 4, posX: 10, posY: 20, shape: "ROUND" })).toEqual({ ok: true, name: "M 1", zone: null, capacity: 4, posX: 10, posY: 20, shape: "ROUND" });
    for (const bad of [{ name: "" }, { capacity: 0 }, { capacity: 51 }, { posX: 101 }, { posY: -1 }, { shape: "HEXA" }, { capacity: 2.5 }]) expect(validateTable({ name: "M", zone: null, capacity: 4, posX: 1, posY: 1, shape: "SQUARE", ...bad }).ok).toBe(false);
    expect(validateReason("  no  llegó ")).toEqual({ ok: true, reason: "no llegó" }); expect(validateReason("ab").ok).toBe(false); expect(validateReason("x".repeat(121)).ok).toBe(false);
    expect(tabLabel("TABLE", "5", 1, null)).toBe("Mesa 5"); expect(tabLabel("TAKEAWAY", null, 7, "Ana")).toBe("Para llevar #7 · Ana");
  });
  it("la espera y su urgencia", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    expect(waitMinutes(new Date("2026-12-17T11:48:30Z"), now)).toBe(11); expect(waitMinutes(new Date("2026-12-17T12:05:00Z"), now)).toBe(0);
    expect([urgency(0), urgency(9), urgency(10), urgency(19), urgency(20)]).toEqual(["ok", "ok", "warn", "warn", "late"]);
  });
});
