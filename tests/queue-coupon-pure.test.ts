import { describe, expect, it } from "vitest";
import { ORDER_STATUSES, NEXT, canDispatch, dispatchSteps, laneOf, simpleTableState, SIMPLE_LABEL, SIMPLE_TABLE_STATES, TABLE_STATES } from "@/lib/pos/orders-pure";
import { previewCoupon } from "@/lib/pos/coupon-pure";

// V2-17: cola simplificada de 2 listas, leyenda mínima del mapa y vista previa de «Cupón 5D» (lógica pura).
describe("cola simplificada", () => {
  it("2 listas: QR por confirmar y en cola; entregadas y canceladas fuera", () => {
    expect(laneOf("RECEIVED")).toBe("QR");
    for (const s of ["CONFIRMED", "PREPARING", "READY"] as const) expect(laneOf(s)).toBe("QUEUE");
    expect(laneOf("DELIVERED")).toBeNull(); expect(laneOf("CANCELLED")).toBeNull();
  });
  it("despachar recorre TODOS los pasos que faltan, en orden, hasta entregada", () => {
    expect(dispatchSteps("CONFIRMED")).toEqual(["PREPARING", "READY", "DELIVERED"]);
    expect(dispatchSteps("PREPARING")).toEqual(["READY", "DELIVERED"]);
    expect(dispatchSteps("READY")).toEqual(["DELIVERED"]);
    for (const s of ["RECEIVED", "DELIVERED", "CANCELLED"] as const) { expect(canDispatch(s)).toBe(false); expect(dispatchSteps(s)).toEqual([]); }
    // cada paso es una transición válida del flujo original (no se inventan saltos)
    for (const s of ORDER_STATUSES) { let from = s; for (const to of dispatchSteps(s)) { expect(NEXT[from]).toBe(to); from = to; } }
  });
  it("sin embudo intermedio: confirmado, en preparación y listo se ven igual («En cola»)", () => {
    expect(new Set([SIMPLE_LABEL.CONFIRMED, SIMPLE_LABEL.PREPARING, SIMPLE_LABEL.READY])).toEqual(new Set(["En cola"]));
  });
  it("leyenda del mapa: solo libre, ocupada y pide la cuenta", () => {
    expect(SIMPLE_TABLE_STATES).toHaveLength(3);
    expect(TABLE_STATES.map(simpleTableState)).toEqual(["FREE", "OCCUPIED", "OCCUPIED", "OCCUPIED", "OCCUPIED", "BILL"]);
  });
});

describe("Cupón 5D (vista previa, no consume usos)", () => {
  const now = new Date("2026-12-19T15:00:00Z");
  const base = { code: "CINCO", type: "PERCENTAGE" as const, value: 10, validFrom: null, validUntil: null, maxUses: null, usesCount: 0, maxUsesPerGuardian: null, minPurchaseCents: 0, isActive: true };
  it("válido: resumen y descuento estimado sobre el pedido", () => {
    expect(previewCoupon(base, 5000, now)).toEqual({ ok: true, code: "CINCO", summary: "10% de descuento", discountCents: 500, warnings: [] });
    expect(previewCoupon({ ...base, type: "FIXED_CENTS", value: 800 }, 0, now)).toMatchObject({ ok: true, summary: "S/ 8.00 de descuento", discountCents: null });
  });
  it("bloquea lo que no cambiará al cobrar: inexistente, desactivado, vencido, sin usos", () => {
    expect(previewCoupon(null, 1000, now)).toEqual({ ok: false, error: "Cupón no válido" });
    expect(previewCoupon({ ...base, isActive: false }, 1000, now)).toMatchObject({ ok: false });
    expect(previewCoupon({ ...base, validUntil: new Date("2026-12-01") }, 1000, now)).toEqual({ ok: false, error: "El cupón venció" });
    expect(previewCoupon({ ...base, maxUses: 3, usesCount: 3 }, 1000, now)).toMatchObject({ ok: false, error: "El cupón alcanzó su límite de usos" });
  });
  it("compra mínima y apoderado quedan como aviso (la cuenta puede crecer; el DNI se pide al cobrar)", () => {
    const r = previewCoupon({ ...base, minPurchaseCents: 3000, maxUsesPerGuardian: 1 }, 1000, now);
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.discountCents).toBeNull(); expect(r.warnings).toHaveLength(2); }
  });
});
