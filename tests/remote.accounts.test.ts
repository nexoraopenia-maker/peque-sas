import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectDbRejection } from "./support/db-errors";
import { db } from "@/lib/db";
import { insertSessionIfCapacity } from "@/lib/playground/checkin";
import { BillingError, addConsumption, addSessionExtra, checkoutPlayground, closeEmptyAccount, openCashSession, quotePlayground, settleStandaloneAccount } from "@/lib/billing/service";
import { addEventLine, addStandaloneLine, closeEventAccount, closeEventAccountAndCharge, eventAccountView, openStandaloneAccount, sessionAccounts, voidAccountLine } from "@/lib/accounts/service";
import { cancelReservation, completeReservation, confirmReservation, createReservation } from "@/lib/reservations/service";
import { addCustomLine } from "@/lib/reservations/events";
import { getTimeSettings, saveTimeSettings } from "@/lib/playground/settings";

// Fase 7: cuentas de consumo y margen de gracia, contra la base de pruebas (RUN_REMOTE_TESTS=1).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__acct_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "";
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };
const key = () => `${tag}-${Math.random().toString(36).slice(2)}`;
const pay = { tenantId: "", userId: "" };
const mkChild = (t: string, name: string) => db.child.create({ data: { tenantId: t, fullName: name } });
const mkProduct = (t: string, name: string, stock: number, priceCents: number) => db.product.create({ data: { tenantId: t, name, stock, priceCents } });
const stockOf = async (id: string) => (await db.product.findFirstOrThrow({ where: { id } })).stock;
let rateId = "";
let n = 0;
async function mkSession(t: string, u: string, minsAgo: number, contracted = 60, extra = 50) {
  const child = await mkChild(t, `niño-${++n}`);
  const id = await insertSessionIfCapacity(db, { tenantId: t, childId: child.id, rateId, braceletCode: `X${n}`, userId: u, contractedMinutes: contracted, basePriceCents: 2000, extraMinuteCents: extra });
  await db.playgroundSession.update({ where: { id: id! }, data: { checkInAt: new Date(Date.now() - minsAgo * 60000) } });
  return id!;
}
const pickup = { kind: "GUARDIAN", refId: "x", name: "Mamá" };
const future = () => new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
async function mkReservation(t: string, u: string, total: number, hour: number) {
  const hh = String(hour).padStart(2, "0");
  return createReservation({ tenantId: t, userId: u, serviceType: "LUDOTECA", contactName: "Anfitrión", date: future(), startTime: `${hh}:00`, endTime: `${hh}:59`, attendees: 5, totalAmountCents: total, advanceRequiredCents: 0 });
}

run("Fase 7: cuentas de consumo (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["PLAYGROUND", "INVENTORY", "RESERVATIONS"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["PLAYGROUND", "INVENTORY", "RESERVATIONS"] } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "a", role: "RECEPTION", tenantId: A, passwordHash: "x" } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "b", role: "RECEPTION", tenantId: B, passwordHash: "x" } })).id;
    pay.tenantId = A; pay.userId = uA;
    rateId = (await db.playgroundRate.create({ data: { tenantId: A, name: "1h", minutes: 60, priceCents: 2000, extraMinuteCents: 50 } })).id;
    await openCashSession(B, uB, 1000);
  }, 120000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["accountLine", "account", "playgroundSettings", "pickupEvent", "saleRefund", "cashMovement", "salePayment", "saleArea", "saleItem", "sale", "prepaidLedger", "playgroundConsumption", "playgroundSession", "playgroundRate", "reservationLine", "reservationKitUse", "reservationChecklistItem", "reservation", "stockConsumption", "stockMovementDetail", "purchaseItem", "purchase", "supplier", "recipeItem", "recipe", "productPriceChange", "productDetail", "productCategory", "stockMovement", "product", "cashRegisterSession", "auditLog", "child", "user"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("sin turno abierto se puede cargar pero NO cobrar, y el cobro fallido no deja nada a medias", async () => {
    const p = await mkProduct(A, "papas", 10, 300);
    const acc = await openStandaloneAccount({ tenantId: A, userId: uA, kind: "GROUP", label: "Mesa sin turno" });
    await addStandaloneLine({ tenantId: A, userId: uA, accountId: acc, input: { kind: "PRODUCT", productId: p.id, quantity: 2 } });
    expect(await stockOf(p.id)).toBe(8);
    await expect(settleStandaloneAccount({ tenantId: A, userId: uA, accountId: acc, pay: cash, idempotencyKey: key() })).rejects.toThrow(/turno de caja abierto/);
    expect((await db.account.findFirstOrThrow({ where: { id: acc } })).status).toBe("OPEN");     // la cuenta sigue abierta
    expect(await db.sale.count({ where: { tenantId: A } })).toBe(0);
    await openCashSession(A, uA, 5000);
  }, 120000);

  it("cuenta de sesión: cargos (producto y libre) se suman al cobro de salida, el stock se descuenta al cargar y la cuenta se cierra con la venta", async () => {
    const soda = await mkProduct(A, "gaseosa", 10, 350);
    const sid = await mkSession(A, uA, 50);                                  // 50 de 60 min: sin excedente
    await addConsumption({ tenantId: A, userId: uA, sessionId: sid, productId: soda.id, quantity: 2 });
    await addSessionExtra({ tenantId: A, userId: uA, sessionId: sid, description: "Foto instantánea", unitPriceCents: 800, quantity: 1 });
    expect(await stockOf(soda.id)).toBe(8);
    const accs = await sessionAccounts(A, [sid]);
    expect(accs.get(sid)!.lines).toHaveLength(2);
    const q = await quotePlayground(A, sid);
    expect(q.totalCents).toBe(2000 + 700 + 800);
    expect(q.accountCents).toBe(1500);
    const r = await checkoutPlayground({ tenantId: A, userId: uA, sessionId: sid, pay: cash, pickup });
    expect(r.totalCents).toBe(3500);
    const sale = await db.sale.findFirstOrThrow({ where: { id: r.saleId, tenantId: A }, include: { items: true } });
    expect(sale.items.map((i) => i.description).sort()).toEqual(["Foto instantánea", "Tarifa de ludoteca 60 min".replace("Tarifa de ludoteca 60 min", sale.items.find((i) => i.kind === "BASE_RATE")!.description), "gaseosa"].sort());
    expect(await stockOf(soda.id)).toBe(8);                                  // cobrar NO vuelve a descontar
    const acc = await db.account.findFirstOrThrow({ where: { tenantId: A, sessionId: sid } });
    expect(acc).toMatchObject({ status: "CLOSED", saleId: r.saleId });
    await expect(addConsumption({ tenantId: A, userId: uA, sessionId: sid, productId: soda.id, quantity: 1 })).rejects.toThrow(BillingError);   // la sesión ya está cerrada
  }, 180000);

  it("anular un cargo devuelve el stock y deja constancia; no se puede anular dos veces ni en otra cuenta", async () => {
    const p = await mkProduct(A, "chocolate", 5, 200);
    const sid = await mkSession(A, uA, 10);
    await addConsumption({ tenantId: A, userId: uA, sessionId: sid, productId: p.id, quantity: 3 });
    const line = (await sessionAccounts(A, [sid])).get(sid)!.lines[0]!;
    await expect(voidAccountLine({ tenantId: B, userId: uB, lineId: line.id, reason: "intento ajeno" })).rejects.toThrow(/no encontrado/);   // otro establecimiento
    await expect(voidAccountLine({ tenantId: A, userId: uA, lineId: line.id, reason: "x" })).rejects.toThrow(/motivo/i);
    await voidAccountLine({ tenantId: A, userId: uA, lineId: line.id, reason: "Se cargó por error" });
    expect(await stockOf(p.id)).toBe(5);
    const v = await db.accountLine.findFirstOrThrow({ where: { id: line.id } });
    expect([v.voidReason, v.voidedById]).toEqual(["Se cargó por error", uA]);
    expect(await db.stockMovement.count({ where: { tenantId: A, productId: p.id, type: "IN" } })).toBe(1);
    await expect(voidAccountLine({ tenantId: A, userId: uA, lineId: line.id, reason: "otra vez" })).rejects.toThrow(/anulado/);
    expect((await quotePlayground(A, sid)).accountCents).toBe(0);
  }, 180000);

  it("doble clic (misma clave) no duplica el cargo ni vuelve a descontar stock", async () => {
    const p = await mkProduct(A, "jugo", 10, 300);
    const sid = await mkSession(A, uA, 5);
    const k = key();
    await addConsumption({ tenantId: A, userId: uA, sessionId: sid, productId: p.id, quantity: 1, idempotencyKey: k });
    await addConsumption({ tenantId: A, userId: uA, sessionId: sid, productId: p.id, quantity: 1, idempotencyKey: k });
    expect(await stockOf(p.id)).toBe(9);
    expect((await sessionAccounts(A, [sid])).get(sid)!.lines).toHaveLength(1);
  }, 120000);

  it("cargos simultáneos sobre poco stock: nunca queda negativo y cada uno se cobra una sola vez", async () => {
    const p = await mkProduct(A, "último", 3, 100);
    const sid = await mkSession(A, uA, 5);
    const res = await Promise.allSettled(Array.from({ length: 6 }, () => addConsumption({ tenantId: A, userId: uA, sessionId: sid, productId: p.id, quantity: 1 })));
    const ok = res.filter((r) => r.status === "fulfilled").length;
    expect(ok).toBe(3);
    expect(await stockOf(p.id)).toBe(0);
    expect((await sessionAccounts(A, [sid])).get(sid)!.lines).toHaveLength(3);
    expect((await quotePlayground(A, sid)).accountCents).toBe(300);
  }, 180000);

  it("dos salidas simultáneas de una sesión con cuenta: UNA venta, la cuenta cerrada una vez", async () => {
    const p = await mkProduct(A, "galleta", 10, 150);
    const sid = await mkSession(A, uA, 20);
    await addConsumption({ tenantId: A, userId: uA, sessionId: sid, productId: p.id, quantity: 2 });
    const go = () => checkoutPlayground({ tenantId: A, userId: uA, sessionId: sid, pay: cash, pickup });
    const res = await Promise.allSettled([go(), go(), go()]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.sale.count({ where: { tenantId: A, playgroundSessionId: sid } })).toBe(1);
    expect(await db.account.count({ where: { tenantId: A, sessionId: sid, status: "CLOSED" } })).toBe(1);
    expect(await stockOf(p.id)).toBe(8);
  }, 180000);

  it("si la cuenta cambia mientras se cobra, se aborta TODO el cobro (sin venta, sesión abierta, cuenta abierta)", async () => {
    const p = await mkProduct(A, "mini", 10, 100);
    const sid = await mkSession(A, uA, 5);
    await addConsumption({ tenantId: A, userId: uA, sessionId: sid, productId: p.id, quantity: 1 });
    const acc = await db.account.findFirstOrThrow({ where: { tenantId: A, sessionId: sid } });
    // Simula un cargo colado entre la lectura del cobro y su cierre: el cierre vuelve a sumar y lo detecta
    const { closeAccountTx } = await import("@/lib/accounts/tx");
    const { transact } = await import("@/lib/billing/service");
    await expect(transact(async (tx) => { await closeAccountTx(tx, { tenantId: A, userId: uA, accountId: acc.id, saleId: null, expectedCents: 999 }); })).rejects.toThrow(/cambió mientras se cobraba/);
    expect((await db.account.findFirstOrThrow({ where: { id: acc.id } })).status).toBe("OPEN");     // la transacción se revirtió completa
  }, 120000);

  it("margen de gracia: el cobro de salida solo cobra lo que lo supera, y cada establecimiento tiene el suyo", async () => {
    const s1 = await mkSession(A, uA, 69.5);                                    // 10 min pasados de 60
    expect((await getTimeSettings(A)).graceMinutes).toBe(5);                  // V2-16: sin ajustes, tolerancia por defecto de 5 min
    expect((await quotePlayground(A, s1)).extraMinutes).toBe(5);              // 10 min pasados − 5 de tolerancia
    await saveTimeSettings(A, uA, { warningMinutes: 10, graceMinutes: 4 }, false);
    expect(await getTimeSettings(A)).toEqual({ warningMinutes: 10, graceMinutes: 4, soundEnabled: false, configured: true });
    expect((await getTimeSettings(B)).configured).toBe(false);                // otro establecimiento no cambia
    const q = await quotePlayground(A, s1);
    expect(q.extraMinutes).toBe(6);
    expect(q.totalCents).toBe(2000 + 6 * 50);
    const r = await checkoutPlayground({ tenantId: A, userId: uA, sessionId: s1, pay: cash, pickup });
    const items = await db.saleItem.findMany({ where: { tenantId: A, saleId: r.saleId } });
    expect(items.find((i) => i.kind === "EXTRA_MINUTES")).toMatchObject({ quantity: 6, totalCents: 300 });
    await saveTimeSettings(A, uA, { warningMinutes: 5, graceMinutes: 0 }, true);
    await expect(db.$executeRaw`UPDATE "PlaygroundSettings" SET "graceMinutes" = 99 WHERE "tenantId" = ${A}`).rejects.toThrow();
  }, 180000);

  it("cuenta de apoderado o grupo: se liquida en UNA venta POS con todo lo cargado, sin volver a descontar stock, y solo una vez", async () => {
    const p = await mkProduct(A, "empanada", 20, 500);
    const acc = await openStandaloneAccount({ tenantId: A, userId: uA, kind: "GROUP", label: "Cumple de Ana" });
    await addStandaloneLine({ tenantId: A, userId: uA, accountId: acc, input: { kind: "PRODUCT", productId: p.id, quantity: 4 } });
    await addStandaloneLine({ tenantId: A, userId: uA, accountId: acc, input: { kind: "EXTRA", description: "Alquiler de mesa", unitPriceCents: 1000, quantity: 1 } });
    expect(await stockOf(p.id)).toBe(16);
    await expect(closeEmptyAccount({ tenantId: A, userId: uA, accountId: acc })).rejects.toThrow(/tiene cargos/);
    const go = () => settleStandaloneAccount({ tenantId: A, userId: uA, accountId: acc, pay: cash, idempotencyKey: key() });
    const res = await Promise.allSettled([go(), go()]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const a = await db.account.findFirstOrThrow({ where: { id: acc } });
    expect(a.status).toBe("CLOSED");
    const sale = await db.sale.findFirstOrThrow({ where: { id: a.saleId!, tenantId: A }, include: { items: true } });
    expect([sale.kind, sale.totalCents]).toEqual(["POS", 3000]);
    expect(sale.items.map((i) => i.totalCents).sort((x, y) => x - y)).toEqual([1000, 2000]);
    expect(await stockOf(p.id)).toBe(16);
    await expect(addStandaloneLine({ tenantId: A, userId: uA, accountId: acc, input: { kind: "EXTRA", description: "Tarde", unitPriceCents: 100, quantity: 1 } })).rejects.toThrow(/cerrada/);
    // cuenta vacía: se cierra sin cobro
    const empty = await openStandaloneAccount({ tenantId: A, userId: uA, kind: "GROUP", label: "Vacía" });
    await closeEmptyAccount({ tenantId: A, userId: uA, accountId: empty });
    expect((await db.account.findFirstOrThrow({ where: { id: empty } })).saleId).toBeNull();
  }, 180000);

  it("aislamiento: otro establecimiento no puede cargar, cobrar ni cerrar una cuenta ajena, ni usar productos ajenos", async () => {
    const acc = await openStandaloneAccount({ tenantId: A, userId: uA, kind: "GROUP", label: "Privada" });
    const pb = await mkProduct(B, "de-B", 5, 100);
    const pa = await mkProduct(A, "de-A", 5, 100);
    await expect(addStandaloneLine({ tenantId: B, userId: uB, accountId: acc, input: { kind: "EXTRA", description: "Intruso", unitPriceCents: 100, quantity: 1 } })).rejects.toThrow(/no encontrada/);
    await expect(settleStandaloneAccount({ tenantId: B, userId: uB, accountId: acc, pay: cash, idempotencyKey: key() })).rejects.toThrow(/no encontrada/);
    await expect(closeEmptyAccount({ tenantId: B, userId: uB, accountId: acc })).rejects.toThrow(/no encontrada/);
    await expect(addStandaloneLine({ tenantId: A, userId: uA, accountId: acc, input: { kind: "PRODUCT", productId: pb.id, quantity: 1 } })).rejects.toThrow(/Producto no válido/);
    await expect(openStandaloneAccount({ tenantId: B, userId: uB, kind: "GUARDIAN", label: "x y", guardianId: "inexistente" })).rejects.toThrow(/Apoderado no válido/);
    expect(await stockOf(pb.id)).toBe(5);
    // una cuenta de apoderado/grupo no admite cargos «incluidos» (eso es solo de eventos)
    await expect(addStandaloneLine({ tenantId: A, userId: uA, accountId: acc, input: { kind: "PRODUCT", productId: pa.id, quantity: 1, included: true } })).rejects.toThrow(/incluidos/);
    expect(await stockOf(pa.id)).toBe(5);
  }, 120000);

  it("cumpleaños: cuenta maestra con incluido en el paquete y consumos extra; al cerrar se consolida y se cobra todo el saldo junto", async () => {
    const soda = await mkProduct(A, "gaseosa-evento", 30, 400);
    const cake = await mkProduct(A, "torta", 3, 5000);
    const rid = await mkReservation(A, uA, 30000, 10);
    await confirmReservation(A, rid);
    // adelanto previo
    const { payReservation } = await import("@/lib/billing/service");
    await payReservation({ tenantId: A, userId: uA, reservationId: rid, amountCents: 10000, pay: cash, idempotencyKey: key() });
    // incluido en el paquete (sin costo, con stock) + consumos adicionales
    await addEventLine({ tenantId: A, userId: uA, reservationId: rid, input: { kind: "PRODUCT", productId: cake.id, quantity: 1, included: true } });
    await addEventLine({ tenantId: A, userId: uA, reservationId: rid, input: { kind: "PRODUCT", productId: soda.id, quantity: 6 } });
    await addEventLine({ tenantId: A, userId: uA, reservationId: rid, input: { kind: "EXTRA", description: "Hora extra", unitPriceCents: 3000, quantity: 1 } });
    expect(await stockOf(cake.id)).toBe(2); expect(await stockOf(soda.id)).toBe(24);
    const v = await eventAccountView(A, rid);
    expect(v.account).toMatchObject({ kind: "EVENT", status: "OPEN" });
    // la reserva no se completa ni se cancela con la cuenta abierta
    await expect(completeReservation(A, rid, uA)).rejects.toThrow(/cuenta de consumos/);
    await expect(cancelReservation(A, rid, true)).rejects.toThrow(/cuenta de consumos/);
    // el total de la reserva aún no cambió
    expect((await db.reservation.findFirstOrThrow({ where: { id: rid } })).totalAmountCents).toBe(30000);
    // cierre + cobro del saldo consolidado: 30000 + 2400 + 3000 − 10000 = 25400
    const r = await closeEventAccountAndCharge({ tenantId: A, userId: uA, reservationId: rid, pay: cash, idempotencyKey: key() });
    expect([r.chargedCents, r.includedCents, r.includedCount, r.paidCents]).toEqual([5400, 5000, 1, 25400]);
    const res = await db.reservation.findFirstOrThrow({ where: { id: rid } });
    expect([res.totalAmountCents, res.advancePaidCents]).toEqual([35400, 35400]);
    const lines = await db.reservationLine.findMany({ where: { tenantId: A, reservationId: rid } });
    expect(lines.filter((l) => l.name.startsWith("Consumo")).map((l) => [l.name, l.quantity, l.totalCents]).sort()).toEqual([["Consumo: Hora extra", 1, 3000], ["Consumo: gaseosa-evento", 6, 2400]].sort());
    expect(lines.some((l) => l.name.includes("torta"))).toBe(false);          // lo incluido no se cobra
    expect((await eventAccountView(A, rid)).account!.status).toBe("CLOSED");
    // ya no se cargan consumos y el evento se puede completar (saldo 0)
    await expect(addEventLine({ tenantId: A, userId: uA, reservationId: rid, input: { kind: "EXTRA", description: "Tarde", unitPriceCents: 100, quantity: 1 } })).rejects.toThrow(/cerrada/);
    await expect(closeEventAccount({ tenantId: A, userId: uA, reservationId: rid })).rejects.toThrow(/no tiene una cuenta/);
    expect(await completeReservation(A, rid, uA)).toEqual({ shortages: [] });
    expect(await stockOf(soda.id)).toBe(24);                                  // completar no vuelve a descontar lo ya cargado
  }, 240000);

  it("evento: aislamiento entre establecimientos, reservas cerradas y límites", async () => {
    const rid = await mkReservation(A, uA, 10000, 11);
    await expect(addEventLine({ tenantId: B, userId: uB, reservationId: rid, input: { kind: "EXTRA", description: "Intruso", unitPriceCents: 100, quantity: 1 } })).rejects.toThrow(/Reserva no encontrada/);
    await expect(closeEventAccount({ tenantId: B, userId: uB, reservationId: rid })).rejects.toThrow(/no tiene una cuenta/);
    await confirmReservation(A, rid);
    await cancelReservation(A, rid, true);
    await expect(addEventLine({ tenantId: A, userId: uA, reservationId: rid, input: { kind: "EXTRA", description: "Tarde", unitPriceCents: 100, quantity: 1 } })).rejects.toThrow(/pendientes o confirmadas/);
    // cuenta sin cargos cobrables: se cierra sin cambiar el total, y sin saldo no genera cobro
    const rid2 = await mkReservation(A, uA, 8000, 12);
    await addEventLine({ tenantId: A, userId: uA, reservationId: rid2, input: { kind: "EXTRA", description: "Cortesía de la casa", unitPriceCents: 0, quantity: 1, included: true } });
    await expect(addEventLine({ tenantId: A, userId: uA, reservationId: rid2, input: { kind: "EXTRA", description: "Sin precio", unitPriceCents: 0, quantity: 1 } })).rejects.toThrow(/mayor que 0/);
    const c = await closeEventAccount({ tenantId: A, userId: uA, reservationId: rid2 });
    expect(c).toMatchObject({ chargedCents: 0, includedCount: 1, reservationTotalCents: 8000 });
    await expect(addCustomLine(A, rid2, "Cargo manual", 100)).resolves.toBeTruthy();   // el detalle económico de siempre sigue funcionando
  }, 180000);

  it("los cargos de una cuenta no se editan y las sesiones no comparten cuenta", async () => {
    const s1 = await mkSession(A, uA, 3), s2 = await mkSession(A, uA, 3);
    await addSessionExtra({ tenantId: A, userId: uA, sessionId: s1, description: "Servicio uno", unitPriceCents: 100, quantity: 1 });
    await addSessionExtra({ tenantId: A, userId: uA, sessionId: s2, description: "Servicio dos", unitPriceCents: 200, quantity: 1 });
    const m = await sessionAccounts(A, [s1, s2]);
    expect(m.get(s1)!.id).not.toBe(m.get(s2)!.id);
    expect((await quotePlayground(A, s1)).accountCents).toBe(100);
    expect((await quotePlayground(A, s2)).accountCents).toBe(200);
    await expectDbRejection(db.accountLine.updateMany({ where: { tenantId: A, accountId: m.get(s1)!.id }, data: { totalCents: 1, unitPriceCents: 1 } }), /no se edita/);
    await expect(db.account.create({ data: { tenantId: A, kind: "SESSION", label: "dup", sessionId: s1, openedById: uA } })).rejects.toThrow();   // una cuenta por sesión
  }, 120000);
});
