import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectDbRejection } from "./support/db-errors";
import { db } from "@/lib/db";
import { insertSessionIfCapacity } from "@/lib/playground/checkin";
import { addConsumption, checkoutPlayground, openCashSession, quotePlayground } from "@/lib/billing/service";
import { addMembershipChild, adjustMembership, applicableMembership, cancelMembership, frequentCustomers, listMemberships, listPlans, membershipDetail, payMembership, redeemReward, removeMembershipChild, renewMembership, savePlan, saveReward, saveRule, sellMembership, setPlanActive, setRuleActive, activeMembershipsFor, consumeMembershipTx } from "@/lib/memberships/service";
import { addDays, weekdayOf } from "@/lib/memberships/pure";
import { limaDate } from "@/lib/utils/date";
import { transact } from "@/lib/billing/service";

// V2-4: membresías, paquetes, recompensas y beneficios por frecuencia, contra la base de pruebas.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__mem_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "", rateId = "", n = 0;
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };
const key = () => `${tag}-${Math.random().toString(36).slice(2)}`;
const today = () => limaDate();
const planIn = (o: Record<string, unknown> = {}) => ({ name: `Plan-${Math.random().toString(36).slice(2, 6)}`, kind: "CUSTOM", price: "100", durationDays: "30", visitsIncluded: "", hoursIncluded: "", minutesPerVisit: "", productCredit: "", discountPercent: "0", maxChildren: "1", weekdays: "", benefits: "", restrictions: "", ...o });
const mkChild = (t: string, name = `niño-${++n}`) => db.child.create({ data: { tenantId: t, fullName: name } });
const mkGuardian = async (t: string, kids: string[] = []) => { const g = await db.guardian.create({ data: { tenantId: t, fullName: `Apoderado ${++n}`, dni: `7${String(n).padStart(7, "0")}` } }); for (const c of kids) await db.childGuardian.create({ data: { tenantId: t, childId: c, guardianId: g.id, relationship: "Madre", canPickup: true } }); return g; };
async function mkSession(t: string, u: string, childId: string, minsAgo: number, contracted = 60) {
  const id = await insertSessionIfCapacity(db, { tenantId: t, childId, rateId, braceletCode: `M${++n}`, userId: u, contractedMinutes: contracted, basePriceCents: 2000, extraMinuteCents: 50 });
  await db.playgroundSession.update({ where: { id: id! }, data: { checkInAt: new Date(Date.now() - minsAgo * 60000) } });
  return id!;
}
const pickup = { kind: "GUARDIAN", refId: "x", name: "Mamá" };
const sell = (t: string, u: string, plan: string, kids: string[], o: Partial<Parameters<typeof sellMembership>[0]> = {}) => sellMembership({ tenantId: t, userId: u, planId: plan, childIds: kids, pay: cash, idempotencyKey: key(), ...o });
const mem = (id: string) => db.membership.findFirstOrThrow({ where: { id } });

run("V2-4: membresías, paquetes y fidelización (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["PLAYGROUND", "INVENTORY", "MEMBERSHIPS", "MARKETING"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["PLAYGROUND", "MEMBERSHIPS"] } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Ana Membresías", role: "ADMIN", tenantId: A, passwordHash: "x" } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "b", role: "ADMIN", tenantId: B, passwordHash: "x" } })).id;
    rateId = (await db.playgroundRate.create({ data: { tenantId: A, name: "1h", minutes: 60, priceCents: 2000, extraMinuteCents: 50 } })).id;
    await openCashSession(A, uA, 10_000); await openCashSession(B, uB, 10_000);
  }, 120000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["loyaltyRewardRedemption", "loyaltyReward", "frequencyRule", "membershipLedger", "membershipChild", "membership", "membershipPlan", "saleRefund", "cashMovement", "salePayment", "saleArea", "accountLine", "account", "saleItem", "prepaidLedger", "couponRedemption", "coupon", "loyaltyLedger", "sale", "pickupEvent", "playgroundConsumption", "playgroundSession", "playgroundRate", "stockMovementDetail", "stockMovement", "product", "childGuardian", "child", "guardian", "cashRegisterSession", "auditLog"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.user.deleteMany({ where: { tenantId: { in: [A, B] } } });
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("planes: se crean, no repiten nombre, se editan sin tocar lo ya vendido y se desactivan; cada establecimiento ve los suyos", async () => {
    const id = await savePlan(A, uA, null, planIn({ name: "Mensual libre", durationDays: "30", discountPercent: "10" }));
    await expect(savePlan(A, uA, null, planIn({ name: "Mensual libre" }))).rejects.toThrow(/Ya existe un plan/);
    await expect(savePlan(A, uA, null, planIn({ price: "abc" }))).rejects.toThrow(/Precio inválido/);
    await savePlan(B, uB, null, planIn({ name: "Mensual libre" }));                                                 // el mismo nombre en otro establecimiento sí
    const kid = await mkChild(A);
    const s = await sell(A, uA, id, [kid.id]);
    await savePlan(A, uA, id, planIn({ name: "Mensual libre", price: "500", durationDays: "7", discountPercent: "50" }));
    const m = await mem(s.membershipId);
    expect(m).toMatchObject({ priceCents: 10000, discountPercent: 10, planName: "Mensual libre" });                  // conserva las condiciones de la venta
    expect(m.endsOn).toBe(addDays(today(), 29));
    await expect(savePlan(B, uB, id, planIn())).rejects.toThrow(/Plan no encontrado/);
    await setPlanActive(A, uA, id, false);
    expect((await listPlans(A)).some((p) => p.id === id)).toBe(false); expect((await listPlans(A, true)).some((p) => p.id === id)).toBe(true);
    await expect(sell(A, uA, id, [(await mkChild(A)).id])).rejects.toThrow(/Plan no válido o desactivado/);
    expect(await db.membershipPlan.count({ where: { tenantId: B } })).toBe(1);
  }, 120000);

  it("venta: cobra en caja (área Membresías), copia las condiciones, deja su historial y no se duplica con un doble envío; valida niños y apoderado", async () => {
    const id = await savePlan(A, uA, null, planIn({ name: "Pack 10 visitas", kind: "VISITS", durationDays: "", visitsIncluded: "10", price: "150" }));
    const kid = await mkChild(A), other = await mkChild(B);
    const g = await mkGuardian(A, [kid.id]);
    const k = key();
    const s = await sell(A, uA, id, [kid.id], { guardianId: g.id, idempotencyKey: k });
    expect(await sell(A, uA, id, [kid.id], { guardianId: g.id, idempotencyKey: k })).toMatchObject({ membershipId: s.membershipId, duplicate: true });
    expect(await db.membership.count({ where: { tenantId: A, planId: id } })).toBe(1);
    const m = await mem(s.membershipId);
    expect(m).toMatchObject({ status: "ACTIVE", visitsLeft: 10, minutesLeft: null, endsOn: null, priceCents: 15000, guardianId: g.id });
    const areas = await db.saleArea.findMany({ where: { tenantId: A, saleId: s.saleId! } });
    expect(Object.fromEntries(areas.map((a) => [a.areaKey, a.amountCents]))).toEqual({ MEMBRESIAS: 15000 });
    expect((await db.sale.findFirstOrThrow({ where: { id: s.saleId! } }))).toMatchObject({ kind: "PREPAID_PACKAGE", totalCents: 15000 });
    const d = (await membershipDetail(A, s.membershipId))!;
    expect(d.entries.map((e) => e.type)).toEqual(["PURCHASE"]); expect(d.children.map((c) => c.id)).toEqual([kid.id]); expect(d.state).toBe("ACTIVE");
    await expect(sell(A, uA, id, [kid.id, (await mkChild(A)).id])).rejects.toThrow(/hasta 1 niño/);
    await expect(sell(A, uA, id, [other.id])).rejects.toThrow(/no pertenece/);
    await expect(sell(A, uA, id, [])).rejects.toThrow(/al menos un niño/);
    await expect(sell(A, uA, id, [kid.id], { guardianId: (await mkGuardian(B)).id })).rejects.toThrow(/Apoderado no válido/);
    await expect(sell(A, uA, id, [kid.id], { startsOn: "2020-01-01" })).rejects.toThrow(/fecha de inicio/);
    await expect(sell(B, uB, id, [other.id])).rejects.toThrow(/Plan no válido/);                                    // plan de otro establecimiento
    await expectDbRejection(db.membershipLedger.updateMany({ where: { tenantId: A, membershipId: s.membershipId }, data: { note: "x" } }), /no se edita/);
    await expectDbRejection(db.membership.updateMany({ where: { id: s.membershipId }, data: { priceCents: 1 } }), /no se editan/);
  }, 120000);

  it("pago pendiente: no se usa hasta cobrarla; se cobra una sola vez y se activa", async () => {
    const id = await savePlan(A, uA, null, planIn({ name: "Semanal pendiente", durationDays: "7", price: "60" }));
    const kid = await mkChild(A);
    const s = await sell(A, uA, id, [kid.id], { pay: null });
    expect((await listMemberships(A)).summary.pending).toBeGreaterThanOrEqual(1);
    expect(s.saleId).toBeNull(); expect((await mem(s.membershipId)).status).toBe("PENDING");
    expect(await sell(A, uA, id, [kid.id], { pay: null })).toMatchObject({ membershipId: s.membershipId, duplicate: true });          // doble clic
    expect(await applicableMembership(db as never, A, kid.id, today())).toBeNull();
    const sid = await mkSession(A, uA, kid.id, 30);
    expect((await quotePlayground(A, sid)).items.some((i) => i.description.includes("Membresía"))).toBe(false);
    const k = key();
    const p = await payMembership({ tenantId: A, userId: uA, membershipId: s.membershipId, pay: cash, idempotencyKey: k });
    await expect(payMembership({ tenantId: A, userId: uA, membershipId: s.membershipId, pay: cash, idempotencyKey: key() })).rejects.toThrow(/no tiene un pago pendiente/);
    expect(await mem(s.membershipId)).toMatchObject({ status: "ACTIVE", saleId: p.saleId });
    expect((await quotePlayground(A, sid)).items.some((i) => i.description.includes("Membresía"))).toBe(true);
    expect((await listMemberships(A, { filter: "PENDING" })).rows.some((r) => r.id === s.membershipId)).toBe(false);
  }, 120000);

  it("el cobro de ludoteca con pase ilimitado cubre el bloque (crédito en la venta, área Ludoteca) y la visita queda en el historial UNA vez", async () => {
    const id = await savePlan(A, uA, null, planIn({ name: "Mensual libre 2", durationDays: "30" }));
    const kid = await mkChild(A);
    const s = await sell(A, uA, id, [kid.id]);
    const sid = await mkSession(A, uA, kid.id, 50);
    const q = await quotePlayground(A, sid);
    expect(q.items.map((i) => [i.kind, i.totalCents])).toEqual([["BASE_RATE", 2000], ["PREPAID_CREDIT", -2000]]);
    expect(q.totalCents).toBe(0); expect(q.membership).toMatchObject({ id: s.membershipId, coveredMinutes: 60, visitsUsed: 0 });
    const r = await checkoutPlayground({ tenantId: A, userId: uA, sessionId: sid, pay: cash, pickup });
    expect(r.totalCents).toBe(0);
    const led = await db.membershipLedger.findMany({ where: { tenantId: A, membershipId: s.membershipId, type: "USE" } });
    expect(led).toHaveLength(1); expect(led[0]).toMatchObject({ playgroundSessionId: sid, childId: kid.id, visitsDelta: 0, minutesDelta: 0 });
    await expect(transact((tx) => consumeMembershipTx(tx, { tenantId: A, userId: uA, membershipId: s.membershipId, childId: kid.id, sessionId: sid, saleId: r.saleId, visits: 0, minutes: 0, creditCents: 0, note: "otra vez" }))).rejects.toThrow(/ya descontó su membresía/);
    expect(await db.membershipLedger.count({ where: { tenantId: A, membershipId: s.membershipId, type: "USE" } })).toBe(1);
  }, 120000);

  it("paquete de 3 visitas: cada salida consume UNA; con el saldo en 0 se cobra normal; 2 salidas simultáneas con 1 visita: solo una usa la membresía y la otra falla entera", async () => {
    const id = await savePlan(A, uA, null, planIn({ name: "Pack 3 visitas", kind: "VISITS", durationDays: "", visitsIncluded: "3", maxChildren: "2", shareable: true }));
    const k1 = await mkChild(A), k2 = await mkChild(A);
    const s = await sell(A, uA, id, [k1.id, k2.id]);                                                                 // familiar: hermanos comparten
    for (const left of [2, 1]) {
      const sid = await mkSession(A, uA, k1.id, 40);
      await checkoutPlayground({ tenantId: A, userId: uA, sessionId: sid, pay: cash, pickup });
      expect((await mem(s.membershipId)).visitsLeft).toBe(left);
    }
    // 1 visita y dos hermanos salen a la vez
    const sa = await mkSession(A, uA, k1.id, 40), sb = await mkSession(A, uA, k2.id, 40);
    const rs = await Promise.allSettled([checkoutPlayground({ tenantId: A, userId: uA, sessionId: sa, pay: cash, pickup }), checkoutPlayground({ tenantId: A, userId: uA, sessionId: sb, pay: cash, pickup })]);
    const ok = rs.flatMap((r, i) => (r.status === "fulfilled" ? [i] : []));
    // ambos pueden terminar bien si el segundo ya no encontró saldo al cotizar (se cobra normal); lo imposible es descontar dos veces la misma visita
    expect(ok.length).toBeGreaterThanOrEqual(1);
    const after = await mem(s.membershipId);
    expect(after.visitsLeft).toBe(0);
    expect(await db.membershipLedger.count({ where: { tenantId: A, membershipId: s.membershipId, type: "USE", visitsDelta: -1 } })).toBe(3);
    const totals = await db.sale.findMany({ where: { tenantId: A, playgroundSessionId: { in: [sa, sb] } }, select: { totalCents: true } });
    expect(totals.map((x) => x.totalCents).sort()).toEqual(rs.every((r) => r.status === "fulfilled") ? [0, 2000] : [0]);
    // agotada: la siguiente salida se cobra completa
    const sid = await mkSession(A, uA, k1.id, 40);
    expect((await quotePlayground(A, sid)).totalCents).toBe(2000);
    expect((await listMemberships(A, { filter: "EXPIRED" })).rows.some((r) => r.id === s.membershipId && r.state === "USED_UP")).toBe(true);
  }, 120000);

  it("bolsa de horas: descuenta minutos, cubre solo lo que queda y se agota", async () => {
    const id = await savePlan(A, uA, null, planIn({ name: "Paquete 1.5 h", kind: "HOURS", durationDays: "", hoursIncluded: "1.5" }));
    const kid = await mkChild(A);
    const s = await sell(A, uA, id, [kid.id]);
    expect((await mem(s.membershipId)).minutesLeft).toBe(90);
    let sid = await mkSession(A, uA, kid.id, 40);
    await checkoutPlayground({ tenantId: A, userId: uA, sessionId: sid, pay: cash, pickup });
    expect((await mem(s.membershipId)).minutesLeft).toBe(30);
    sid = await mkSession(A, uA, kid.id, 40);                                                                       // 60 min contratados, quedan 30
    const q = await quotePlayground(A, sid);
    expect(q.items.map((i) => [i.kind, i.totalCents])).toEqual([["BASE_RATE", 2000], ["PREPAID_CREDIT", -1000]]);
    expect(q.totalCents).toBe(1000);
    const r = await checkoutPlayground({ tenantId: A, userId: uA, sessionId: sid, pay: cash, pickup });
    expect(r.totalCents).toBe(1000); expect((await mem(s.membershipId)).minutesLeft).toBe(0);
    const led = await db.membershipLedger.findMany({ where: { tenantId: A, membershipId: s.membershipId, type: "USE" }, orderBy: { createdAt: "asc" } });
    expect(led.map((l) => [l.minutesDelta, l.minutesAfter])).toEqual([[-60, 30], [-30, 0]]);
  }, 120000);

  it("descuento, crédito de cafetería y beneficio por frecuencia: el total nunca es negativo y los beneficios no se suman", async () => {
    const prod = await db.product.create({ data: { tenantId: A, name: "Jugo mem", stock: 50, priceCents: 600 } });
    const id = await savePlan(A, uA, null, planIn({ name: "Combo ludoteca+cafetería", kind: "COMBO", durationDays: "30", visitsIncluded: "", discountPercent: "10", productCredit: "5", minutesPerVisit: "30" }));
    const kid = await mkChild(A);
    const s = await sell(A, uA, id, [kid.id]);
    const sid = await mkSession(A, uA, kid.id, 50);                                                                 // 60 contratados, la membresía cubre 30
    await addConsumption({ tenantId: A, userId: uA, sessionId: sid, productId: prod.id, quantity: 2 });            // 12.00 en productos
    const q = await quotePlayground(A, sid);
    // base 20.00 − cubierto 10.00 = 10.00; productos 12.00; 10 % de 22.00 = 2.20; crédito = min(5.00, 12.00 − 1.20)
    expect(q.items.map((i) => [i.kind, i.totalCents])).toEqual([["BASE_RATE", 2000], ["PREPAID_CREDIT", -1000], ["PRODUCT", 1200], ["COUPON_DISCOUNT", -220], ["COUPON_DISCOUNT", -500]]);
    expect(q.totalCents).toBe(1000 + 1200 - 220 - 500);
    const r = await checkoutPlayground({ tenantId: A, userId: uA, sessionId: sid, pay: cash, pickup });
    expect(r.totalCents).toBe(1480);
    const m = await mem(s.membershipId);
    expect(m.creditLeftCents).toBe(0);
    const areas = Object.fromEntries((await db.saleArea.findMany({ where: { tenantId: A, saleId: r.saleId } })).map((a) => [a.areaKey, a.amountCents]));
    expect(Object.values(areas).reduce((x, y) => x + y, 0)).toBe(1480); expect(Object.keys(areas).sort()).toEqual(["CAFETERIA", "LUDOTECA"]);
    // beneficio por frecuencia: 3 visitas en 30 días → 20 % (mayor que el 10 % de la membresía: gana, no se suman)
    const rule = await saveRule(A, uA, null, { name: "Cliente frecuente", visitsRequired: "1", windowDays: "30", discountPercent: "20" });
    const sid2 = await mkSession(A, uA, kid.id, 50);
    const q2 = await quotePlayground(A, sid2);
    expect(q2.items.find((i) => i.kind === "COUPON_DISCOUNT" && i.description.includes("20 %"))).toBeTruthy();
    expect(q2.items.filter((i) => i.kind === "COUPON_DISCOUNT" && i.description.includes("% de descuento"))).toHaveLength(1);
    expect(q2.totalCents).toBeGreaterThanOrEqual(0);
    await expect(saveRule(A, uA, null, { name: "Cliente frecuente", visitsRequired: "2", windowDays: "30", discountPercent: "5" })).rejects.toThrow(/Ya existe una regla/);
    await setRuleActive(A, uA, rule, false);
  }, 120000);

  it("restricción por día de la semana: hoy no se aplica; vencida o cancelada tampoco", async () => {
    const others = [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== weekdayOf(today()));
    const id = await savePlan(A, uA, null, planIn({ name: "Sin hoy", durationDays: "30", weekdays: others.join(",") }));
    const kid = await mkChild(A);
    await sell(A, uA, id, [kid.id]);
    expect(await applicableMembership(db as never, A, kid.id, today())).toBeNull();
    expect((await activeMembershipsFor(A, [kid.id])).size).toBe(0);
    // vencida: inicio hace 5 días y duración 3
    const id2 = await savePlan(A, uA, null, planIn({ name: "Corta", durationDays: "3" }));
    const k2 = await mkChild(A);
    const old = await sell(A, uA, id2, [k2.id], { startsOn: addDays(today(), -5) });
    expect((await listMemberships(A)).rows.find((r) => r.id === old.membershipId)?.state).toBe("EXPIRED");
    expect(await applicableMembership(db as never, A, k2.id, today())).toBeNull();
    // cancelada
    const k3 = await mkChild(A);
    const c = await sell(A, uA, (await savePlan(A, uA, null, planIn({ name: "Para cancelar" }))), [k3.id]);
    expect((await activeMembershipsFor(A, [k3.id])).get(k3.id)?.id).toBe(c.membershipId);
    await expect(cancelMembership(A, uA, c.membershipId, "ab")).rejects.toThrow(/motivo/);
    await cancelMembership(A, uA, c.membershipId, "El cliente se mudó");
    await expect(cancelMembership(A, uA, c.membershipId, "otra vez")).rejects.toThrow(/ya estaba cancelada/);
    expect(await applicableMembership(db as never, A, k3.id, today())).toBeNull();
    await expectDbRejection(db.membership.updateMany({ where: { id: c.membershipId }, data: { status: "ACTIVE" } }), /ya está cancelada/);
    await expect(cancelMembership(B, uB, c.membershipId, "ajena")).rejects.toThrow(/no existe/);
  }, 120000);

  it("renovación: empieza al día siguiente del vencimiento, cubre a los mismos niños, no se renueva dos veces y exige un plan activo", async () => {
    const id = await savePlan(A, uA, null, planIn({ name: "Renovable", durationDays: "10", maxChildren: "2" }));
    const k1 = await mkChild(A), k2 = await mkChild(A);
    const s = await sell(A, uA, id, [k1.id, k2.id]);
    const old = await mem(s.membershipId);
    const k = key();
    const r = await renewMembership({ tenantId: A, userId: uA, membershipId: s.membershipId, pay: cash, idempotencyKey: k });
    expect(await renewMembership({ tenantId: A, userId: uA, membershipId: s.membershipId, pay: cash, idempotencyKey: k }).catch((e: Error) => e.message)).toMatch(/ya fue renovada|duplicate/i);
    const m = await mem(r.membershipId);
    expect(m).toMatchObject({ startsOn: addDays(old.endsOn!, 1), renewedFromId: s.membershipId, status: "ACTIVE" });
    expect((await membershipDetail(A, r.membershipId))!.children.map((c) => c.id).sort()).toEqual([k1.id, k2.id].sort());
    expect((await membershipDetail(A, r.membershipId))!.entries.map((e) => e.type).sort()).toEqual(["PURCHASE", "RENEWAL"]);
    expect((await membershipDetail(A, s.membershipId))!.renewedById).toBe(r.membershipId);
    await expect(renewMembership({ tenantId: A, userId: uA, membershipId: s.membershipId, pay: cash, idempotencyKey: key() })).rejects.toThrow(/ya fue renovada/);
    await setPlanActive(A, uA, id, false);
    await expect(renewMembership({ tenantId: A, userId: uA, membershipId: r.membershipId, pay: cash, idempotencyKey: key() })).rejects.toThrow(/ya no está disponible/);
    await expect(renewMembership({ tenantId: B, userId: uB, membershipId: r.membershipId, pay: cash, idempotencyKey: key() })).rejects.toThrow(/no encontrada/);
  }, 120000);

  it("ajustes: con motivo, sin saldos negativos y solo en conceptos con límite; los niños se agregan y quitan dentro del tope", async () => {
    const id = await savePlan(A, uA, null, planIn({ name: "Familiar", kind: "FAMILY", durationDays: "", visitsIncluded: "5", maxChildren: "2", shareable: true }));
    const k1 = await mkChild(A), k2 = await mkChild(A), k3 = await mkChild(A);
    const s = await sell(A, uA, id, [k1.id]);
    await adjustMembership({ tenantId: A, userId: uA, membershipId: s.membershipId, visits: 2, minutes: 0, creditCents: 0, reason: "Cortesía por la espera" });
    expect((await mem(s.membershipId)).visitsLeft).toBe(7);
    await expect(adjustMembership({ tenantId: A, userId: uA, membershipId: s.membershipId, visits: -8, minutes: 0, creditCents: 0, reason: "Demasiado" })).rejects.toThrow(/saldo quedaría negativo/);
    await expect(adjustMembership({ tenantId: A, userId: uA, membershipId: s.membershipId, visits: 0, minutes: 30, creditCents: 0, reason: "Sin bolsa" })).rejects.toThrow(/no tiene límite/);
    await expect(adjustMembership({ tenantId: A, userId: uA, membershipId: s.membershipId, visits: 1, minutes: 0, creditCents: 0, reason: "ab" })).rejects.toThrow(/motivo/);
    await expect(adjustMembership({ tenantId: B, userId: uB, membershipId: s.membershipId, visits: 1, minutes: 0, creditCents: 0, reason: "ajena" })).rejects.toThrow(/no existe/);
    expect((await membershipDetail(A, s.membershipId))!.entries[0]).toMatchObject({ type: "ADJUST", visitsDelta: 2, visitsAfter: 7, by: "Ana Membresías" });
    await addMembershipChild(A, uA, s.membershipId, k2.id);
    await expect(addMembershipChild(A, uA, s.membershipId, k2.id)).rejects.toThrow();
    await expect(addMembershipChild(A, uA, s.membershipId, k3.id)).rejects.toThrow(/no admite más de 2/);
    await expect(addMembershipChild(A, uA, s.membershipId, (await mkChild(B)).id)).rejects.toThrow();
    await removeMembershipChild(A, uA, s.membershipId, k1.id);
    await expect(removeMembershipChild(A, uA, s.membershipId, k2.id)).rejects.toThrow(/al menos a un niño/);
    // un plan de un solo niño que no se comparte no admite más
    const solo = await sell(A, uA, await savePlan(A, uA, null, planIn({ name: "Individual", durationDays: "30" })), [k3.id]);
    await expect(addMembershipChild(A, uA, solo.membershipId, k1.id)).rejects.toThrow(/no se comparte/);
  }, 120000);

  it("recompensas: canje de minutos o cupón con puntos, sin saldo negativo, idempotente y sin pasarse con canjes simultáneos", async () => {
    const kid = await mkChild(A), g = await mkGuardian(A, [kid.id]), stranger = await mkChild(A);
    await db.guardian.update({ where: { id: g.id }, data: { loyaltyPoints: 250 } });
    const mins = await saveReward(A, uA, null, { name: "15 min gratis", description: "", pointsCost: "100", kind: "MINUTES", value: "15", validDays: "" });
    const coupon = await saveReward(A, uA, null, { name: "Cupón 10 %", description: "", pointsCost: "150", kind: "COUPON_PERCENT", value: "10", validDays: "30" });
    await expect(saveReward(A, uA, null, { name: "15 min gratis", description: "", pointsCost: "1", kind: "MINUTES", value: "1", validDays: "" })).rejects.toThrow(/Ya existe una recompensa/);
    const k = key();
    const r = await redeemReward({ tenantId: A, userId: uA, rewardId: mins, guardianId: g.id, childId: kid.id, idempotencyKey: k });
    expect(r).toMatchObject({ resultKind: "MINUTES", resultRef: "15 min", duplicate: false });
    expect(await redeemReward({ tenantId: A, userId: uA, rewardId: mins, guardianId: g.id, childId: kid.id, idempotencyKey: k })).toMatchObject({ duplicate: true });
    expect((await db.guardian.findFirstOrThrow({ where: { id: g.id } })).loyaltyPoints).toBe(150);
    expect((await db.child.findFirstOrThrow({ where: { id: kid.id } })).prepaidMinutes).toBe(15);
    expect(await db.prepaidLedger.count({ where: { tenantId: A, childId: kid.id, type: "ADJUST", minutes: 15 } })).toBe(1);
    await expect(redeemReward({ tenantId: A, userId: uA, rewardId: mins, guardianId: g.id, childId: stranger.id, idempotencyKey: key() })).rejects.toThrow(/no está vinculado/);
    await expect(redeemReward({ tenantId: A, userId: uA, rewardId: mins, guardianId: g.id, childId: null, idempotencyKey: key() })).rejects.toThrow(/Elige el menor/);
    // cupón: queda de un solo uso
    const c = await redeemReward({ tenantId: A, userId: uA, rewardId: coupon, guardianId: g.id, idempotencyKey: key() });
    expect(c.resultKind).toBe("COUPON");
    expect(await db.coupon.findFirstOrThrow({ where: { tenantId: A, code: c.resultRef } })).toMatchObject({ type: "PERCENTAGE", value: 10, maxUses: 1, maxUsesPerGuardian: 1 });
    expect((await db.guardian.findFirstOrThrow({ where: { id: g.id } })).loyaltyPoints).toBe(0);
    await expect(redeemReward({ tenantId: A, userId: uA, rewardId: mins, guardianId: g.id, childId: kid.id, idempotencyKey: key() })).rejects.toThrow(/Puntos insuficientes/);
    // simultáneos con puntos para uno solo
    await db.guardian.update({ where: { id: g.id }, data: { loyaltyPoints: 120 } });
    const rs = await Promise.allSettled(Array.from({ length: 4 }, () => redeemReward({ tenantId: A, userId: uA, rewardId: mins, guardianId: g.id, childId: kid.id, idempotencyKey: key() })));
    expect(rs.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await db.guardian.findFirstOrThrow({ where: { id: g.id } })).loyaltyPoints).toBe(20);
    expect((await db.child.findFirstOrThrow({ where: { id: kid.id } })).prepaidMinutes).toBe(30);
    // aislamiento
    await expect(redeemReward({ tenantId: B, userId: uB, rewardId: mins, guardianId: g.id, idempotencyKey: key() })).rejects.toThrow(/Recompensa no disponible/);
    await expectDbRejection(db.loyaltyRewardRedemption.updateMany({ where: { tenantId: A }, data: { pointsSpent: 1 } }), /no se edita/);
  }, 120000);

  it("clientes frecuentes: visitas y gasto por niño en el periodo, sin mezclar establecimientos", async () => {
    const kid = await mkChild(A, "Frecuente Fran"), g = await mkGuardian(A, [kid.id]);
    for (let i = 0; i < 3; i++) await checkoutPlayground({ tenantId: A, userId: uA, sessionId: await mkSession(A, uA, kid.id, 40), pay: cash, pickup });
    const f = await frequentCustomers(A, 90, 50);
    const mine = f.find((x) => x.childId === kid.id)!;
    expect(mine).toMatchObject({ child: "Frecuente Fran", visits: 3, spentCents: 6000, guardian: g.fullName });
    expect((await frequentCustomers(B, 90, 50)).some((x) => x.childId === kid.id)).toBe(false);
  }, 120000);
});
