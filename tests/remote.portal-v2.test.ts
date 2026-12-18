import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { childMemberships, childNotices, childWorkshops, pendingPayments, type MyChild } from "@/lib/portal/data";
import { limaDate } from "@/lib/utils/date";
import { addDays } from "@/lib/workshops/pure";

// V2-7: portal de padres con membresías, talleres, pagos pendientes y avisos, contra la base de pruebas.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__pv2_${Date.now()}`;
const today = limaDate();
let planId = "", A = "", B = "", staff = "", staffB = "";
const planMem: Record<string, string> = {};
let gA = "", cA1 = "", cA2 = "", cB = "";
const mine = (tenantId: string, childId: string, guardianId = gA): MyChild => ({ __brand: "MyChild", tenantId, childId, guardianId, fullName: "x" });
const mkMem = (tenantId: string, childId: string, o: Record<string, unknown> = {}) => db.membership.create({ data: { tenantId, planId: planMem[tenantId]!, planName: "Plan", planKind: "MONTHLY", startsOn: addDays(today, -10), priceCents: 12000, createdById: staff, ...o } }).then(async (m) => { await db.membershipChild.create({ data: { tenantId, membershipId: m.id, childId } }); return m; });
const mkWs = async (tenantId: string, name: string) => db.workshop.create({ data: { tenantId, name, category: "ARTE", responsibleName: "Profe Secreta" } });

run("V2-7: portal de padres, membresías y talleres (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["MEMBERSHIPS", "WORKSHOPS", "PLAYGROUND", "PARENT_PORTAL"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["MEMBERSHIPS", "WORKSHOPS"] } })).id;
    staff = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Personal", role: "ADMIN", tenantId: A, passwordHash: "x" } })).id;
    staffB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "Personal B", role: "ADMIN", tenantId: B, passwordHash: "x" } })).id;
    for (const t of [A, B]) planMem[t] = (await db.membershipPlan.create({ data: { tenantId: t, name: "Plan base", priceCents: 12000 } })).id;
    gA = (await db.guardian.create({ data: { tenantId: A, fullName: "Madre A" } })).id;
    cA1 = (await db.child.create({ data: { tenantId: A, fullName: "Hijo A1" } })).id;
    cA2 = (await db.child.create({ data: { tenantId: A, fullName: "Hijo A2 (de otra familia)" } })).id;
    cB = (await db.child.create({ data: { tenantId: B, fullName: "Hijo B" } })).id;
    await db.childGuardian.create({ data: { tenantId: A, childId: cA1, guardianId: gA, canPickup: true } });
  }, 120000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["workshopProgress", "workshopAttendance", "workshopEnrollment", "workshopSession", "workshop", "membershipLedger", "membershipChild", "membership", "membershipPlan", "daycareInvoice", "enrollment", "childGuardian", "child", "guardian"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.user.deleteMany({ where: { tenantId: { in: [A, B] } } });
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("membresías: solo las del menor, con estado calculado, saldos y sin datos internos; la de otro menor o establecimiento no aparece", async () => {
    expect(await childMemberships(mine(A, cA1))).toEqual([]);                                                    // sin membresías
    const m1 = await mkMem(A, cA1, { planName: "Mensual familiar", visitsLeft: 1, endsOn: addDays(today, 3), discountPercent: 10 });
    await mkMem(A, cA2, { planName: "De otra familia" });                                                        // otro menor, mismo establecimiento
    await mkMem(B, cB, { planName: "De otro establecimiento" });
    await db.membershipLedger.create({ data: { tenantId: A, membershipId: m1.id, type: "ADJUST", visitsDelta: 1, visitsAfter: 1, note: "NOTA-INTERNA-SECRETA", createdById: staff } });
    const list = await childMemberships(mine(A, cA1));
    expect(list.map((m) => m.planName)).toEqual(["Mensual familiar"]);
    expect(list[0]).toMatchObject({ state: "EXPIRING", stateLabel: "Por vencer", visitsLeft: 1, discountPercent: 10 });
    const json = JSON.stringify(list);
    expect(json).not.toContain("NOTA-INTERNA-SECRETA"); expect(json).not.toContain(staff); expect(json).not.toContain("createdById"); expect(json).not.toContain("cancelReason");
    // aunque alguien armara un MyChild cruzado, el filtro por establecimiento y por menor no devuelve nada ajeno
    expect(await childMemberships(mine(A, cB))).toEqual([]); expect(await childMemberships(mine(B, cA1))).toEqual([]);
    expect((await childMemberships(mine(A, cA2))).map((m) => m.planName)).toEqual(["De otra familia"]);         // (requireMyChild es quien impide llegar aquí)
  });

  it("talleres: inscripciones activas, próximas sesiones, asistencia y SOLO el progreso marcado como visible; sin nombres de trabajadores ni cancelados", async () => {
    const wa = await mkWs(A, "Pintura creativa"), wb = await mkWs(A, "Robótica");
    await db.workshopEnrollment.create({ data: { tenantId: A, workshopId: wa.id, childId: cA1, status: "ACTIVE", priceCents: 4000, payStatus: "PENDING", createdById: staff } });
    await db.workshopEnrollment.create({ data: { tenantId: A, workshopId: wb.id, childId: cA1, status: "CANCELLED", cancelledAt: new Date(), cancelReason: "Cambio de horario", priceCents: 3000, createdById: staff } });
    const s1 = await db.workshopSession.create({ data: { tenantId: A, workshopId: wa.id, date: addDays(today, 1), startTime: "16:00", endTime: "17:00", capacity: 5 } });
    await db.workshopSession.create({ data: { tenantId: A, workshopId: wa.id, date: addDays(today, -7), startTime: "16:00", endTime: "17:00", capacity: 5, status: "COMPLETED" } });
    await db.workshopSession.create({ data: { tenantId: A, workshopId: wb.id, date: addDays(today, 2), startTime: "10:00", endTime: "11:00", capacity: 5 } });   // taller cancelado: no se anuncia
    const past = await db.workshopSession.findFirstOrThrow({ where: { tenantId: A, workshopId: wa.id, status: "COMPLETED" } });
    await db.workshopAttendance.create({ data: { tenantId: A, sessionId: past.id, childId: cA1, status: "PRESENT", note: "NOTA-ASISTENCIA-INTERNA", recordedById: staff } });
    await db.workshopProgress.create({ data: { tenantId: A, workshopId: wa.id, childId: cA1, rating: 4, note: "Dibujó muy bien", visibleToParents: true, createdById: staff } });
    await db.workshopProgress.create({ data: { tenantId: A, workshopId: wa.id, childId: cA1, rating: 2, note: "RESERVADO-DOCENTE", visibleToParents: false, createdById: staff } });
    await db.workshopProgress.create({ data: { tenantId: A, workshopId: wa.id, childId: cA2, rating: 5, note: "DE-OTRO-NIÑO", visibleToParents: true, createdById: staff } });
    const w = await childWorkshops(mine(A, cA1));
    expect(w.enrollments.map((e) => e.workshop?.name)).toEqual(["Pintura creativa"]);                           // el cancelado no se muestra
    expect(w.upcoming.map((x) => [x.id, x.workshopName])).toEqual([[s1.id, "Pintura creativa"]]);
    expect(w.attendance).toMatchObject([{ status: "PRESENT", workshopName: "Pintura creativa", date: addDays(today, -7) }]);
    expect(w.progress.map((p) => p.note)).toEqual(["Dibujó muy bien"]);
    const json = JSON.stringify(w);
    for (const secret of ["RESERVADO-DOCENTE", "DE-OTRO-NIÑO", "NOTA-ASISTENCIA-INTERNA", "Profe Secreta", staff]) expect(json).not.toContain(secret);
    expect(await childWorkshops(mine(B, cA1))).toMatchObject({ enrollments: [], upcoming: [], attendance: [], progress: [] });
  });

  it("pagos pendientes: mensualidades (con vencidas), talleres sin pagar y membresías con pago pendiente", async () => {
    const en = await db.enrollment.create({ data: { tenantId: A, childId: cA1, schoolYear: 2026, startDate: "2026-01-05", monthlyFeeCents: 10000, createdById: staff } });
    await db.daycareInvoice.create({ data: { tenantId: A, enrollmentId: en.id, childId: cA1, period: "2026-01", amountCents: 10000, dueDate: addDays(today, -20) } });
    await db.daycareInvoice.create({ data: { tenantId: A, enrollmentId: en.id, childId: cA1, period: "2099-01", amountCents: 10000, dueDate: "2099-01-05" } });
    await mkMem(A, cA1, { planName: "Sin pagar", status: "PENDING", priceCents: 9000 });
    const p = await pendingPayments(mine(A, cA1));
    expect(p.invoices.map((i) => i.overdue)).toEqual([true, false]);
    expect(p.workshops).toMatchObject([{ workshopName: "Pintura creativa", priceCents: 4000 }]);
    expect(p.memberships).toMatchObject([{ planName: "Sin pagar", priceCents: 9000 }]);
  });

  it("avisos: salen de datos reales y respetan los módulos contratados", async () => {
    const all = await childNotices(mine(A, cA1), { memberships: true, workshops: true });
    const text = all.map((n) => n.text).join("\n");
    expect(text).toContain("1 mensualidad vencida"); expect(text).toContain("«Mensual familiar» vence en 3 días"); expect(text).toContain("queda 1 visita");
    expect(text).toContain("«Sin pagar» tiene el pago pendiente"); expect(text).toContain("Taller «Pintura creativa» mañana a las 16:00"); expect(text).toContain("pago pendiente de S/ 40.00");
    expect(all[0]!.level).toBe("danger");
    const none = (await childNotices(mine(A, cA1), { memberships: false, workshops: false })).map((n) => n.text).join("\n");
    expect(none).toContain("mensualidad vencida"); expect(none).not.toContain("Mensual familiar"); expect(none).not.toContain("Taller «"); expect(none).not.toContain("pago pendiente de S/ 40.00");
    expect(await childNotices(mine(B, cB), { memberships: true, workshops: true })).toEqual([]);                  // otro establecimiento: nada de A
    void staffB;
  });
});
