import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveTimeSettings } from "@/lib/playground/settings";
import { expectDbRejection } from "./support/db-errors";
import { db } from "@/lib/db";
import { insertSessionIfCapacity } from "@/lib/playground/checkin";
import { addConsumption, checkoutPlayground, closeCashSession, getOpenSession, openCashSession, posSale, quotePlayground, sessionTotals } from "@/lib/billing/service";
import { saveMethod, listMethods } from "@/lib/pos/payments";
import { areaReport, sessionAreas } from "@/lib/pos/report";
import { movementsNet, refundSale, refundableOf, registerCashMovement } from "@/lib/pos/drawer";
import { saveTable, setTableActive, listTables } from "@/lib/pos/tables";
import { advanceOrder, cancelOrder, cancelOrderItem, createOrder, kitchenBoard } from "@/lib/pos/orders";
import { chargeTabTo, chargeTargets, mergeTabs, openTabs, requestBill, settleTab, splitTab, tabDetail, tableMap, transferTab, closeEmptyTab } from "@/lib/pos/tabs";
import { saveRecipe } from "@/lib/inventory/recipes";
import { updateProduct, type ProductInput } from "@/lib/inventory/catalog";
import { listMovements } from "@/lib/inventory/movements";
import { consumeKits } from "@/lib/reservations/events";
import { limaDate } from "@/lib/utils/date";
import { getReport } from "@/lib/reports/service";
import { getDashboard } from "@/lib/dashboard/service";
import { dashboardPlan } from "@/lib/dashboard/pure";

// V2-3: caja por áreas, pagos configurables, ingresos/retiros, devoluciones, comandas, cocina y mesas, contra la base de pruebas.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__pos_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "", uK = "";
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };
const key = () => `${tag}-${Math.random().toString(36).slice(2)}`;
const stock = async (id: string) => (await db.product.findFirstOrThrow({ where: { id } })).stock;
const mk = (t: string, name: string, o: { stock?: number; price?: number; unit?: string } = {}) => db.product.create({ data: { tenantId: t, name, stock: o.stock ?? 0, priceCents: o.price ?? 0, unit: o.unit ?? "unidad" } });
const input = (o: Partial<ProductInput> = {}): ProductInput => ({ name: "P", sku: null, unit: "unidad", priceCents: 1000, minStock: 0, isActive: true, kind: "FINISHED", sellable: true, categoryId: null, description: null, unitCostMilli: null, availability: "AVAILABLE", availabilityUntil: null, availabilityNote: null, ...o });
const sale = (t: string, u: string, lines: { productId: string; quantity: number }[], pay: Parameters<typeof posSale>[0]["pay"] = cash) => posSale({ tenantId: t, userId: u, lines, pay, idempotencyKey: key() });
const tableOf = async (t: string, name: string) => saveTable(t, uA, { name, zone: "Salón", capacity: 4, posX: 10, posY: 10, shape: "SQUARE" });
const order = (t: string, u: string, tableId: string, items: { productId: string; quantity: number; notes?: string }[], extra: Record<string, unknown> = {}) =>
  createOrder({ tenantId: t, userId: u, service: { kind: "TABLE", tableId }, items, idempotencyKey: key(), ...extra });
let rateId = "", n = 0;
async function mkSession(t: string, u: string, minsAgo: number) {
  const child = await db.child.create({ data: { tenantId: t, fullName: `niño-${++n}` } });
  const id = await insertSessionIfCapacity(db, { tenantId: t, childId: child.id, rateId, braceletCode: `P${n}`, userId: u, contractedMinutes: 60, basePriceCents: 2000, extraMinuteCents: 50 });
  await db.playgroundSession.update({ where: { id: id! }, data: { checkInAt: new Date(Date.now() - minsAgo * 60000) } });
  return id!;
}

run("V2-3: POS, caja por áreas, comandas, cocina y mesas (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["PLAYGROUND", "INVENTORY", "RESERVATIONS", "POS", "REPORTS"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["PLAYGROUND", "INVENTORY", "POS"] } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Ana Cajera", role: "ADMIN", tenantId: A, passwordHash: "x" } })).id;
    uK = (await db.user.create({ data: { email: `${tag}-k@example.test`, name: "Kiko Cocina", role: "RECEPTION", tenantId: A, passwordHash: "x" } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "b", role: "ADMIN", tenantId: B, passwordHash: "x" } })).id;
    rateId = (await db.playgroundRate.create({ data: { tenantId: A, name: "1h", minutes: 60, priceCents: 2000, extraMinuteCents: 50 } })).id;
    await openCashSession(A, uA, 10_000); await openCashSession(B, uB, 10_000);
  }, 120000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["saleRefund", "cashMovement", "salePayment", "saleArea", "productArea", "posOrderEvent", "posOrderItem", "posOrder", "tabInfo", "accountMove", "stockConsumption", "stockMovementDetail", "purchaseItem", "purchase", "supplier", "recipeItem", "recipe", "productPriceChange", "productDetail", "productCategory", "playgroundSettings", "accountLine", "account", "diningTable", "paymentMethodConfig", "reservationKitUse", "reservationLine", "reservation", "saleItem", "sale", "pickupEvent", "playgroundConsumption", "playgroundSession", "playgroundRate", "child", "stockMovement", "product", "cashRegisterSession", "auditLog"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.user.deleteMany({ where: { tenantId: { in: [A, B] } } });
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  // ---------- Ventas: áreas y pagos ----------
  it("cada venta nueva guarda su reparto por áreas (que suma el total) y cómo se pagó; las columnas de caja siguen sumando por base", async () => {
    const cafe = await mk(A, "Café", { stock: 50, price: 800 }), juguete = await mk(A, "Peluche", { stock: 10, price: 3000 });
    await db.productArea.create({ data: { tenantId: A, productId: juguete.id, areaKey: "ADICIONALES" } });
    const s = await sale(A, uA, [{ productId: cafe.id, quantity: 2 }, { productId: juguete.id, quantity: 1 }]);
    const areas = await db.saleArea.findMany({ where: { tenantId: A, saleId: s.saleId } });
    expect(Object.fromEntries(areas.map((a) => [a.areaKey, a.amountCents]))).toEqual({ CAFETERIA: 1600, ADICIONALES: 3000 });
    expect(areas.reduce((n, a) => n + a.amountCents, 0)).toBe(s.totalCents);
    const pays = await db.salePayment.findMany({ where: { tenantId: A, saleId: s.saleId } });
    expect(pays.map((p) => [p.methodCode, p.base, p.amountCents])).toEqual([["EFECTIVO", "EFECTIVO", 4600]]);
    await expectDbRejection(db.saleArea.updateMany({ where: { tenantId: A, saleId: s.saleId }, data: { amountCents: 1 } }), /no se edita/);   // inmutable
    await expectDbRejection(db.salePayment.updateMany({ where: { tenantId: A, saleId: s.saleId }, data: { amountCents: 1 } }), /no se edita/);
  }, 120000);

  it("Yape, Plin y otros métodos configurables: el detalle queda por método y la caja suma por columna; un método inactivo o sin referencia se rechaza", async () => {
    const cafe = await mk(A, "Té", { stock: 50, price: 1000 });
    await saveMethod(A, uA, { code: "link", label: "Link de pago", base: "TARJETA", requiresReference: true, isActive: true });
    await saveMethod(A, uA, { code: "vale", label: "Vale", base: "TRANSFERENCIA", requiresReference: false, isActive: false });
    const m = await listMethods(A);
    expect(m.map((x) => x.code)).toEqual(["EFECTIVO", "YAPE", "PLIN", "TARJETA", "TRANSFERENCIA", "LINK"]);          // los de siempre se conservan al configurar; VALE está inactivo
    const base = await sessionTotals(A, (await getOpenSession(A))!.id);
    const s = await sale(A, uA, [{ productId: cafe.id, quantity: 10 }], { ...cash, lines: [{ code: "YAPE", amountCents: 3000 }, { code: "PLIN", amountCents: 2000 }, { code: "LINK", amountCents: 1500, reference: "OP-9" }, { code: "EFECTIVO", amountCents: null }] });
    const row = await db.sale.findFirstOrThrow({ where: { id: s.saleId } });
    expect([row.cashCents, row.yapePlinCents, row.cardCents, row.transferCents]).toEqual([3500, 5000, 1500, 0]);
    expect((await db.salePayment.findMany({ where: { tenantId: A, saleId: s.saleId }, orderBy: { amountCents: "desc" } })).map((p) => [p.methodCode, p.amountCents, p.reference])).toEqual([["YAPE", 3000, null], ["EFECTIVO", 3500, null], ["PLIN", 2000, null], ["LINK", 1500, "OP-9"]].sort((a, b) => (b[1] as number) - (a[1] as number)));
    const after = await sessionTotals(A, (await getOpenSession(A))!.id);
    expect(after.yapePlin - base.yapePlin).toBe(5000); expect(after.cash - base.cash).toBe(3500); expect(after.card - base.card).toBe(1500);
    await expect(sale(A, uA, [{ productId: cafe.id, quantity: 1 }], { ...cash, lines: [{ code: "LINK", amountCents: null }] })).rejects.toThrow(/número de operación/);
    await expect(sale(A, uA, [{ productId: cafe.id, quantity: 1 }], { ...cash, lines: [{ code: "VALE", amountCents: null }] })).rejects.toThrow(/no está disponible/);
    await expect(sale(A, uA, [{ productId: cafe.id, quantity: 1 }], { ...cash, lines: [{ code: "EFECTIVO", amountCents: 100 }, { code: "YAPE", amountCents: 100 }] })).rejects.toThrow(/Falta cobrar/);
    await expect(saveMethod(A, uA, { code: "x", label: "ok", base: "TARJETA", requiresReference: false, isActive: true })).rejects.toThrow(/2 a 24/);
    expect(await db.sale.count({ where: { tenantId: A, createdById: uA, totalCents: 1000 } })).toBe(0);                // lo rechazado no dejó ventas
    // otro establecimiento no ve esa configuración
    expect((await listMethods(B)).map((x) => x.code)).toEqual(["EFECTIVO", "YAPE", "PLIN", "TARJETA", "TRANSFERENCIA"]);
  }, 120000);

  it("el cobro de ludoteca con consumo se reparte entre Ludoteca y Cafetería; el total de áreas es el total cobrado", async () => {
    // V2-16: la tolerancia por defecto es de 5 min; esta prueba verifica el cálculo SIN tolerancia, así que la fija en 0
    await saveTimeSettings(A, uA, { warningMinutes: 5, graceMinutes: 0 }, true);
    const snack = await mk(A, "Jugo", { stock: 20, price: 700 });
    const sid = await mkSession(A, uA, 74.5);                                             // 14,5 min excedidos → se cobran 15
    await addConsumption({ tenantId: A, userId: uA, sessionId: sid, productId: snack.id, quantity: 2 });
    const q = await quotePlayground(A, sid);
    const r = await checkoutPlayground({ tenantId: A, userId: uA, sessionId: sid, pay: cash, pickup: { kind: "GUARDIAN", refId: "x", name: "Mamá" } });
    expect(r.totalCents).toBe(q.totalCents);
    const areas = Object.fromEntries((await db.saleArea.findMany({ where: { tenantId: A, saleId: r.saleId } })).map((a) => [a.areaKey, a.amountCents]));
    expect(areas).toEqual({ LUDOTECA: 2000 + 15 * 50, CAFETERIA: 1400 });
    expect(Object.values(areas).reduce((a, b) => a + b, 0)).toBe(r.totalCents);
  }, 120000);

  // ---------- Ingresos, retiros, devoluciones ----------
  it("ingresos y retiros del cajón entran en el efectivo esperado del cierre; un retiro sin efectivo suficiente se rechaza y la clave repetida no duplica", async () => {
    await db.cashRegisterSession.updateMany({ where: { tenantId: B, status: "OPEN" }, data: { status: "CLOSED", closedAt: new Date() } });
    await openCashSession(B, uB, 10_000);
    const s = (await getOpenSession(B))!;
    const p = await mk(B, "Galleta", { stock: 100, price: 500 });
    await sale(B, uB, [{ productId: p.id, quantity: 10 }]);                                // +5000 en efectivo
    const k = key();
    const w1 = await registerCashMovement({ tenantId: B, userId: uB, authorizedById: uB, type: "WITHDRAWAL", amountCents: 8000, reason: "Depósito al banco", idempotencyKey: k });
    expect((await registerCashMovement({ tenantId: B, userId: uB, authorizedById: uB, type: "WITHDRAWAL", amountCents: 8000, reason: "Depósito al banco", idempotencyKey: k }))).toEqual({ id: w1.id, duplicate: true });
    expect(await movementsNet(db, B, s.id)).toMatchObject({ withdrawalsCents: 8000, netCents: -8000 });
    await expect(registerCashMovement({ tenantId: B, userId: uB, authorizedById: uB, type: "WITHDRAWAL", amountCents: 8000, reason: "Otro retiro", idempotencyKey: key() })).rejects.toThrow(/No hay suficiente efectivo/);
    await registerCashMovement({ tenantId: B, userId: uB, authorizedById: uB, type: "DEPOSIT", amountCents: 3000, reason: "Sencillo adicional", idempotencyKey: key() });
    await expect(registerCashMovement({ tenantId: B, userId: uB, authorizedById: uB, type: "DEPOSIT", amountCents: 0, reason: "x", idempotencyKey: key() })).rejects.toThrow();
    // retiros simultáneos: solo cabe uno más (quedan 10000+5000-8000+3000 = 10000)
    const rs = await Promise.allSettled(Array.from({ length: 4 }, () => registerCashMovement({ tenantId: B, userId: uB, authorizedById: uB, type: "WITHDRAWAL", amountCents: 6000, reason: "Retiro simultáneo", idempotencyKey: key() })));
    expect(rs.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const close = await closeCashSession(B, uB, 4000);
    expect(close.expectedCashCents).toBe(10_000 + 5000 - 8000 + 3000 - 6000);                  // 4000
    expect(close.differenceCents).toBe(0);
    await expectDbRejection(db.cashMovement.updateMany({ where: { tenantId: B }, data: { amountCents: 1 } }), /no se edita/);
    await expectDbRejection(registerCashMovement({ tenantId: B, userId: uB, authorizedById: uB, type: "DEPOSIT", amountCents: 100, reason: "Sin turno", idempotencyKey: key() }), /turno/);
    await openCashSession(B, uB, 0);
  }, 120000);

  it("devolución de una venta: no modifica la venta, respeta lo cobrado por medio, saca efectivo del cajón, exige turno y no se duplica", async () => {
    const p = await mk(A, "Sándwich", { stock: 30, price: 1500 });
    const s = await sale(A, uA, [{ productId: p.id, quantity: 4 }], { ...cash, lines: [{ code: "TARJETA", amountCents: 2000 }, { code: "EFECTIVO", amountCents: null }] });   // 6000: 2000 tarjeta + 4000 efectivo
    const before = await db.cashRegisterSession.findFirstOrThrow({ where: { tenantId: A, status: "OPEN" } });
    const k = key();
    const r1 = await refundSale({ tenantId: A, userId: uA, authorizedById: uA, saleId: s.saleId, methodCode: "EFECTIVO", amountCents: 1500, reason: "Producto frío", idempotencyKey: k });
    expect(await refundSale({ tenantId: A, userId: uA, authorizedById: uA, saleId: s.saleId, methodCode: "EFECTIVO", amountCents: 1500, reason: "Producto frío", idempotencyKey: k })).toEqual({ id: r1.id, duplicate: true });
    const after = await db.cashRegisterSession.findFirstOrThrow({ where: { tenantId: A, status: "OPEN" } });
    expect(after.cashRefundsCents - before.cashRefundsCents).toBe(1500);
    expect((await db.sale.findFirstOrThrow({ where: { id: s.saleId } })).totalCents).toBe(6000);                                      // la venta cerrada no cambió
    const rf = (await refundableOf(db, A, s.saleId))!;
    expect(rf.left).toMatchObject({ EFECTIVO: 2500, TARJETA: 2000 }); expect(rf.refunded).toBe(1500);
    await expect(refundSale({ tenantId: A, userId: uA, authorizedById: uA, saleId: s.saleId, methodCode: "EFECTIVO", amountCents: 2501, reason: "Demasiado", idempotencyKey: key() })).rejects.toThrow(/solo se pueden devolver S\/ 25\.00/);
    await expect(refundSale({ tenantId: A, userId: uA, authorizedById: uA, saleId: s.saleId, methodCode: "YAPE", amountCents: 100, reason: "Con otro medio", idempotencyKey: key() })).rejects.toThrow(/no se cobró con ese medio/);
    // devoluciones simultáneas con el mismo medio: no pueden superar lo cobrado
    const rs = await Promise.allSettled(Array.from({ length: 4 }, () => refundSale({ tenantId: A, userId: uA, authorizedById: uA, saleId: s.saleId, methodCode: "TARJETA", amountCents: 1000, reason: "Simultánea", idempotencyKey: key() })));
    expect(rs.filter((x) => x.status === "fulfilled")).toHaveLength(2);
    await expectDbRejection(db.saleRefund.updateMany({ where: { tenantId: A, saleId: s.saleId }, data: { amountCents: 1 } }), /no se edita/);
    // otro establecimiento no puede devolver una venta ajena
    await expect(refundSale({ tenantId: B, userId: uB, authorizedById: uB, saleId: s.saleId, methodCode: "EFECTIVO", amountCents: 100, reason: "Ajena", idempotencyKey: key() })).rejects.toThrow(/Venta no encontrada/);
  }, 120000);

  it("no se devuelve una venta de reserva o con comprobante, ni con puntos; y sin turno abierto no se devuelve", async () => {
    const p = await mk(A, "Alfajor", { stock: 30, price: 500 });
    const s = await sale(A, uA, [{ productId: p.id, quantity: 2 }]);
    await db.sale.updateMany({ where: { id: s.saleId }, data: { pointsEarned: 5 } });
    await expect(refundSale({ tenantId: A, userId: uA, authorizedById: uA, saleId: s.saleId, methodCode: "EFECTIVO", amountCents: 100, reason: "Con puntos", idempotencyKey: key() })).rejects.toThrow(/cupón o puntos/);
    const s2 = await sale(A, uA, [{ productId: p.id, quantity: 2 }]);
    await db.sale.updateMany({ where: { id: s2.saleId }, data: { kind: "RESERVATION_PAYMENT" } });
    await expect(refundSale({ tenantId: A, userId: uA, authorizedById: uA, saleId: s2.saleId, methodCode: "EFECTIVO", amountCents: 100, reason: "Reserva", idempotencyKey: key() })).rejects.toThrow(/su propio módulo/);
  }, 120000);

  // ---------- Reporte por áreas ----------
  it("el reporte por áreas, medios, trabajadores y días coincide con lo vendido y resta las devoluciones", async () => {
    const day = limaDate();
    const rep = await areaReport(A, day, day);
    const total = await db.sale.aggregate({ where: { tenantId: A }, _sum: { totalCents: true }, _count: true });
    expect(rep.salesCents).toBe(total._sum.totalCents); expect(rep.salesCount).toBe(total._count);
    expect(rep.areas.reduce((n, a) => n + a.salesCents, 0)).toBe(rep.salesCents);
    expect(rep.methods.reduce((n, m) => n + m.cents, 0)).toBe(rep.salesCents);
    expect(rep.refundsCents).toBeGreaterThan(0); expect(rep.netCents).toBe(rep.salesCents - rep.refundsCents);
    expect(rep.areas.map((a) => a.key)).toEqual(expect.arrayContaining(["LUDOTECA", "CAFETERIA", "ADICIONALES"]));
    expect(rep.methods.find((m) => m.code === "YAPE")?.cents).toBe(3000);                        // Yape y Plin por separado
    expect(rep.methods.find((m) => m.code === "PLIN")?.cents).toBe(2000);
    expect(rep.workers[0]!.name).toBe("Ana Cajera");
    expect(rep.days).toHaveLength(1);
    // una venta ANTERIOR a la migración (sin filas de reparto ni de pago) se reparte con la misma regla y no se pierde
    const old = await mk(A, "Producto viejo", { stock: 5, price: 900 });
    const s = await sale(A, uA, [{ productId: old.id, quantity: 1 }]);
    await db.salePayment.deleteMany({ where: { tenantId: A, saleId: s.saleId } }); await db.saleArea.deleteMany({ where: { tenantId: A, saleId: s.saleId } });
    const rep2 = await areaReport(A, day, day);
    expect(rep2.salesCents).toBe(rep.salesCents + 900);
    expect(rep2.areas.find((a) => a.key === "CAFETERIA")!.salesCents).toBe(rep.areas.find((a) => a.key === "CAFETERIA")!.salesCents + 900);
    expect(rep2.methods.find((m) => m.code === "EFECTIVO")!.cents).toBe(rep.methods.find((m) => m.code === "EFECTIVO")!.cents + 900);
    // el turno abierto: totales por área
    expect((await sessionAreas(A, (await getOpenSession(A))!.id)).reduce((n, a) => n + a.cents, 0)).toBe(rep2.salesCents);
    // aislamiento
    expect((await areaReport(B, day, day)).salesCents).toBe((await db.sale.aggregate({ where: { tenantId: B }, _sum: { totalCents: true } }))._sum.totalCents ?? 0);
  }, 120000);

  it("las devoluciones de ventas restan de los ingresos del reporte financiero (total, tipo de venta, medio y día) y del dashboard", async () => {
    const day = limaDate();
    const rep = await getReport(A, day, day, "DAY");
    const sales = await db.sale.aggregate({ where: { tenantId: A }, _sum: { totalCents: true } });
    const refunds = await db.saleRefund.aggregate({ where: { tenantId: A }, _sum: { amountCents: true } });
    expect(refunds._sum.amountCents).toBeGreaterThan(0);
    expect(rep.income.totalCents).toBe((sales._sum.totalCents ?? 0) - (refunds._sum.amountCents ?? 0));
    expect(rep.income.refundsCents).toBe(refunds._sum.amountCents);
    expect(rep.income.byMethod.cash + rep.income.byMethod.yapePlin + rep.income.byMethod.card + rep.income.byMethod.transfer).toBe(rep.income.totalCents);
    expect(rep.periods.reduce((n, p) => n + p.incomeCents, 0)).toBe(rep.income.totalCents);
    const t = await db.tenant.findFirstOrThrow({ where: { id: A } });
    const d = await getDashboard(A, dashboardPlan("OWNER", t.modules).widgets);
    expect(d.revenue?.totalCents).toBe(rep.income.totalCents);
  }, 120000);

  // ---------- Mesas y comandas ----------
  it("una comanda por mesa: confirma, descuenta inventario por receta UNA vez, fluye por estados y la cocina la ve", async () => {
    const waffle = await mk(A, "Waffle", { price: 1200 });
    const masa = await mk(A, "Masa", { stock: 600, unit: "g" }), top = await mk(A, "Topping", { stock: 200, unit: "g" });
    await saveRecipe(A, uA, waffle.id, [{ ingredientId: masa.id, quantity: 60 }, { ingredientId: top.id, quantity: 20 }], null, true);
    const t = await tableOf(A, "M-1");
    const k = key();
    const o = await createOrder({ tenantId: A, userId: uA, service: { kind: "TABLE", tableId: t }, items: [{ productId: waffle.id, quantity: 2, notes: "sin nueces" }], idempotencyKey: k });
    expect(o).toMatchObject({ number: expect.any(Number), duplicate: false });
    expect(await stock(masa.id)).toBe(480); expect(await stock(top.id)).toBe(160);
    expect(await createOrder({ tenantId: A, userId: uA, service: { kind: "TABLE", tableId: t }, items: [{ productId: waffle.id, quantity: 2 }], idempotencyKey: k })).toMatchObject({ orderId: o.orderId, duplicate: true });      // doble envío
    expect(await stock(masa.id)).toBe(480);
    const rs = await Promise.allSettled([1, 2, 3].map(() => createOrder({ tenantId: A, userId: uA, service: { kind: "TABLE", tableId: t }, items: [{ productId: waffle.id, quantity: 1 }], idempotencyKey: `${k}-x` })));
    expect(rs.filter((x) => x.status === "fulfilled")).toHaveLength(3);                                                                                            // todas devuelven la misma comanda
    const second = (rs[0] as PromiseFulfilledResult<{ orderId: string }>).value.orderId;
    expect(new Set(rs.map((x) => (x as PromiseFulfilledResult<{ orderId: string }>).value.orderId)).size).toBe(1);
    expect(await stock(masa.id)).toBe(420);                                                                                                                         // …y solo una descontó
    const card = (await kitchenBoard(A)).find((c) => c.id === o.orderId)!;
    expect(card).toMatchObject({ status: "CONFIRMED", place: "Mesa M-1" }); expect(card.items[0]).toMatchObject({ description: "Waffle", quantity: 2, notes: "sin nueces" });
    expect((await tableMap(A)).tables.find((x) => x.id === t)!.state).toBe("ORDER_PENDING");
    // flujo
    await expect(advanceOrder({ tenantId: A, userId: uK, orderId: o.orderId, expect: "PREPARING" })).rejects.toThrow(/ya está «Confirmado»/);
    expect(await advanceOrder({ tenantId: A, userId: uK, orderId: o.orderId, expect: "CONFIRMED" })).toEqual({ status: "PREPARING" });
    expect((await tableMap(A)).tables.find((x) => x.id === t)!.state).toBe("PREPARING");
    // dos cocineros a la vez: solo uno avanza
    const two = await Promise.allSettled([advanceOrder({ tenantId: A, userId: uK, orderId: o.orderId, expect: "PREPARING" }), advanceOrder({ tenantId: A, userId: uA, orderId: o.orderId, expect: "PREPARING" })]);
    expect(two.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await tableMap(A)).tables.find((x) => x.id === t)!.state).toBe("READY");
    await advanceOrder({ tenantId: A, userId: uA, orderId: o.orderId });
    await expect(advanceOrder({ tenantId: A, userId: uA, orderId: o.orderId })).rejects.toThrow(/ya no avanza/);
    for (let i = 0; i < 3; i++) await advanceOrder({ tenantId: A, userId: uA, orderId: second });                                                                    // la otra comanda de la mesa también se entrega
    expect((await kitchenBoard(A)).some((c) => c.id === o.orderId)).toBe(false);                                                                                      // entregada: sale de cocina
    expect((await tableMap(A)).tables.find((x) => x.id === t)!.state).toBe("OCCUPIED");
    const ev = await db.posOrderEvent.findMany({ where: { tenantId: A, orderId: o.orderId }, orderBy: { createdAt: "asc" } });
    expect(ev.map((e) => e.toStatus)).toEqual(["RECEIVED", "CONFIRMED", "PREPARING", "READY", "DELIVERED"]);
    await expectDbRejection(db.posOrderEvent.updateMany({ where: { tenantId: A }, data: { note: "x" } }), /no se edita/);
    const mv = await listMovements(A, { productId: masa.id });
    expect(mv[0]).toMatchObject({ kind: "CONSUMPTION", sourceType: "ACCOUNT_LINE" });
  }, 120000);

  it("una comanda con un producto sin stock falla ENTERA (ningún ítem ni cuenta a medias) y otro establecimiento no puede usar mesas ni productos ajenos", async () => {
    const t = await tableOf(A, "M-2"), tB = await saveTable(B, uB, { name: "M-2", zone: null, capacity: 2, posX: 1, posY: 1, shape: "ROUND" });
    const ok = await mk(A, "Galletón", { stock: 5, price: 400 }), poco = await mk(A, "Brownie", { stock: 1, price: 600 });
    const before = await db.posOrder.count({ where: { tenantId: A } });
    await expect(order(A, uA, t, [{ productId: ok.id, quantity: 2 }, { productId: poco.id, quantity: 3 }])).rejects.toThrow(/Stock insuficiente/);
    expect(await stock(ok.id)).toBe(5); expect(await db.posOrder.count({ where: { tenantId: A } })).toBe(before);
    expect((await tableMap(A)).tables.find((x) => x.id === t)!.state).toBe("FREE");                                                       // ni siquiera quedó la cuenta abierta
    await expect(order(A, uA, tB, [{ productId: ok.id, quantity: 1 }])).rejects.toThrow(/Mesa no válida/);
    const prodB = await mk(B, "Ajeno", { stock: 5, price: 100 });
    await expect(order(A, uA, t, [{ productId: prodB.id, quantity: 1 }])).rejects.toThrow(/Producto no válido/);
    await expect(createOrder({ tenantId: A, userId: uA, service: { kind: "TABLE", tableId: t }, items: [], idempotencyKey: key() })).rejects.toThrow(/al menos un producto/);
    await expect(createOrder({ tenantId: A, userId: uA, service: { kind: "TABLE", tableId: t }, items: [{ productId: ok.id, quantity: 0 }], idempotencyKey: key() })).rejects.toThrow(/Cantidad inválida/);
    // un producto agotado a mano no se pide
    await updateProduct(A, uA, ok.id, input({ name: "Galletón", priceCents: 400, availability: "SOLD_OUT" }));
    await expect(order(A, uA, t, [{ productId: ok.id, quantity: 1 }])).rejects.toThrow(/no está disponible/);
  }, 120000);

  it("cancelar: antes de preparar lo puede hacer cualquiera y devuelve el inventario; en preparación exige autorización; entregada no se cancela", async () => {
    const p = await mk(A, "Empanada", { stock: 20, price: 700 });
    const t = await tableOf(A, "M-3");
    const o1 = await order(A, uA, t, [{ productId: p.id, quantity: 3 }]);
    expect(await stock(p.id)).toBe(17);
    await expect(cancelOrder({ tenantId: A, userId: uK, orderId: o1.orderId, reason: "ab", canAuthorize: false })).rejects.toThrow(/motivo/);
    await cancelOrder({ tenantId: A, userId: uK, orderId: o1.orderId, reason: "El cliente se fue", canAuthorize: false });
    expect(await stock(p.id)).toBe(20);
    expect(await db.posOrder.findFirstOrThrow({ where: { id: o1.orderId } })).toMatchObject({ status: "CANCELLED", cancelReason: "El cliente se fue", authorizedById: null });
    await expect(cancelOrder({ tenantId: A, userId: uK, orderId: o1.orderId, reason: "otra vez", canAuthorize: false })).rejects.toThrow(/ya estaba cancelada/);
    const o2 = await order(A, uA, t, [{ productId: p.id, quantity: 2 }]);
    await advanceOrder({ tenantId: A, userId: uK, orderId: o2.orderId });                                                                // en preparación
    await expect(cancelOrder({ tenantId: A, userId: uK, orderId: o2.orderId, reason: "Se equivocó", canAuthorize: false })).rejects.toThrow(/autorización de un administrador/);
    expect(await stock(p.id)).toBe(18);
    await cancelOrder({ tenantId: A, userId: uA, orderId: o2.orderId, reason: "Se equivocó", canAuthorize: true });
    expect(await stock(p.id)).toBe(20);
    expect(await db.posOrder.findFirstOrThrow({ where: { id: o2.orderId } })).toMatchObject({ status: "CANCELLED", authorizedById: uA });
    const o3 = await order(A, uA, t, [{ productId: p.id, quantity: 1 }]);
    for (let i = 0; i < 3; i++) await advanceOrder({ tenantId: A, userId: uA, orderId: o3.orderId });
    await expect(cancelOrder({ tenantId: A, userId: uA, orderId: o3.orderId, reason: "Ya entregada", canAuthorize: true })).rejects.toThrow(/ya fue entregada/);
    expect((await kitchenBoard(A)).some((c) => [o1.orderId, o2.orderId, o3.orderId].includes(c.id))).toBe(false);
    // anular un ítem: devuelve su inventario; el último ítem cancela la comanda
    const q = await mk(A, "Churro", { stock: 10, price: 300 });
    const o4 = await order(A, uA, t, [{ productId: p.id, quantity: 1 }, { productId: q.id, quantity: 2 }]);
    const items = await db.posOrderItem.findMany({ where: { tenantId: A, orderId: o4.orderId }, orderBy: { description: "asc" } });
    expect(await cancelOrderItem({ tenantId: A, userId: uA, itemId: items.find((i) => i.productId === q.id)!.id, reason: "Sin churros", canAuthorize: false })).toMatchObject({ cancelled: false });
    expect(await stock(q.id)).toBe(10);
    expect((await kitchenBoard(A)).find((c) => c.id === o4.orderId)!.items.map((i) => i.description)).toEqual(["Empanada"]);                // el ítem anulado ya no se ve en cocina
    expect(await cancelOrderItem({ tenantId: A, userId: uA, itemId: items.find((i) => i.productId === p.id)!.id, reason: "Sin empanada", canAuthorize: false })).toMatchObject({ cancelled: true });
    expect((await db.posOrder.findFirstOrThrow({ where: { id: o4.orderId } })).status).toBe("CANCELLED");
  }, 120000);

  it("dividir, unir, transferir y pedir la cuenta; cobrar cada cuenta aparte con pagos mixtos; las ventas de mesa se reparten en áreas", async () => {
    const a = await mk(A, "Pizza", { stock: 20, price: 3000 }), b = await mk(A, "Gaseosa", { stock: 20, price: 500 }), c = await mk(A, "Postre", { stock: 20, price: 800 });
    const t1 = await tableOf(A, "M-4"), t2 = await tableOf(A, "M-5");
    const o = await order(A, uA, t1, [{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 2 }, { productId: c.id, quantity: 1 }]);
    const d0 = (await tabDetail(A, o.accountId))!;
    expect(d0.totalCents).toBe(6000 + 1000 + 800); expect(d0.account.label).toBe("Mesa M-4");
    // dividir: la gaseosa y el postre pasan a una cuenta nueva
    const lineB = d0.lines.find((l) => l.productId === b.id)!, lineC = d0.lines.find((l) => l.productId === c.id)!;
    const sp = await splitTab(A, uA, o.accountId, [lineB.id, lineC.id]);
    expect(sp.movedCents).toBe(1800); expect(sp.label).toBe("Mesa M-4 · cuenta 2");
    expect((await tabDetail(A, o.accountId))!.totalCents).toBe(6000); expect((await tabDetail(A, sp.accountId))!.totalCents).toBe(1800);
    expect((await db.accountMove.findMany({ where: { tenantId: A, toAccountId: sp.accountId } })).map((m) => m.kind)).toEqual(["SPLIT", "SPLIT"]);
    await expect(splitTab(A, uA, o.accountId, (await tabDetail(A, o.accountId))!.lines.map((l) => l.id))).rejects.toThrow(/al menos un cargo/);
    await expect(splitTab(A, uA, o.accountId, [lineB.id])).rejects.toThrow(/no pertenece/);                                        // ya no está en esa cuenta
    await expect(splitTab(B, uB, o.accountId, [lineB.id])).rejects.toThrow();                                                       // otro establecimiento
    // mover un cargo sin dejar registro lo impide la base de datos
    await expectDbRejection(db.accountLine.updateMany({ where: { id: lineB.id, tenantId: A }, data: { accountId: o.accountId } }), /cambia de cuenta/);
    expect((await tableMap(A)).tables.find((x) => x.id === t1)!.tabs).toHaveLength(2);
    // pedir la cuenta, transferir de mesa
    await requestBill(A, uA, o.accountId);
    expect((await tableMap(A)).tables.find((x) => x.id === t1)!.state).toBe("BILL_REQUESTED");
    await transferTab(A, uA, sp.accountId, t2);
    expect((await tabDetail(A, sp.accountId))!.account.label).toBe("Mesa M-5");
    expect((await tableMap(A)).tables.find((x) => x.id === t2)!.tabs.map((x) => x.accountId)).toEqual([sp.accountId]);
    await expect(transferTab(A, uA, sp.accountId, t2)).rejects.toThrow(/ya está en esa mesa/);
    // varias cuentas en una mesa: la comanda debe indicar a cuál
    await order(A, uA, t2, [{ productId: b.id, quantity: 1 }]);                                                                    // la mesa 5 tiene una sola cuenta: va a ella
    expect((await tabDetail(A, sp.accountId))!.totalCents).toBe(2300);
    // unir de nuevo
    const merged = await mergeTabs(A, uA, sp.accountId, o.accountId);
    expect(merged).toMatchObject({ lines: 3, movedCents: 2300 });
    expect((await tabDetail(A, o.accountId))!.totalCents).toBe(8300);
    expect((await db.account.findFirstOrThrow({ where: { id: sp.accountId } })).status).toBe("CLOSED");
    await expect(mergeTabs(A, uA, sp.accountId, o.accountId)).rejects.toThrow(/ya está cerrada/);
    await expect(mergeTabs(A, uA, o.accountId, o.accountId)).rejects.toThrow(/dos cuentas distintas/);
    // cobrar con pago mixto, una sola venta, y la cuenta se cierra
    const base = await db.sale.count({ where: { tenantId: A } });
    const k = key();
    const paid = await settleTab({ tenantId: A, userId: uA, accountId: o.accountId, idempotencyKey: k, pay: { ...cash, lines: [{ code: "YAPE", amountCents: 5000 }, { code: "EFECTIVO", amountCents: null }] } });
    expect(paid.totalCents).toBe(8300);
    await expect(settleTab({ tenantId: A, userId: uA, accountId: o.accountId, idempotencyKey: key(), pay: cash })).rejects.toThrow(/no encontrada o ya cerrada/);
    expect(await db.sale.count({ where: { tenantId: A } })).toBe(base + 1);
    const row = await db.sale.findFirstOrThrow({ where: { id: paid.saleId } });
    expect([row.cashCents, row.yapePlinCents]).toEqual([3300, 5000]);
    expect(Object.fromEntries((await db.saleArea.findMany({ where: { tenantId: A, saleId: paid.saleId } })).map((x) => [x.areaKey, x.amountCents]))).toEqual({ CAFETERIA: 8300 });
    // el inventario no se descontó otra vez al cobrar
    expect(await stock(a.id)).toBe(18);
    expect((await tableMap(A)).tables.find((x) => x.id === t1)!.state).toBe("FREE");
    // una cuenta sin cargos se cierra sin cobro
    const o5 = await order(A, uA, t1, [{ productId: c.id, quantity: 1 }]);
    await cancelOrder({ tenantId: A, userId: uA, orderId: o5.orderId, reason: "Pedido de prueba", canAuthorize: true });
    await closeEmptyTab(A, uA, o5.accountId);
    expect((await db.account.findFirstOrThrow({ where: { id: o5.accountId } })).status).toBe("CLOSED");
  }, 120000);

  it("para llevar y mostrador abren su propia cuenta; el cobro con una comanda aún en cocina no la detiene; se rechaza cobrar con el turno cerrado", async () => {
    const p = await mk(A, "Sándwich mixto", { stock: 20, price: 900 });
    const o = await createOrder({ tenantId: A, userId: uA, service: { kind: "TAKEAWAY", customerName: "Luis" }, items: [{ productId: p.id, quantity: 2 }], idempotencyKey: key() });
    const c = await createOrder({ tenantId: A, userId: uA, service: { kind: "COUNTER" }, items: [{ productId: p.id, quantity: 1 }], idempotencyKey: key() });
    const loose = (await tableMap(A)).loose;
    expect(loose.map((x) => x.label)).toEqual(expect.arrayContaining([expect.stringMatching(/^Para llevar #\d+ · Luis$/), expect.stringMatching(/^Mostrador #\d+$/)]));
    expect((await kitchenBoard(A)).find((x) => x.id === o.orderId)!.place).toBe("Para llevar · Luis");
    const s = await settleTab({ tenantId: A, userId: uA, accountId: o.accountId, idempotencyKey: key(), pay: cash });          // pagado por adelantado
    expect(s.totalCents).toBe(1800);
    expect((await kitchenBoard(A)).some((x) => x.id === o.orderId)).toBe(true);                                                  // sigue en cocina
    await expect(cancelOrder({ tenantId: A, userId: uA, orderId: o.orderId, reason: "Ya pagada", canAuthorize: true })).rejects.toThrow(/ya se cobró/);
    await advanceOrder({ tenantId: A, userId: uK, orderId: o.orderId });
    expect(await openTabs(A)).toEqual(expect.arrayContaining([expect.objectContaining({ accountId: c.accountId })]));
    // cerrar el turno: ya no se cobra
    const cur = (await getOpenSession(A))!;
    await db.cashRegisterSession.updateMany({ where: { id: cur.id }, data: { status: "CLOSED", closedAt: new Date() } });
    await expect(settleTab({ tenantId: A, userId: uA, accountId: c.accountId, idempotencyKey: key(), pay: cash })).rejects.toThrow(/turno de caja abierto/);
    await db.cashRegisterSession.updateMany({ where: { id: cur.id }, data: { status: "OPEN", closedAt: null } });
  }, 120000);

  it("mesas: no se repiten nombres, no se desactiva una con cuenta abierta y cada establecimiento ve solo las suyas", async () => {
    const t = await tableOf(A, "M-6");
    await expect(tableOf(A, "M-6")).rejects.toThrow(/Ya existe una mesa/);
    await expect(saveTable(A, uA, { name: "M-7", zone: null, capacity: 99, posX: 1, posY: 1, shape: "SQUARE" })).rejects.toThrow(/capacidad/);
    await createOrder({ tenantId: A, userId: uA, service: { kind: "TABLE", tableId: t }, items: [{ productId: (await mk(A, "Snack", { stock: 5, price: 100 })).id, quantity: 1 }], idempotencyKey: key() });
    await expect(setTableActive(A, uA, t, false)).rejects.toThrow(/cuenta abierta/);
    await expect(setTableActive(B, uB, t, false)).rejects.toThrow(/no encontrada/);
    expect((await listTables(B)).some((x) => x.id === t)).toBe(false);
  }, 120000);

  it("cargar la cuenta de la mesa a la sesión de un menor o a un evento: los cargos pasan con su registro, el inventario no se vuelve a descontar y se cobra junto con la salida", async () => {
    const p = await mk(A, "Jugo naranja", { stock: 20, price: 600 });
    const t = await tableOf(A, "M-8");
    const o = await order(A, uA, t, [{ productId: p.id, quantity: 3 }]);
    expect(await stock(p.id)).toBe(17);
    const sid = await mkSession(A, uA, 30);
    const targets = await chargeTargets(A, ["PLAYGROUND", "RESERVATIONS"]);
    expect(targets.some((x) => x.value === `SESSION:${sid}`)).toBe(true);
    await expect(chargeTabTo(B, uB, o.accountId, { type: "SESSION", id: sid })).rejects.toThrow();                   // otro establecimiento
    const moved = await chargeTabTo(A, uA, o.accountId, { type: "SESSION", id: sid });
    expect(moved.lines).toBe(1);
    expect(await stock(p.id)).toBe(17);
    expect((await db.account.findFirstOrThrow({ where: { id: o.accountId } })).status).toBe("CLOSED");
    expect((await tableMap(A)).tables.find((x) => x.id === t)!.state).not.toBe("BILL_REQUESTED");
    await expect(chargeTabTo(A, uA, o.accountId, { type: "SESSION", id: sid })).rejects.toThrow(/ya está cerrada/);
    const q = await quotePlayground(A, sid);
    expect(q.items.find((i) => i.kind === "PRODUCT")).toMatchObject({ description: "Jugo naranja", quantity: 3, totalCents: 1800 });
    // V2-16: con la comanda todavía en cocina NO se cobra la salida; entregada, sí
    await expect(checkoutPlayground({ tenantId: A, userId: uA, sessionId: sid, pay: cash, pickup: { kind: "GUARDIAN", refId: "x", name: "Mamá" } })).rejects.toThrow(/sin entregar/);
    for (let i = 0; i < 3; i++) await advanceOrder({ tenantId: A, userId: uA, orderId: o.orderId });          // confirmada → en preparación → lista → entregada
    const r = await checkoutPlayground({ tenantId: A, userId: uA, sessionId: sid, pay: cash, pickup: { kind: "GUARDIAN", refId: "x", name: "Mamá" } });
    expect(Object.fromEntries((await db.saleArea.findMany({ where: { tenantId: A, saleId: r.saleId } })).map((a) => [a.areaKey, a.amountCents]))).toMatchObject({ CAFETERIA: 1800 });
    // la comanda sigue su camino aunque la cuenta cambió de lugar (ya entregada: sale del tablero de cocina)
    expect((await kitchenBoard(A)).find((c) => c.id === o.orderId)).toBeUndefined();
    // una cuenta de mesa nunca se cobra por el camino de apoderados ni al revés
    const t2 = await tableOf(A, "M-9"); const o2 = await order(A, uA, t2, [{ productId: p.id, quantity: 1 }]);
    const { settleStandaloneAccount } = await import("@/lib/billing/service");
    await expect(settleStandaloneAccount({ tenantId: A, userId: uA, accountId: o2.accountId, pay: cash, idempotencyKey: key() })).rejects.toThrow(/se cobra desde Cafetería/);
    const { addStandaloneLine, openStandaloneAccount, listStandaloneAccounts } = await import("@/lib/accounts/service");
    await expect(addStandaloneLine({ tenantId: A, userId: uA, accountId: o2.accountId, input: { kind: "PRODUCT", productId: p.id, quantity: 1 } })).rejects.toThrow(/con una comanda/);
    expect((await listStandaloneAccounts(A, "OPEN")).some((a) => a.id === o2.accountId)).toBe(false);
    const g = await openStandaloneAccount({ tenantId: A, userId: uA, kind: "GROUP", label: "Grupo normal" });
    await expect(settleTab({ tenantId: A, userId: uA, accountId: g, pay: cash, idempotencyKey: key() })).rejects.toThrow(/no encontrada o ya cerrada/);
    // transferir a una mesa que ya tiene una cuenta: queda numerada
    const t3 = await tableOf(A, "M-10"); await order(A, uA, t3, [{ productId: p.id, quantity: 1 }]);
    await transferTab(A, uA, o2.accountId, t3);
    expect((await tabDetail(A, o2.accountId))!.account.label).toBe("Mesa M-10 · cuenta 2");
  }, 120000);

  // ---------- Kits de eventos con el motor de inventario ----------
  it("los kits de evento usan el motor de inventario: movimiento etiquetado como consumo con su origen, recetas incluidas, sin descuento doble y con faltante registrado", async () => {
    const pack = await mk(A, "Pack cumpleaños", { price: 5000 });
    const globo = await mk(A, "Globos", { stock: 100 }), pastel = await mk(A, "Pastel", { stock: 2, price: 9000 });
    await saveRecipe(A, uA, pack.id, [{ ingredientId: globo.id, quantity: 10 }], null, true);
    const date = new Date(Date.now() + 25 * 86400000).toISOString().slice(0, 10);
    const rv = await db.reservation.create({ data: { tenantId: A, serviceType: "CUMPLEANOS", contactName: "Fam. Kit", date, startTime: "15:00", endTime: "17:00", attendees: 10, totalAmountCents: 20_000, createdById: uA } });
    await db.reservationLine.create({ data: { tenantId: A, reservationId: rv.id, kind: "PACKAGE", name: "Paquete", quantity: 3, unitPriceCents: 5000, totalCents: 15_000, kit: [{ productId: pack.id, quantity: 1 }, { productId: pastel.id, quantity: 1 }] } });
    const r = await db.$transaction(async (tx) => consumeKits(tx as never, A, uA, rv.id, date));
    expect(r.consumed).toBe(3 + 2);                                                                                                // 3 packs (por receta) + 2 pasteles (había 2 de los 3)
    expect(await stock(globo.id)).toBe(100 - 30);                                                                                  // receta del pack: 3 packs × 10 globos
    expect(await stock(pastel.id)).toBe(0);                                                                                        // había 2 de los 3 necesarios
    expect(r.shortages).toEqual(["Pastel: faltaron 1"]);
    const mv = await listMovements(A, { productId: pastel.id });
    expect(mv[0]).toMatchObject({ kind: "CONSUMPTION", type: "OUT", quantity: 2, sourceType: "EVENT_KIT" });
    const mvG = await listMovements(A, { productId: globo.id });
    expect(mvG[0]).toMatchObject({ kind: "CONSUMPTION", quantity: 30, sourceType: "EVENT_KIT" });
    expect(await db.stockConsumption.count({ where: { tenantId: A, productId: pack.id, sourceType: "EVENT_KIT" } })).toBe(1);
    const again = await db.$transaction(async (tx) => consumeKits(tx as never, A, uA, rv.id, date));
    expect(again).toMatchObject({ consumed: 0 }); expect(await stock(globo.id)).toBe(70); expect(await stock(pastel.id)).toBe(0);   // no se descuenta dos veces
  }, 120000);
});
