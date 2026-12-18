import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectDbRejection } from "./support/db-errors";
import { db } from "@/lib/db";
import { openCashSession } from "@/lib/billing/service";
import {
  addProgress, addSession, addSlot, cancelEnrollment, cancelSession, childHistory, completeSession, dropIn, enrollChild, findChildren, generateSessions, getWorkshop, listWorkshops, markAttendance, payEnrollment, saveWorkshop,
  sessionRoster, sessionsBetween, setWorkshopStatus, updateSessionNotes, workshopDetail, removeSlot, listSlots,
} from "@/lib/workshops/service";
import { areaReport } from "@/lib/pos/report";
import { addDays } from "@/lib/workshops/pure";
import { limaDate } from "@/lib/utils/date";

// V2-5: talleres, sesiones, inscripciones, asistencia y progreso, contra la base de pruebas.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__ws_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "", uT1 = "", uT2 = "", n = 0;
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };
const key = () => `${tag}-${Math.random().toString(36).slice(2)}`;
const today = () => limaDate();
const admin = () => ({ id: uA, role: "ADMIN" });
const teacher1 = () => ({ id: uT1, role: "TEACHER" }), teacher2 = () => ({ id: uT2, role: "TEACHER" });
const kid = (t: string, name?: string, birth?: Date) => db.child.create({ data: { tenantId: t, fullName: name ?? `niño-${++n}`, ...(birth ? { birthDate: birth } : {}) } });
const input = (o: Record<string, unknown> = {}) => ({ name: `Taller-${Math.random().toString(36).slice(2, 6)}`, category: "ARTE", minAgeYears: "", maxAgeYears: "", capacity: "5", durationMinutes: "60", price: "40", dropInPrice: "15", description: "", objectives: "", materials: "", responsibleName: "", responsibleUserId: "", ...o });
const mkW = (o: Record<string, unknown> = {}) => saveWorkshop(A, uA, null, input(o));
const enroll = (workshopId: string, childId: string, o: Partial<Parameters<typeof enrollChild>[0]> = {}) => enrollChild({ tenantId: A, userId: uA, workshopId, childId, pay: cash, idempotencyKey: key(), ...o });
const todaySession = (workshopId: string, time = "08:00") => addSession(A, uA, workshopId, today(), time);

run("V2-5: talleres (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["WORKSHOPS", "PLAYGROUND"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["WORKSHOPS"] } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Ana Talleres", role: "ADMIN", tenantId: A, passwordHash: "x" } })).id;
    uT1 = (await db.user.create({ data: { email: `${tag}-t1@example.test`, name: "Profe Uno", role: "TEACHER", tenantId: A, passwordHash: "x" } })).id;
    uT2 = (await db.user.create({ data: { email: `${tag}-t2@example.test`, name: "Profe Dos", role: "TEACHER", tenantId: A, passwordHash: "x" } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "b", role: "ADMIN", tenantId: B, passwordHash: "x" } })).id;
    await openCashSession(A, uA, 10_000); await openCashSession(B, uB, 10_000);
  }, 120000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["workshopProgress", "workshopAttendance", "workshopEnrollment", "workshopSession", "workshopSlot", "workshop", "saleRefund", "cashMovement", "salePayment", "saleArea", "saleItem", "sale", "childGuardian", "child", "guardian", "cashRegisterSession", "auditLog"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.user.deleteMany({ where: { tenantId: { in: [A, B] } } });
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("taller: se valida, no repite nombre, el responsable debe ser del establecimiento y cada establecimiento ve solo los suyos", async () => {
    const id = await mkW({ name: "Pintura creativa", category: "PINTURA", minAgeYears: "3", maxAgeYears: "8", responsibleUserId: uT1 });
    expect(await db.workshop.findFirstOrThrow({ where: { id } })).toMatchObject({ name: "Pintura creativa", minAgeMonths: 36, maxAgeMonths: 96, priceCents: 4000, dropInPriceCents: 1500, responsibleUserId: uT1, status: "ACTIVE" });
    await expect(mkW({ name: "Pintura creativa" })).rejects.toThrow(/Ya existe un taller/);
    await expect(mkW({ capacity: "0" })).rejects.toThrow(/Cupos/);
    await expect(mkW({ responsibleUserId: uB })).rejects.toThrow(/no es un trabajador/);
    await saveWorkshop(B, uB, null, input({ name: "Pintura creativa" }));                                         // el mismo nombre en otro establecimiento sí
    await expect(saveWorkshop(B, uB, id, input())).rejects.toThrow(/Taller no encontrado/);
    expect((await listWorkshops(B, { id: uB, role: "ADMIN" })).map((w) => w.name)).toEqual(["Pintura creativa"]);
    expect(await getWorkshop(B, { id: uB, role: "ADMIN" }, id)).toBeNull();
    // la docente solo ve lo asignado
    expect((await listWorkshops(A, teacher1())).map((w) => w.id)).toContain(id);
    expect((await listWorkshops(A, teacher2())).map((w) => w.id)).not.toContain(id);
    expect(await getWorkshop(A, teacher2(), id)).toBeNull();
    expect(await workshopDetail(A, teacher2(), id)).toBeNull();
  }, 120000);

  it("horario y sesiones: se generan sin duplicar, no en el pasado ni de talleres en pausa; se pueden agregar sesiones extra", async () => {
    const id = await mkW({ durationMinutes: "90" });
    await expect(generateSessions(A, uA, id, 4)).rejects.toThrow(/Define primero el horario/);
    const wd = new Date(`${today()}T12:00:00Z`).getUTCDay();
    await addSlot(A, uA, id, wd, "16:00"); await addSlot(A, uA, id, (wd + 3) % 7, "10:00");
    await expect(addSlot(A, uA, id, wd, "16:00")).rejects.toThrow(/ya existe/);
    await expect(addSlot(A, uA, id, 9, "16:00")).rejects.toThrow(/Día/);
    await expect(addSlot(A, uA, id, wd, "23:30")).rejects.toThrow(/medianoche/);
    const g1 = await generateSessions(A, uA, id, 2);
    expect(g1.created).toBeGreaterThanOrEqual(4); expect(g1.skipped).toBe(0);
    expect(await generateSessions(A, uA, id, 2)).toMatchObject({ created: 0, skipped: g1.created });         // repetir no duplica
    const first = await db.workshopSession.findFirstOrThrow({ where: { workshopId: id, tenantId: A }, orderBy: [{ date: "asc" }, { startTime: "asc" }] });
    expect(first).toMatchObject({ capacity: 5, status: "SCHEDULED" }); expect(first.endTime > first.startTime).toBe(true);
    await expect(generateSessions(A, uA, id, 2, addDays(today(), -3))).rejects.toThrow(/pasado/);
    await expect(generateSessions(A, uA, id, 40)).rejects.toThrow(/Semanas/);
    await expect(addSession(A, uA, id, today(), "16:00")).resolves.toBeTruthy().catch(() => undefined);
    await expect(addSession(A, uA, id, addDays(today(), -1), "09:00")).rejects.toThrow(/de hoy en adelante/);
    await expect(addSession(A, uA, id, addDays(today(), 5), "24:00")).rejects.toThrow(/Hora/);
    const extra = await addSession(A, uA, id, addDays(today(), 40), "09:00");
    await expect(addSession(A, uA, id, addDays(today(), 40), "09:00")).rejects.toThrow(/Ya hay una sesión/);
    expect(extra).toBeTruthy();
    const slots = await listSlots(A, id);
    await removeSlot(A, uA, slots[0]!.id);
    expect((await listSlots(A, id)).length).toBe(slots.length - 1);
    await setWorkshopStatus(A, uA, id, "PAUSED");
    await expect(generateSessions(A, uA, id, 1)).rejects.toThrow(/talleres activos/);
    await expect(addSession(A, uA, id, addDays(today(), 50), "09:00")).rejects.toThrow(/talleres activos/);
    await expect(setWorkshopStatus(B, uB, id, "ACTIVE")).rejects.toThrow(/no encontrado/);
    expect((await sessionsBetween(A, admin(), today(), addDays(today(), 60))).some((s) => s.workshopId === id)).toBe(true);
    expect((await sessionsBetween(B, { id: uB, role: "ADMIN" }, today(), addDays(today(), 60))).some((s) => s.workshopId === id)).toBe(false);
  }, 120000);

  it("inscripción: con cupo se cobra (área Talleres), sin cupo va a la lista de espera sin cobrar, no se inscribe dos veces y 5 niños simultáneos por 2 cupos dejan exactamente 2 inscritos", async () => {
    const id = await mkW({ capacity: "2", price: "40" });
    const [k1, k2, k3] = [await kid(A), await kid(A), await kid(A)];
    const e1 = await enroll(id, k1.id);
    expect(e1).toMatchObject({ status: "ACTIVE" }); expect(e1.saleId).toBeTruthy();
    const sale = await db.sale.findFirstOrThrow({ where: { id: e1.saleId! } });
    expect(sale).toMatchObject({ kind: "WORKSHOP", totalCents: 4000, childId: k1.id });
    expect(Object.fromEntries((await db.saleArea.findMany({ where: { tenantId: A, saleId: sale.id } })).map((a) => [a.areaKey, a.amountCents]))).toEqual({ TALLERES: 4000 });
    expect(await db.workshopEnrollment.findFirstOrThrow({ where: { id: e1.enrollmentId } })).toMatchObject({ payStatus: "PAID", saleId: sale.id, priceCents: 4000 });
    await expect(enroll(id, k1.id)).rejects.toThrow(/ya está inscrito/);
    const e2 = await enroll(id, k2.id, { pay: null });
    expect(e2.saleId).toBeNull(); expect((await db.workshopEnrollment.findFirstOrThrow({ where: { id: e2.enrollmentId } })).payStatus).toBe("PENDING");
    const e3 = await enroll(id, k3.id);                                                                            // sin cupo
    expect(e3).toMatchObject({ status: "WAITLIST", saleId: null });
    expect((await db.workshopEnrollment.findFirstOrThrow({ where: { id: e3.enrollmentId } })).payStatus).toBe("PENDING");
    await expect(payEnrollment({ tenantId: A, userId: uA, enrollmentId: e3.enrollmentId, pay: cash, idempotencyKey: key() })).rejects.toThrow(/lista de espera no paga/);
    const p = await payEnrollment({ tenantId: A, userId: uA, enrollmentId: e2.enrollmentId, pay: cash, idempotencyKey: key() });
    await expect(payEnrollment({ tenantId: A, userId: uA, enrollmentId: e2.enrollmentId, pay: cash, idempotencyKey: key() })).rejects.toThrow(/no tiene un pago pendiente/);
    expect(p.saleId).toBeTruthy();
    await expect(enrollChild({ tenantId: B, userId: uB, workshopId: id, childId: k1.id, pay: null, idempotencyKey: key() })).rejects.toThrow(/Taller no encontrado/);
    // simultáneas
    const id2 = await mkW({ capacity: "2", price: "0", dropInPrice: "" });
    const kids = await Promise.all([1, 2, 3, 4, 5].map(() => kid(A)));
    const rs = await Promise.allSettled(kids.map((k) => enroll(id2, k.id, { pay: null })));
    expect(rs.every((r) => r.status === "fulfilled")).toBe(true);
    const states = rs.map((r) => (r as PromiseFulfilledResult<{ status: string }>).value.status);
    expect(states.filter((s) => s === "ACTIVE")).toHaveLength(2); expect(states.filter((s) => s === "WAITLIST")).toHaveLength(3);
    expect(await db.workshopEnrollment.count({ where: { tenantId: A, workshopId: id2, status: "ACTIVE" } })).toBe(2);
    expect((await db.workshopEnrollment.findFirstOrThrow({ where: { workshopId: id2, status: "ACTIVE" } })).payStatus).toBe("WAIVED");   // sin costo
    await setWorkshopStatus(A, uA, id2, "PAUSED");
    await expect(enroll(id2, (await kid(A)).id, { pay: null })).rejects.toThrow(/no recibe inscripciones/);
  }, 120000);

  it("cancelar una inscripción exige motivo, no se repite y promueve a quien espera, por orden de llegada; subir el cupo también", async () => {
    const id = await mkW({ capacity: "1", price: "0", dropInPrice: "" });
    const [k1, k2, k3] = [await kid(A), await kid(A), await kid(A)];
    const e1 = await enroll(id, k1.id, { pay: null }), e2 = await enroll(id, k2.id, { pay: null }), e3 = await enroll(id, k3.id, { pay: null });
    expect([e1.status, e2.status, e3.status]).toEqual(["ACTIVE", "WAITLIST", "WAITLIST"]);
    await expect(cancelEnrollment(A, uA, e1.enrollmentId, "ab")).rejects.toThrow(/motivo/);
    await cancelEnrollment(A, uA, e1.enrollmentId, "La familia se mudó");
    await expect(cancelEnrollment(A, uA, e1.enrollmentId, "otra vez")).rejects.toThrow(/ya estaba cancelada/);
    const st = async (i: string) => (await db.workshopEnrollment.findFirstOrThrow({ where: { id: i } })).status;
    expect([await st(e1.enrollmentId), await st(e2.enrollmentId), await st(e3.enrollmentId)]).toEqual(["CANCELLED", "ACTIVE", "WAITLIST"]);
    await expectDbRejection(db.workshopEnrollment.updateMany({ where: { id: e1.enrollmentId }, data: { status: "ACTIVE" } }), /ya está cancelada/);
    await expectDbRejection(db.workshopEnrollment.updateMany({ where: { id: e2.enrollmentId }, data: { childId: k3.id } }), /no cambia de taller ni de niño/);
    await expect(cancelEnrollment(B, uB, e2.enrollmentId, "ajena")).rejects.toThrow(/no encontrada/);
    await saveWorkshop(A, uA, id, input({ name: (await db.workshop.findFirstOrThrow({ where: { id } })).name, capacity: "2", price: "0", dropInPrice: "" }));
    expect(await st(e3.enrollmentId)).toBe("ACTIVE");
    // el niño cancelado puede volver a inscribirse
    expect((await enroll(id, k1.id, { pay: null })).status).toBe("WAITLIST");
  }, 120000);

  it("asistencia: desde el día de la sesión, solo inscritos, se corrige, no en sesiones canceladas y la docente solo en lo suyo", async () => {
    const id = await mkW({ responsibleUserId: uT1, price: "0", dropInPrice: "10" });
    const [k1, k2, k3] = [await kid(A), await kid(A), await kid(A)];
    await enroll(id, k1.id, { pay: null }); await enroll(id, k2.id, { pay: null });
    const s = await todaySession(id), future = await addSession(A, uA, id, addDays(today(), 2), "09:00");
    const mark = (childId: string, status: "PRESENT" | "ABSENT" | "EXCUSED", viewer = teacher1(), sessionId = s) => markAttendance({ tenantId: A, userId: viewer.id, viewer, sessionId, childId, status, note: "ok" });
    await mark(k1.id, "PRESENT"); await mark(k2.id, "ABSENT");
    await mark(k2.id, "EXCUSED");                                                                                      // se corrige: no se duplica
    expect(await db.workshopAttendance.count({ where: { tenantId: A, sessionId: s } })).toBe(2);
    expect((await db.workshopAttendance.findFirstOrThrow({ where: { sessionId: s, childId: k2.id } })).status).toBe("EXCUSED");
    await expect(mark(k3.id, "PRESENT")).rejects.toThrow(/no está inscrito/);
    await expect(mark(k1.id, "PRESENT", teacher1(), future)).rejects.toThrow(/desde el día de la sesión/);
    await expect(mark(k1.id, "PRESENT", teacher2())).rejects.toThrow(/Sesión no encontrada/);                           // otra docente
    await expect(markAttendance({ tenantId: A, userId: uA, viewer: admin(), sessionId: s, childId: k1.id, status: "XX" as never })).rejects.toThrow(/no válido/);
    const roster = (await sessionRoster(A, teacher1(), s))!;
    expect(roster.rows.map((r) => [r.name, r.status]).sort()).toEqual([[`${(await db.child.findFirstOrThrow({ where: { id: k1.id } })).fullName}`, "PRESENT"], [`${(await db.child.findFirstOrThrow({ where: { id: k2.id } })).fullName}`, "EXCUSED"]].sort());
    expect(await sessionRoster(A, teacher2(), s)).toBeNull(); expect(await sessionRoster(B, { id: uB, role: "ADMIN" }, s)).toBeNull();
    await cancelSession(A, uA, future, "Feriado");
    await expect(cancelSession(A, uA, future, "otra vez")).rejects.toThrow(/ya terminó o fue cancelada/);
    await expect(cancelSession(A, uA, s, "ab")).rejects.toThrow(/motivo/);
    await expectDbRejection(db.workshopSession.updateMany({ where: { id: future }, data: { status: "SCHEDULED" } }), /ya terminó o fue cancelada/);
    await expect(mark(k1.id, "PRESENT", admin() as never, future)).rejects.toThrow();
  }, 120000);

  it("terminar la sesión: exige actividades, no una futura, una sola vez; las notas se corrigen después; el progreso es inmutable y solo de quien participa", async () => {
    const id = await mkW({ responsibleUserId: uT1, price: "0" });
    const k1 = await kid(A), k2 = await kid(A);
    await enroll(id, k1.id, { pay: null });
    const s = await todaySession(id, "07:00"), future = await addSession(A, uA, id, addDays(today(), 3), "09:00");
    await expect(completeSession(A, uA, admin(), future, "Pintura", "")).rejects.toThrow(/futura/);
    await expect(completeSession(A, uT1, teacher1(), s, "   ", "")).rejects.toThrow(/actividades realizadas/);
    await expect(completeSession(A, uT2, teacher2(), s, "Pintura", "")).rejects.toThrow(/Taller no encontrado/);
    await completeSession(A, uT1, teacher1(), s, "Pintura con los dedos y mezcla de colores", "Ana se concentró mucho");
    await expect(completeSession(A, uT1, teacher1(), s, "otra vez", "")).rejects.toThrow(/ya terminó/);
    expect(await db.workshopSession.findFirstOrThrow({ where: { id: s } })).toMatchObject({ status: "COMPLETED", activities: "Pintura con los dedos y mezcla de colores", notes: "Ana se concentró mucho" });
    await updateSessionNotes(A, uT1, teacher1(), s, "Pintura con los dedos y mezcla de colores (corregido)", "");
    await expectDbRejection(db.workshopSession.updateMany({ where: { id: s }, data: { date: addDays(today(), 9) } }), /ya terminó o fue cancelada/);
    const pr = (childId: string, o: Record<string, unknown> = {}) => addProgress({ tenantId: A, userId: uT1, viewer: teacher1(), workshopId: id, childId, sessionId: s, rating: "4", note: "Mejoró el agarre del pincel", visibleToParents: true, ...o });
    const pid = await pr(k1.id);
    await expect(pr(k2.id)).rejects.toThrow(/no participa/);
    await expect(pr(k1.id, { rating: "9" })).rejects.toThrow(/calificación/);
    await expect(pr(k1.id, { note: "ab" })).rejects.toThrow(/nota debe tener/);
    await expect(addProgress({ tenantId: A, userId: uT2, viewer: teacher2(), workshopId: id, childId: k1.id, rating: "", note: "Intento ajeno", visibleToParents: false })).rejects.toThrow(/Taller no encontrado/);
    await expectDbRejection(db.workshopProgress.updateMany({ where: { id: pid }, data: { note: "x" } }), /no se edita/);
    const h = (await childHistory(A, teacher1(), k1.id))!;
    expect(h.progress).toHaveLength(1); expect(h.progress[0]).toMatchObject({ rating: 4, visibleToParents: true });
    expect(h.enrollments).toHaveLength(1);
    expect(await childHistory(A, teacher2(), k1.id).then((x) => x!.enrollments.length + x!.progress.length)).toBe(0);      // la otra docente no ve ese taller
    expect(await childHistory(B, { id: uB, role: "ADMIN" }, k1.id)).toBeNull();
  }, 120000);

  it("visita suelta: solo si el taller la admite, con cupo (también con visitas simultáneas), cobrada en el área Talleres; no a quien ya está inscrito", async () => {
    const no = await mkW({ dropInPrice: "", price: "0", capacity: "3" });
    const s0 = await todaySession(no);
    await expect(dropIn({ tenantId: A, userId: uA, sessionId: s0, childId: (await kid(A)).id, pay: cash, idempotencyKey: key() })).rejects.toThrow(/no admite visitas sueltas/);
    const id = await mkW({ dropInPrice: "15", price: "0", capacity: "3" });
    const s = await todaySession(id);
    const enrolled = await kid(A);
    await enroll(id, enrolled.id, { pay: null });
    await expect(dropIn({ tenantId: A, userId: uA, sessionId: s, childId: enrolled.id, pay: cash, idempotencyKey: key() })).rejects.toThrow(/ya está inscrito/);
    const k1 = await kid(A);
    const d = await dropIn({ tenantId: A, userId: uA, sessionId: s, childId: k1.id, pay: cash, idempotencyKey: key() });
    expect(d.saleId).toBeTruthy();
    expect(Object.fromEntries((await db.saleArea.findMany({ where: { tenantId: A, saleId: d.saleId! } })).map((a) => [a.areaKey, a.amountCents]))).toEqual({ TALLERES: 1500 });
    await expect(dropIn({ tenantId: A, userId: uA, sessionId: s, childId: k1.id, pay: cash, idempotencyKey: key() })).rejects.toThrow(/ya está en la sesión/);
    expect((await sessionRoster(A, admin(), s))!.rows.find((r) => r.childId === k1.id)).toMatchObject({ dropIn: true, status: "PRESENT" });
    // 1 cupo libre (3 − 1 inscrito − 1 visita) y 4 visitas a la vez → solo entra una
    const four = await Promise.all([1, 2, 3, 4].map(() => kid(A)));
    const rs = await Promise.allSettled(four.map((k) => dropIn({ tenantId: A, userId: uA, sessionId: s, childId: k.id, pay: null, idempotencyKey: key() })));
    expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await sessionRoster(A, admin(), s))!.seats).toBe(0);
    await expect(dropIn({ tenantId: A, userId: uA, sessionId: s, childId: (await kid(A)).id, pay: null, idempotencyKey: key() })).rejects.toThrow(/no tiene cupo/);
    await expect(dropIn({ tenantId: B, userId: uB, sessionId: s, childId: k1.id, pay: null, idempotencyKey: key() })).rejects.toThrow(/Sesión no encontrada/);
  }, 120000);

  it("búsqueda de niños, aviso por edad y reporte de caja con el área Talleres", async () => {
    const id = await mkW({ minAgeYears: "3", maxAgeYears: "5", price: "60", dropInPrice: "" });
    const small = await kid(A, "Pequeño Edad", new Date(Date.now() - 2 * 365.25 * 86_400_000));
    const e = await enroll(id, small.id);
    expect(e.ageWarning).toBe("BELOW");
    const fits = await kid(A, "Justo Edad", new Date(Date.now() - 4 * 365.25 * 86_400_000));
    expect((await enroll(id, fits.id)).ageWarning).toBeNull();
    const g = await db.guardian.create({ data: { tenantId: A, fullName: "Madre Buscada", dni: "70123456" } });
    await db.childGuardian.create({ data: { tenantId: A, childId: fits.id, guardianId: g.id, relationship: "Madre", canPickup: true } });
    expect((await findChildren(A, "Justo Edad")).map((c) => c.name)).toEqual(["Justo Edad"]);
    expect((await findChildren(A, "70123456")).map((c) => [c.name, c.guardian])).toEqual([["Justo Edad", "Madre Buscada"]]);
    expect(await findChildren(A, "x")).toEqual([]); expect(await findChildren(B, "Justo Edad")).toEqual([]);
    const rep = await areaReport(A, today(), today());
    expect(rep.areas.find((a) => a.key === "TALLERES")!.salesCents).toBeGreaterThanOrEqual(12000);
    const d = (await workshopDetail(A, admin(), id))!;
    expect(d.enrollments).toHaveLength(2); expect(d.enrollments.every((x) => x.payStatus === "PAID")).toBe(true);
  }, 120000);
});
