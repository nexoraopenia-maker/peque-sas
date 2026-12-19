import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { openCashSession } from "@/lib/billing/service";
import { saveTable } from "@/lib/pos/tables";
import { createOrder, dispatchOrder, orderQueue } from "@/lib/pos/orders";
import { chargeTabToTable, chargeTargets, settleTab } from "@/lib/pos/tabs";

// V2-17: cola simplificada (QR / en cola), «Despachar» en 1 toque, «Cobrar ahora» y «Cargar a mesa» sin doble cobro — contra la base de pruebas.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__cola_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "";
const key = () => `${tag}-${Math.random().toString(36).slice(2)}`;
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };

run("V2-17: cola rápida de cafetería (base de pruebas)", () => {
  let cafe = "", torta = "";
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["INVENTORY", "POS"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["INVENTORY", "POS"] } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Moza", role: "ADMIN", tenantId: A, passwordHash: "x" } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "b", role: "ADMIN", tenantId: B, passwordHash: "x" } })).id;
    cafe = (await db.product.create({ data: { tenantId: A, name: "Café", stock: 50, priceCents: 800, unit: "unidad" } })).id;
    torta = (await db.product.create({ data: { tenantId: A, name: "Torta", stock: 10, priceCents: 1500, unit: "unidad" } })).id;
    await openCashSession(A, uA, 10_000);
  }, 120000);

  afterAll(async () => {
    // también lo que dejó una corrida anterior interrumpida (mismo prefijo de prueba)
    const old = (await db.tenant.findMany({ where: { name: { startsWith: "__cola_" } }, select: { id: true, planId: true } }));
    const ids = [...new Set([A, B, ...old.map((t) => t.id)])], plans = [...new Set([planId, ...old.map((t) => t.planId).filter((x): x is string => !!x)])];
    const w = { where: { tenantId: { in: ids } } };
    for (const m of ["saleRefund", "cashMovement", "salePayment", "saleArea", "productArea", "posOrderEvent", "posOrderItem", "posOrder", "tabInfo", "accountMove", "stockConsumption", "stockMovementDetail", "accountLine", "account", "diningTable", "saleItem", "sale", "stockMovement", "product", "cashRegisterSession", "auditLog"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.user.deleteMany({ where: { tenantId: { in: ids } } });
    await db.tenant.deleteMany({ where: { id: { in: ids } } }); await db.plan.deleteMany({ where: { id: { in: plans } } });
  }, 120000);

  it("2 listas: el pedido QR va a «Pedidos QR» y el tomado por la moza a «en cola», con el total de su cuenta", async () => {
    const qr = await createOrder({ tenantId: A, userId: uA, service: { kind: "COUNTER" }, items: [{ productId: cafe, quantity: 1 }], idempotencyKey: key(), confirm: false, source: "QR" });
    const moza = await createOrder({ tenantId: A, userId: uA, service: { kind: "TAKEAWAY", customerName: "Lucía" }, items: [{ productId: cafe, quantity: 2 }, { productId: torta, quantity: 1 }], idempotencyKey: key() });
    const q = await orderQueue(A);
    expect(q.find((c) => c.id === qr.orderId)).toMatchObject({ lane: "QR", status: "RECEIVED", orderTotalCents: 800, accountTotalCents: 0 });
    expect(q.find((c) => c.id === moza.orderId)).toMatchObject({ lane: "QUEUE", status: "CONFIRMED", orderTotalCents: 3100, accountTotalCents: 3100, accountOpen: true, tableId: null });
    expect(await orderQueue(B)).toEqual([]);                                      // otro establecimiento no ve nada
  }, 120000);

  it("Despachar: de confirmada a entregada en 1 toque, registrando cada paso; no se despacha dos veces ni un QR sin confirmar ni desde otro establecimiento", async () => {
    const o = await createOrder({ tenantId: A, userId: uA, service: { kind: "COUNTER" }, items: [{ productId: cafe, quantity: 1 }], idempotencyKey: key() });
    await expect(dispatchOrder({ tenantId: B, userId: uB, orderId: o.orderId })).rejects.toThrow(/no encontrada/);
    expect(await dispatchOrder({ tenantId: A, userId: uA, orderId: o.orderId })).toEqual({ number: o.number, status: "DELIVERED" });
    const row = await db.posOrder.findFirstOrThrow({ where: { id: o.orderId } });
    expect(row.status).toBe("DELIVERED"); expect(row.preparingAt && row.readyAt && row.deliveredAt).toBeTruthy();
    const ev = await db.posOrderEvent.findMany({ where: { tenantId: A, orderId: o.orderId }, orderBy: { createdAt: "asc" } });
    expect(ev.map((e) => e.toStatus)).toEqual(["RECEIVED", "CONFIRMED", "PREPARING", "READY", "DELIVERED"]);
    await expect(dispatchOrder({ tenantId: A, userId: uA, orderId: o.orderId })).rejects.toThrow(/ya no se despacha/);
    const qr = await createOrder({ tenantId: A, userId: uA, service: { kind: "COUNTER" }, items: [{ productId: cafe, quantity: 1 }], idempotencyKey: key(), confirm: false, source: "QR" });
    await expect(dispatchOrder({ tenantId: A, userId: uA, orderId: qr.orderId })).rejects.toThrow(/confirma el pedido QR/);
    // dos despachos simultáneos: solo uno gana
    const p = await createOrder({ tenantId: A, userId: uA, service: { kind: "COUNTER" }, items: [{ productId: cafe, quantity: 1 }], idempotencyKey: key() });
    const r = await Promise.allSettled([dispatchOrder({ tenantId: A, userId: uA, orderId: p.orderId }), dispatchOrder({ tenantId: A, userId: uA, orderId: p.orderId })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.posOrderEvent.count({ where: { tenantId: A, orderId: p.orderId, toStatus: "DELIVERED" } })).toBe(1);
  }, 120000);

  it("Cobrar ahora: una venta por el total de la cuenta en el turno abierto; la misma clave no cobra dos veces y la cuenta cerrada ya no se cobra ni se carga", async () => {
    const o = await createOrder({ tenantId: A, userId: uA, service: { kind: "COUNTER" }, items: [{ productId: torta, quantity: 2 }], idempotencyKey: key() });
    const k = key();
    const s1 = await settleTab({ tenantId: A, userId: uA, accountId: o.accountId, pay: cash, idempotencyKey: k });
    const sale = await db.sale.findFirstOrThrow({ where: { id: s1.saleId, tenantId: A } });
    expect(sale.totalCents).toBe(3000);
    const again = await settleTab({ tenantId: A, userId: uA, accountId: o.accountId, pay: cash, idempotencyKey: k }).catch((e: Error) => e);
    if (!(again instanceof Error)) expect(again.saleId).toBe(s1.saleId);            // reintento idempotente: misma venta
    await expect(settleTab({ tenantId: A, userId: uA, accountId: o.accountId, pay: cash, idempotencyKey: key() })).rejects.toThrow();
    expect(await db.sale.count({ where: { tenantId: A, id: s1.saleId } })).toBe(1);
    const t = await saveTable(A, uA, { name: `X${Date.now() % 1000}`, zone: null, capacity: 2, posX: 5, posY: 5, shape: "SQUARE" });
    await expect(chargeTabToTable(A, uA, o.accountId, t)).rejects.toThrow(/cerrada/);
    // el pedido cobrado sigue en la cola hasta despacharlo, marcado como cobrado
    expect((await orderQueue(A)).find((c) => c.id === o.orderId)).toMatchObject({ lane: "QUEUE", accountOpen: false });
  }, 120000);

  it("Cargar a mesa: con UNA cuenta abierta se suman los cargos (sin rehacer el pedido); a una mesa libre la cuenta pasa a la mesa; otro establecimiento no puede", async () => {
    const m1 = await saveTable(A, uA, { name: `M1-${Date.now() % 1000}`, zone: null, capacity: 4, posX: 20, posY: 20, shape: "SQUARE" });
    const m2 = await saveTable(A, uA, { name: `M2-${Date.now() % 1000}`, zone: null, capacity: 4, posX: 40, posY: 20, shape: "SQUARE" });
    const mesa = await createOrder({ tenantId: A, userId: uA, service: { kind: "TABLE", tableId: m1 }, items: [{ productId: cafe, quantity: 1 }], idempotencyKey: key() });
    const llevar = await createOrder({ tenantId: A, userId: uA, service: { kind: "TAKEAWAY" }, items: [{ productId: torta, quantity: 1 }], idempotencyKey: key() });
    const stockBefore = (await db.product.findFirstOrThrow({ where: { id: torta } })).stock;
    await expect(chargeTabToTable(B, uB, llevar.accountId, m1)).rejects.toThrow();
    expect(await chargeTabToTable(A, uA, llevar.accountId, m1)).toMatchObject({ merged: true });
    const lines = await db.accountLine.findMany({ where: { tenantId: A, accountId: mesa.accountId, voidedAt: null } });
    expect(lines.reduce((n, l) => n + l.totalCents, 0)).toBe(800 + 1500);
    expect((await db.account.findFirstOrThrow({ where: { id: llevar.accountId } })).status).not.toBe("OPEN");
    expect((await db.product.findFirstOrThrow({ where: { id: torta } })).stock).toBe(stockBefore);      // el inventario no se descuenta otra vez
    expect((await db.posOrder.findFirstOrThrow({ where: { id: llevar.orderId } })).accountId).toBe(mesa.accountId);   // el pedido sigue su camino en la cola
    const otro = await createOrder({ tenantId: A, userId: uA, service: { kind: "COUNTER" }, items: [{ productId: cafe, quantity: 1 }], idempotencyKey: key() });
    expect(await chargeTabToTable(A, uA, otro.accountId, m2)).toMatchObject({ merged: false });
    expect((await db.tabInfo.findFirstOrThrow({ where: { tenantId: A, accountId: otro.accountId } })).tableId).toBe(m2);
    expect((await chargeTargets(A, ["INVENTORY", "POS"], { tables: true })).map((t) => t.value)).toEqual(expect.arrayContaining([`TABLE:${m1}`, `TABLE:${m2}`]));
    expect((await chargeTargets(A, ["INVENTORY", "POS"])).some((t) => t.value.startsWith("TABLE:"))).toBe(false);   // por defecto, como antes
  }, 120000);
});
