import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { advanceFor, balanceOf, billableHours, kitNeeds, lineQuantity, minutesBetween, parseChecklist, parseKit, priceLine, refundableCents, shortageText, totalChangeError, totalOf } from "@/lib/reservations/pricing";
import { refundPointsDelta } from "@/lib/marketing/pure";
import { ROLE_PERMISSIONS, PERMISSION_MODULE, tenantCan } from "@/lib/rbac/permissions";

describe("duración y cantidades por unidad", () => {
  it("minutos entre horas y horas cobrables (cada hora iniciada cuenta, mínimo 1)", () => {
    expect(minutesBetween("10:00", "12:00")).toBe(120); expect(minutesBetween("10:00", "10:45")).toBe(45);
    expect(minutesBetween("12:00", "10:00")).toBe(0); expect(minutesBetween("10:00", "10:00")).toBe(0); expect(minutesBetween("aa", "10:00")).toBe(0);
    expect([billableHours(0), billableHours(45), billableHours(60), billableHours(61), billableHours(120), billableHours(150)]).toEqual([1, 1, 1, 2, 2, 3]);
  });
  it("por unidad, por invitado o por hora, multiplicado por la cantidad elegida", () => {
    expect(lineQuantity("FIXED", 3, 20, 180)).toBe(3);
    expect(lineQuantity("PER_GUEST", 1, 20, 180)).toBe(20); expect(lineQuantity("PER_GUEST", 2, 20, 180)).toBe(40);
    expect(lineQuantity("PER_HOUR", 1, 20, 150)).toBe(3); expect(lineQuantity("PER_HOUR", 2, 20, 60)).toBe(2);
    expect(() => lineQuantity("FIXED", 0, 1, 60)).toThrow(); expect(() => lineQuantity("FIXED", 1.5, 1, 60)).toThrow();
  });
  it("una línea guarda cantidad × precio exactos en céntimos y rechaza importes absurdos", () => {
    const l = priceLine({ kind: "EXTRA", name: "  Piñata  ", unit: "PER_GUEST", baseQuantity: 1, unitPriceCents: 350, attendees: 25, durationMinutes: 120 });
    expect(l).toMatchObject({ name: "Piñata", quantity: 25, unitPriceCents: 350, totalCents: 8750, kit: null });
    expect(Number.isInteger(l.totalCents)).toBe(true);
    expect(priceLine({ kind: "CUSTOM", name: "Descuento", unit: "FIXED", baseQuantity: 1, unitPriceCents: -2000, attendees: 1, durationMinutes: 60 }).totalCents).toBe(-2000);
    expect(() => priceLine({ kind: "EXTRA", name: "x", unit: "PER_GUEST", baseQuantity: 1000, unitPriceCents: Number.MAX_SAFE_INTEGER, attendees: 1000, durationMinutes: 60 })).toThrow(/demasiado grande/);
    expect(() => priceLine({ kind: "EXTRA", name: "x", unit: "FIXED", baseQuantity: 1, unitPriceCents: 1.5, attendees: 1, durationMinutes: 60 })).toThrow();
  });
  it("total, adelanto sugerido y saldo (todo entero, nunca más que el total)", () => {
    const lines = [{ totalCents: 25000 }, { totalCents: 8750 }, { totalCents: -2000 }];
    expect(totalOf(lines)).toBe(31750); expect(totalOf([])).toBe(0);
    expect(advanceFor(31750, 5000)).toBe(15875); expect(advanceFor(10001, 5000)).toBe(5001);          // redondea al céntimo
    expect(advanceFor(10000, 10000)).toBe(10000); expect(advanceFor(10000, 99999)).toBe(10000); expect(advanceFor(10000, 0)).toBe(0); expect(advanceFor(0, 5000)).toBe(0); expect(advanceFor(10000, -5)).toBe(0);
    expect(balanceOf({ totalAmountCents: 31750, advancePaidCents: 15875 })).toBe(15875);
  });
  it("un cambio de líneas no puede dejar el total por debajo de lo cobrado ni negativo", () => {
    expect(totalChangeError(30000, 15000)).toBeNull(); expect(totalChangeError(15000, 15000)).toBeNull();
    expect(totalChangeError(14999, 15000)).toMatch(/devuelve primero/); expect(totalChangeError(-1, 0)).toMatch(/negativo/);
  });
});

describe("devoluciones: solo lo cobrado sin comprobante electrónico", () => {
  const sale = (totalCents: number, hasVoucher = false) => ({ totalCents, hasVoucher });
  it("lo devolvible es lo cobrado sin comprobante, menos lo ya devuelto, sin pasar de lo que la reserva tiene cobrado hoy", () => {
    expect(refundableCents({ advancePaidCents: 20000, paymentSales: [sale(20000)], refundedCents: 0 })).toBe(20000);
    expect(refundableCents({ advancePaidCents: 20000, paymentSales: [sale(20000)], refundedCents: 5000 })).toBe(15000);
    expect(refundableCents({ advancePaidCents: 15000, paymentSales: [sale(20000)], refundedCents: 5000 })).toBe(15000);
    expect(refundableCents({ advancePaidCents: 25000, paymentSales: [sale(10000), sale(15000, true)], refundedCents: 0 })).toBe(10000);       // lo cobrado con comprobante NO se devuelve aquí
    expect(refundableCents({ advancePaidCents: 25000, paymentSales: [sale(10000, true), sale(15000, true)], refundedCents: 0 })).toBe(0);
    expect(refundableCents({ advancePaidCents: 0, paymentSales: [sale(10000)], refundedCents: 10000 })).toBe(0);
    expect(refundableCents({ advancePaidCents: 5000, paymentSales: [sale(20000)], refundedCents: 0 })).toBe(5000);                              // nunca más que lo cobrado hoy
    expect(refundableCents({ advancePaidCents: 10000, paymentSales: [sale(10000)], refundedCents: 99999 })).toBe(0);                            // nunca negativo
  });
});

describe("puntos de fidelización de un pago devuelto (proporcional y acumulado)", () => {
  it("cada devolución revierte solo su parte nueva y la suma nunca pasa de lo ganado", () => {
    // 200 puntos ganados con S/ 200.00 cobrados
    expect(refundPointsDelta(200, 20000, 0, 5000)).toBe(50);
    expect(refundPointsDelta(200, 20000, 5000, 10000)).toBe(50);
    expect(refundPointsDelta(200, 20000, 10000, 20000)).toBe(100);
    const parts = [0, 3333, 6666, 10000, 20000].slice(1).map((after, i, a) => refundPointsDelta(200, 20000, i === 0 ? 0 : a[i - 1]!, after));
    expect(parts.reduce((n, x) => n + x, 0)).toBe(200);                                         // el redondeo no pierde ni inventa puntos en el acumulado
    expect(refundPointsDelta(200, 20000, 0, 99999)).toBe(200);                                  // jamás más de lo ganado
    expect(refundPointsDelta(200, 20000, 5000, 5000)).toBe(0); expect(refundPointsDelta(0, 20000, 0, 5000)).toBe(0); expect(refundPointsDelta(200, 0, 0, 5000)).toBe(0);
    expect(refundPointsDelta(7, 1000, 0, 100)).toBe(1);                                         // 0.7 → 1 (redondeo al más cercano); lo restante se ajusta en las siguientes
    expect(refundPointsDelta(7, 1000, 100, 1000)).toBe(6);
  });
});

describe("kits de show", () => {
  it("las necesidades suman por insumo: cantidad del kit × cantidad cobrada de cada línea", () => {
    const needs = kitNeeds([
      { quantity: 20, kit: [{ productId: "globos", quantity: 3 }, { productId: "vasos", quantity: 1 }] },       // por invitado: 20 invitados
      { quantity: 2, kit: [{ productId: "globos", quantity: 10 }] },
      { quantity: 5, kit: null },
    ]);
    expect(Object.fromEntries(needs)).toEqual({ globos: 80, vasos: 20 });
    expect(kitNeeds([]).size).toBe(0);
  });
  it("un kit guardado se lee sin lanzar y descarta lo inválido", () => {
    expect(parseKit([{ productId: "a", quantity: 2 }, { productId: "", quantity: 1 }, { productId: "b", quantity: 0 }, { productId: "c", quantity: 1.5 }, { productId: "d", quantity: 20000 }, null, "x"])).toEqual([{ productId: "a", quantity: 2 }]);
    expect(parseKit("basura")).toEqual([]); expect(parseKit(null)).toEqual([]); expect(parseKit(Array.from({ length: 50 }, (_, i) => ({ productId: `p${i}`, quantity: 1 }))).length).toBe(20);
    expect(parseChecklist(["  Decorar  ", "x", 5, "Torta"])).toEqual(["Decorar", "Torta"]); expect(parseChecklist("no")).toEqual([]);
    expect(shortageText("Globos", 80, 50)).toBe("Globos: faltan 30 (hay 50, se necesitan 80)");
  });
});

describe("permisos, migración y cableado de la 6b", () => {
  it("las devoluciones son solo del propietario y el administrador, y exigen el módulo de reservas", () => {
    for (const r of ["OWNER", "ADMIN"] as const) expect(ROLE_PERMISSIONS[r].has("refunds:manage"), r).toBe(true);
    for (const r of ["RECEPTION", "TEACHER", "SUPERADMIN"] as const) expect(ROLE_PERMISSIONS[r].has("refunds:manage"), r).toBe(false);
    expect(PERMISSION_MODULE["refunds:manage"]).toBe("RESERVATIONS");
    expect(tenantCan("OWNER", ["PLAYGROUND"], "refunds:manage")).toBe(false); expect(tenantCan("OWNER", ["RESERVATIONS"], "refunds:manage")).toBe(true);
  });
  it("la migración 0023 es aditiva (solo tablas nuevas, ninguna columna en Reservation) y protege los importes", () => {
    const sql = readFileSync("prisma/migrations/0023_events/migration.sql", "utf8");
    expect(sql).not.toMatch(/ALTER TABLE|DROP TABLE|DROP INDEX/i);
    for (const t of ["EventPackage", "EventExtra", "ReservationLine", "ReservationStaff", "ReservationKitUse", "Refund"]) expect(sql, t).toContain(`CREATE TABLE "${t}"`);
    expect(sql).toContain('"totalCents" = "quantity" * "unitPriceCents"'); expect(sql).toContain('"amountCents" > 0'); expect(sql).toContain("Refund_no_update");
    expect(sql).not.toContain("BEFORE DELETE");
  });
  it("las reservas se validan por establecimiento y el navegador nunca fija precios", () => {
    const act = readFileSync("actions/reservations.ts", "utf8");
    expect(act).toContain("resolveSelection(");                                                              // el servidor calcula con el catálogo
    expect(act).not.toMatch(/unitPriceCents\s*:\s*(parseSoles|Number|text)\(/);                                // ningún precio unitario sale del formulario
    expect(act).toContain('requirePermission("refunds:manage")');
    const ev = readFileSync("lib/reservations/events.ts", "utf8");
    expect(ev).toContain("advancePaidCents\" >= ${i.amountCents}");                                            // la devolución se condiciona en el UPDATE
    expect(ev).toContain("status: { not: \"REJECTED\" }");                                                     // lo cobrado con comprobante no se devuelve aquí
  });
});
