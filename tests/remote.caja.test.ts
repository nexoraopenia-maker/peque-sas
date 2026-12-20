import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { insertSessionIfCapacity } from "@/lib/playground/checkin";
import { openCashSession } from "@/lib/billing/service";
import { saveTable } from "@/lib/pos/tables";
import { createOrder } from "@/lib/pos/orders";
import { chargeTabTo, settleTab, splitTab, tabDetail, tableMap } from "@/lib/pos/tabs";
import { cashierSessions, tableOpenCount, tabTable } from "@/lib/pos/caja";
import { settledMessage } from "@/lib/pos/caja-pure";

// V2-22: cobro de mesas desde Caja contra la base de pruebas: la mesa vuelve a «Disponible» al cobrar, no hay doble cobro y todo respeta el establecimiento.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__caja_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "", rateId = "", n = 0, soda = "";
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };
const key = () => `${tag}-${Math.random().toString(36).slice(2)}`;
const table = (t: string, name: string) => saveTable(t, uA, { name, zone: "Salón", capacity: 4, posX: 10, posY: 10, shape: "SQUARE" });
const state = async (t: string, id: string) => (await tableMap(t)).tables.find((x) => x.id === id)!.state;
const order = (t: string, u: string, tableId: string, qty = 1) => createOrder({ tenantId: t, userId: u, service: { kind: "TABLE", tableId }, items: [{ productId: soda, quantity: qty }], idempotencyKey: key() });
async function mkSession(t: string, u: string) {
  const child = await db.child.create({ data: { tenantId: t, fullName: `niño-caja-${++n}` } });
  const id = await insertSessionIfCapacity(db, { tenantId: t, childId: child.id, rateId, braceletCode: `CJ${n}`, userId: u, contractedMinutes: 60, basePriceCents: 2000, extraMinuteCents: 50 });
  return id!;
}

run("V2-22: Caja simplificada, mesas y cobro (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["PLAYGROUND", "INVENTORY", "POS"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["PLAYGROUND", "INVENTORY", "POS"] } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Ana Cajera", role: "ADMIN", tenantId: A, passwordHash: "x" } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "b", role: "ADMIN", tenantId: B, passwordHash: "x" } })).id;
    rateId = (await db.playgroundRate.create({ data: { tenantId: A, name: "1h", minutes: 60, priceCents: 2000, extraMinuteCents: 50 } })).id;
    soda = (await db.product.create({ data: { tenantId: A, name: "Gaseosa", stock: 100, priceCents: 350, unit: "unidad" } })).id;
    await openCashSession(A, uA, 10_000); await openCashSession(B, uB, 10_000);
  }, 120000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["saleRefund", "cashMovement", "salePayment", "saleArea", "productArea", "posOrderEvent", "posOrderItem", "posOrder", "tabInfo", "accountMove", "stockConsumption", "stockMovementDetail", "accountLine", "account", "diningTable", "paymentMethodConfig", "saleItem", "sale", "pickupEvent", "playgroundConsumption", "playgroundSession", "playgroundRate", "child", "stockMovement", "product", "cashRegisterSession", "auditLog"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.user.deleteMany({ where: { tenantId: { in: [A, B] } } });
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("al cobrar la única cuenta de la mesa, la mesa pasa de ocupada a «Disponible» sin otro paso", async () => {
    const t = await table(A, "C1");
    const o = await order(A, uA, t, 2);
    expect(await state(A, t)).toBe("ORDER_PENDING");
    expect(await tableOpenCount(A, t)).toEqual({ name: "C1", openTabs: 1 });
    const paid = await settleTab({ tenantId: A, userId: uA, accountId: o.accountId, pay: cash, idempotencyKey: key() });
    expect(paid.totalCents).toBe(700);
    expect(await state(A, t)).toBe("FREE");
    const left = await tableOpenCount(A, t);
    expect(left).toEqual({ name: "C1", openTabs: 0 });
    expect(settledMessage("Mesa C1", left)).toBe("Mesa C1 cobrada. Mesa C1 quedó Disponible.");
    expect((await tableMap(A)).tables.find((x) => x.id === t)!.tabs).toHaveLength(0);
  }, 120000);

  it("si la mesa tiene otra cuenta abierta, cobrar una no la libera", async () => {
    const t = await table(A, "C2");
    const juice = await db.product.create({ data: { tenantId: A, name: "Jugo", stock: 100, priceCents: 500, unit: "unidad" } });
    const first = await createOrder({ tenantId: A, userId: uA, service: { kind: "TABLE", tableId: t }, items: [{ productId: soda, quantity: 1 }, { productId: juice.id, quantity: 1 }], idempotencyKey: key() });
    const lines = await db.accountLine.findMany({ where: { tenantId: A, accountId: first.accountId, voidedAt: null } });
    const second = await splitTab(A, uA, first.accountId, [lines.find((l) => l.productId === juice.id)!.id]);     // cuenta separada de la MISMA mesa
    expect(second.accountId).not.toBe(first.accountId);
    expect((await tableOpenCount(A, t))?.openTabs).toBe(2);
    await settleTab({ tenantId: A, userId: uA, accountId: first.accountId, pay: cash, idempotencyKey: key() });
    expect(await state(A, t)).not.toBe("FREE");
    const left = await tableOpenCount(A, t);
    expect(left?.openTabs).toBe(1);
    expect(settledMessage("Mesa C2", left)).toContain("sigue ocupada");
    await settleTab({ tenantId: A, userId: uA, accountId: second.accountId, pay: cash, idempotencyKey: key() });
    expect(await state(A, t)).toBe("FREE");
  }, 120000);

  it("no hay doble cobro: un segundo cobro de la misma cuenta se rechaza, y dos cobros simultáneos dejan una sola venta", async () => {
    const t = await table(A, "C3");
    const o = await order(A, uA, t);
    const before = await db.sale.count({ where: { tenantId: A } });
    await settleTab({ tenantId: A, userId: uA, accountId: o.accountId, pay: cash, idempotencyKey: key() });
    await expect(settleTab({ tenantId: A, userId: uA, accountId: o.accountId, pay: cash, idempotencyKey: key() })).rejects.toThrow(/no encontrada o ya cerrada/);
    expect(await db.sale.count({ where: { tenantId: A } })).toBe(before + 1);
    const t2 = await table(A, "C4");
    const o2 = await order(A, uA, t2);
    const r = await Promise.allSettled([1, 2, 3].map(() => settleTab({ tenantId: A, userId: uA, accountId: o2.accountId, pay: cash, idempotencyKey: key() })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.sale.count({ where: { tenantId: A } })).toBe(before + 2);
    expect(await state(A, t2)).toBe("FREE");
  }, 120000);

  it("el aislamiento por establecimiento: otro establecimiento no ve, no lee la mesa ni cobra la cuenta", async () => {
    const t = await table(A, "C5");
    const o = await order(A, uA, t);
    expect(await tabTable(B, o.accountId)).toBeNull();
    expect(await tableOpenCount(B, t)).toBeNull();
    expect(await tabDetail(B, o.accountId)).toBeNull();
    await expect(settleTab({ tenantId: B, userId: uB, accountId: o.accountId, pay: cash, idempotencyKey: key() })).rejects.toThrow(/no encontrada o ya cerrada/);
    expect((await tableMap(B)).tables.find((x) => x.id === t)).toBeUndefined();
    expect(await tabTable(A, o.accountId)).toEqual({ label: "Mesa C5", tableId: t });
    expect(await state(A, t)).toBe("ORDER_PENDING");     // nada cambió
    await settleTab({ tenantId: A, userId: uA, accountId: o.accountId, pay: cash, idempotencyKey: key() });
  }, 120000);

  it("cargar la cuenta de la mesa a la sesión de un menor deja la mesa disponible y el estimado de Caja incluye el consumo", async () => {
    const t = await table(A, "C6");
    const sid = await mkSession(A, uA);
    const baseline = (await cashierSessions(A)).find((s) => s.id === sid)!;
    expect(baseline.estimateCents).toBe(2000);                           // tarifa de la hora, sin excedente ni consumos
    const o = await order(A, uA, t, 2);                                   // S/ 7.00
    await expect(chargeTabTo(B, uB, o.accountId, { type: "SESSION", id: sid })).rejects.toThrow();
    await chargeTabTo(A, uA, o.accountId, { type: "SESSION", id: sid });
    expect(await state(A, t)).toBe("FREE");
    const after = (await cashierSessions(A)).find((s) => s.id === sid)!;
    expect(after.estimateCents).toBe(2700);
    expect(after.bracelet).toMatch(/^CJ/);
    expect((await cashierSessions(B)).find((s) => s.id === sid)).toBeUndefined();     // otro establecimiento no ve la sesión
  }, 120000);
});
