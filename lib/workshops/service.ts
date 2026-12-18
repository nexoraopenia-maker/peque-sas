import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { audit } from "@/lib/audit";
import { BillingError, createSaleInTx, transact, type Payment, type Tx } from "@/lib/billing/service";
import { limaDate } from "@/lib/utils/date";
import { addDays, ageFit, ageMonths, isDate, isTime, planSessions, validateProgress, validateSlot, validateWorkshop, addMinutes } from "./pure";

/** Talleres (migración 0030). Sin ella nada de esto se usa y el resto del sistema sigue igual. */
export const workshopsReady = (q?: unknown) => tableExists("Workshop", q as never);
export const WORKSHOPS_HINT = "Falta aplicar la migración 0030 en la base de datos: los talleres aún no están disponibles";
async function need() { if (!(await workshopsReady())) throw new BillingError(WORKSHOPS_HINT); }
const isUnique = (e: unknown) => /UNIQUE|constraint/i.test(e instanceof Error ? e.message : "");

/** Quién puede ver qué taller: la docente solo los que tiene asignados; los demás roles, todos. */
export type Viewer = { id: string; role: string };
const scope = (v: Viewer) => (v.role === "TEACHER" ? { responsibleUserId: v.id } : {});

// ---------- Talleres ----------
export async function listWorkshops(tenantId: string, v: Viewer, includeArchived = false) {
  if (!(await workshopsReady())) return [];
  const rows = await db.workshop.findMany({ where: { tenantId, ...scope(v), ...(includeArchived ? {} : { status: { not: "ARCHIVED" } }) }, orderBy: [{ status: "asc" }, { name: "asc" }] });
  if (rows.length === 0) return [];
  const counts = await db.workshopEnrollment.groupBy({ by: ["workshopId", "status"], where: { tenantId, workshopId: { in: rows.map((r) => r.id) }, status: { in: ["ACTIVE", "WAITLIST"] } }, _count: { _all: true } });
  const next = await db.workshopSession.findMany({ where: { tenantId, workshopId: { in: rows.map((r) => r.id) }, status: "SCHEDULED", date: { gte: limaDate() } }, orderBy: [{ date: "asc" }, { startTime: "asc" }] });
  return rows.map((r) => ({ ...r, enrolled: counts.find((c) => c.workshopId === r.id && c.status === "ACTIVE")?._count._all ?? 0, waitlist: counts.find((c) => c.workshopId === r.id && c.status === "WAITLIST")?._count._all ?? 0, nextSession: next.find((s) => s.workshopId === r.id) ?? null }));
}

export async function getWorkshop(tenantId: string, v: Viewer, id: string) {
  if (!(await workshopsReady())) return null;
  return db.workshop.findFirst({ where: { id, tenantId, ...scope(v) } });
}

export async function saveWorkshop(tenantId: string, userId: string, id: string | null, input: Record<string, unknown>): Promise<string> {
  await need();
  const v = validateWorkshop(input);
  if (!v.ok) throw new BillingError(v.error);
  if (v.data.responsibleUserId && !(await db.user.findFirst({ where: { id: v.data.responsibleUserId, tenantId, isActive: true }, select: { id: true } }))) throw new BillingError("La persona responsable no es un trabajador del establecimiento");
  if (await db.workshop.findFirst({ where: { tenantId, name: v.data.name, ...(id ? { id: { not: id } } : {}) }, select: { id: true } })) throw new BillingError(`Ya existe un taller llamado «${v.data.name}»`);
  let wid: string;
  if (id) {
    const r = await db.workshop.updateMany({ where: { id, tenantId }, data: v.data });
    if (r.count !== 1) throw new BillingError("Taller no encontrado");
    wid = id;
    await promoteWaitlist(tenantId, wid);            // más cupos: la lista de espera avanza
  } else wid = (await db.workshop.create({ data: { tenantId, ...v.data } })).id;
  await audit({ tenantId, actorId: userId, action: id ? "workshop.update" : "workshop.create", entity: "Workshop", entityId: wid, metadata: { name: v.data.name, capacity: v.data.capacity } });
  return wid;
}

export async function setWorkshopStatus(tenantId: string, userId: string, id: string, status: "ACTIVE" | "PAUSED" | "ARCHIVED") {
  await need();
  const r = await db.workshop.updateMany({ where: { id, tenantId }, data: { status } });
  if (r.count !== 1) throw new BillingError("Taller no encontrado");
  await audit({ tenantId, actorId: userId, action: "workshop.status", entity: "Workshop", entityId: id, metadata: { status } });
}

// ---------- Horarios y sesiones ----------
export const listSlots = async (tenantId: string, workshopId: string) => ((await workshopsReady()) ? db.workshopSlot.findMany({ where: { tenantId, workshopId }, orderBy: [{ weekday: "asc" }, { startTime: "asc" }] }) : []);

export async function addSlot(tenantId: string, userId: string, workshopId: string, weekday: unknown, startTime: unknown) {
  await need();
  const v = validateSlot(weekday, startTime);
  if (!v.ok) throw new BillingError(v.error);
  const w = await db.workshop.findFirst({ where: { id: workshopId, tenantId }, select: { durationMinutes: true } });
  if (!w) throw new BillingError("Taller no encontrado");
  if (!addMinutes(v.startTime, w.durationMinutes)) throw new BillingError("La sesión no puede pasar de la medianoche");
  try { await db.workshopSlot.create({ data: { tenantId, workshopId, weekday: v.weekday, startTime: v.startTime } }); }
  catch (e) { throw isUnique(e) ? new BillingError("Ese horario ya existe") : e; }
  await audit({ tenantId, actorId: userId, action: "workshop.slot.add", entity: "Workshop", entityId: workshopId });
}
export async function removeSlot(tenantId: string, userId: string, slotId: string) {
  await need();
  const r = await db.workshopSlot.deleteMany({ where: { id: slotId, tenantId } });
  if (r.count !== 1) throw new BillingError("Horario no encontrado");
  await audit({ tenantId, actorId: userId, action: "workshop.slot.remove", entity: "WorkshopSlot", entityId: slotId });
}

/** Crea las sesiones del calendario de las próximas semanas según el horario semanal (las que ya existen se omiten: se puede repetir sin duplicar). */
export async function generateSessions(tenantId: string, userId: string, workshopId: string, weeks: number, from?: string) {
  await need();
  const w = await db.workshop.findFirst({ where: { id: workshopId, tenantId } });
  if (!w) throw new BillingError("Taller no encontrado");
  if (w.status !== "ACTIVE") throw new BillingError("Solo se programan sesiones de talleres activos");
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 26) throw new BillingError("Semanas: de 1 a 26");
  const start = from && isDate(from) ? from : limaDate();
  if (start < limaDate()) throw new BillingError("No se programan sesiones en el pasado");
  const slots = await db.workshopSlot.findMany({ where: { tenantId, workshopId } });
  if (slots.length === 0) throw new BillingError("Define primero el horario semanal del taller");
  let created = 0, skipped = 0;
  for (const s of planSessions(slots, start, weeks, w.durationMinutes)) {
    try { await db.workshopSession.create({ data: { tenantId, workshopId, date: s.date, startTime: s.startTime, endTime: s.endTime, capacity: w.capacity, responsibleName: w.responsibleName, createdById: userId } }); created++; }
    catch (e) { if (isUnique(e)) skipped++; else throw e; }
  }
  await audit({ tenantId, actorId: userId, action: "workshop.sessions.generate", entity: "Workshop", entityId: workshopId, metadata: { created, skipped, weeks } });
  return { created, skipped };
}

export async function addSession(tenantId: string, userId: string, workshopId: string, date: string, startTime: string) {
  await need();
  const w = await db.workshop.findFirst({ where: { id: workshopId, tenantId } });
  if (!w) throw new BillingError("Taller no encontrado");
  if (w.status !== "ACTIVE") throw new BillingError("Solo se programan sesiones de talleres activos");
  if (!isDate(date) || date < limaDate()) throw new BillingError("La fecha debe ser de hoy en adelante");
  if (!isTime(startTime)) throw new BillingError("Hora de inicio no válida (HH:MM)");
  const end = addMinutes(startTime, w.durationMinutes);
  if (!end) throw new BillingError("La sesión no puede pasar de la medianoche");
  try { return (await db.workshopSession.create({ data: { tenantId, workshopId, date, startTime, endTime: end, capacity: w.capacity, responsibleName: w.responsibleName, createdById: userId } })).id; }
  catch (e) { throw isUnique(e) ? new BillingError("Ya hay una sesión de este taller a esa hora") : e; }
}

export async function cancelSession(tenantId: string, userId: string, sessionId: string, reason: string) {
  await need();
  const why = reason.trim().replace(/\s+/g, " ");
  if (why.length < 3 || why.length > 120) throw new BillingError("Indica el motivo (3 a 120 caracteres)");
  const r = await db.workshopSession.updateMany({ where: { id: sessionId, tenantId, status: "SCHEDULED" }, data: { status: "CANCELLED", cancelReason: why } });
  if (r.count !== 1) throw new BillingError("La sesión no existe o ya terminó o fue cancelada");
  await audit({ tenantId, actorId: userId, action: "workshop.session.cancel", entity: "WorkshopSession", entityId: sessionId, metadata: { reason: why } });
}

/** Cierra una sesión (hoy o pasada) con las actividades realizadas y las observaciones. */
export async function completeSession(tenantId: string, userId: string, v: Viewer, sessionId: string, activities: string, notes: string) {
  await need();
  const s = await db.workshopSession.findFirst({ where: { id: sessionId, tenantId } });
  if (!s) throw new BillingError("Sesión no encontrada");
  await assertOwnWorkshop(tenantId, v, s.workshopId);
  if (s.status !== "SCHEDULED") throw new BillingError("La sesión ya terminó o fue cancelada");
  if (s.date > limaDate()) throw new BillingError("Una sesión futura no se puede terminar");
  const act = activities.trim().slice(0, 2000) || null;
  if (!act) throw new BillingError("Escribe las actividades realizadas");
  const r = await db.workshopSession.updateMany({ where: { id: sessionId, tenantId, status: "SCHEDULED" }, data: { status: "COMPLETED", activities: act, notes: notes.trim().slice(0, 2000) || null, completedAt: new Date() } });
  if (r.count !== 1) throw new BillingError("La sesión ya terminó");
  await audit({ tenantId, actorId: userId, action: "workshop.session.complete", entity: "WorkshopSession", entityId: sessionId });
}

/** Actualiza las actividades y observaciones de una sesión ya terminada (correcciones del docente). */
export async function updateSessionNotes(tenantId: string, userId: string, v: Viewer, sessionId: string, activities: string, notes: string) {
  await need();
  const s = await db.workshopSession.findFirst({ where: { id: sessionId, tenantId } });
  if (!s) throw new BillingError("Sesión no encontrada");
  await assertOwnWorkshop(tenantId, v, s.workshopId);
  if (s.status !== "COMPLETED") throw new BillingError("Solo se corrigen las notas de una sesión terminada");
  await db.workshopSession.updateMany({ where: { id: sessionId, tenantId, status: "COMPLETED" }, data: { activities: activities.trim().slice(0, 2000) || null, notes: notes.trim().slice(0, 2000) || null } });
  await audit({ tenantId, actorId: userId, action: "workshop.session.notes", entity: "WorkshopSession", entityId: sessionId });
}

async function assertOwnWorkshop(tenantId: string, v: Viewer, workshopId: string) {
  if (!(await db.workshop.findFirst({ where: { id: workshopId, tenantId, ...scope(v) }, select: { id: true } }))) throw new BillingError("Taller no encontrado");
}

// ---------- Inscripciones ----------
const payItem = (name: string, cents: number) => [{ kind: "WORKSHOP_ENROLLMENT" as const, description: `Taller ${name}`.slice(0, 160), quantity: 1, unitPriceCents: cents, totalCents: cents }];

export type EnrollInput = { tenantId: string; userId: string; workshopId: string; childId: string; guardianId?: string | null; pay: Payment | null; idempotencyKey: string };
/**
 * Inscribe a un niño. Con cupo queda INSCRITO (y se cobra si hay pago); sin cupo queda en LISTA DE ESPERA sin cobrar. El cupo se garantiza en una sola sentencia (dos
 * inscripciones simultáneas no pasan del cupo) y un índice único evita inscribir dos veces al mismo niño. Sin pago, queda con el pago pendiente.
 */
export async function enrollChild(i: EnrollInput): Promise<{ enrollmentId: string; status: "ACTIVE" | "WAITLIST"; saleId: string | null; ageWarning: "BELOW" | "ABOVE" | null }> {
  await need();
  return transact(async (tx) => {
    const w = await tx.workshop.findFirst({ where: { id: i.workshopId, tenantId: i.tenantId } });
    if (!w) throw new BillingError("Taller no encontrado");
    if (w.status !== "ACTIVE") throw new BillingError("El taller no recibe inscripciones (está en pausa o archivado)");
    const child = await tx.child.findFirst({ where: { id: i.childId, tenantId: i.tenantId }, select: { id: true, birthDate: true } });
    if (!child) throw new BillingError("Niño no válido");
    if (i.guardianId && !(await tx.guardian.findFirst({ where: { id: i.guardianId, tenantId: i.tenantId }, select: { id: true } }))) throw new BillingError("Apoderado no válido");
    const id = randomUUID(), now = new Date().toISOString();
    let status: "ACTIVE" | "WAITLIST" = "ACTIVE";
    try {
      const n = await tx.$executeRaw`INSERT INTO "WorkshopEnrollment" ("id","tenantId","workshopId","childId","guardianId","status","priceCents","payStatus","enrolledAt","createdById","updatedAt")
        SELECT ${id}, w."tenantId", w."id", ${i.childId}, ${i.guardianId ?? null}, 'ACTIVE', ${w.priceCents}, ${w.priceCents === 0 ? "WAIVED" : "PENDING"}, ${now}, ${i.userId}, ${now} FROM "Workshop" w
        WHERE w."id" = ${w.id} AND w."tenantId" = ${i.tenantId} AND (SELECT COUNT(*) FROM "WorkshopEnrollment" e WHERE e."tenantId" = w."tenantId" AND e."workshopId" = w."id" AND e."status" = 'ACTIVE') < w."capacity"`;
      if (n !== 1) {
        status = "WAITLIST";
        await tx.workshopEnrollment.create({ data: { id, tenantId: i.tenantId, workshopId: w.id, childId: i.childId, guardianId: i.guardianId ?? null, status: "WAITLIST", priceCents: w.priceCents, payStatus: w.priceCents === 0 ? "WAIVED" : "PENDING", createdById: i.userId } });
      }
    } catch (e) { if (isUnique(e)) throw new BillingError("Ese niño ya está inscrito (o en lista de espera) en este taller"); throw e; }
    let saleId: string | null = null;
    if (status === "ACTIVE" && i.pay && w.priceCents > 0) saleId = await chargeEnrollment(tx, i.tenantId, i.userId, id, w.name, w.priceCents, child.id, i.pay, i.idempotencyKey);
    const fit = child.birthDate ? ageFit(ageMonths(child.birthDate, new Date()), w.minAgeMonths, w.maxAgeMonths) : "OK";
    return { enrollmentId: id, status, saleId, ageWarning: fit === "OK" ? null : fit };
  }).then(async (r) => { await audit({ tenantId: i.tenantId, actorId: i.userId, action: "workshop.enroll", entity: "WorkshopEnrollment", entityId: r.enrollmentId, metadata: { status: r.status } }); return r; });
}

async function chargeEnrollment(tx: Tx, tenantId: string, userId: string, enrollmentId: string, name: string, priceCents: number, childId: string, pay: Payment, key: string) {
  const { saleId } = await createSaleInTx(tx, { tenantId, userId, kind: "WORKSHOP", pay, childId, idempotencyKey: `ws:${key}`, items: payItem(name, priceCents) });
  const r = await tx.workshopEnrollment.updateMany({ where: { id: enrollmentId, tenantId, status: "ACTIVE", payStatus: "PENDING" }, data: { payStatus: "PAID", saleId } });
  if (r.count !== 1) throw new BillingError("La inscripción ya fue cobrada o no está activa");
  return saleId;
}

export async function payEnrollment(i: { tenantId: string; userId: string; enrollmentId: string; pay: Payment; idempotencyKey: string }) {
  await need();
  return transact(async (tx) => {
    const e = await tx.workshopEnrollment.findFirst({ where: { id: i.enrollmentId, tenantId: i.tenantId } });
    if (!e) throw new BillingError("Inscripción no encontrada");
    if (e.status !== "ACTIVE") throw new BillingError("Solo se cobra una inscripción activa (la lista de espera no paga hasta tener cupo)");
    if (e.payStatus !== "PENDING") throw new BillingError("Esta inscripción no tiene un pago pendiente");
    const w = await tx.workshop.findFirstOrThrow({ where: { id: e.workshopId, tenantId: i.tenantId }, select: { name: true } });
    return { saleId: await chargeEnrollment(tx, i.tenantId, i.userId, e.id, w.name, e.priceCents, e.childId, i.pay, i.idempotencyKey) };
  });
}

/** Cancela una inscripción con motivo (el dinero cobrado se devuelve desde Caja, con su devolución) y promueve al primero de la lista de espera. */
export async function cancelEnrollment(tenantId: string, userId: string, enrollmentId: string, reason: string) {
  await need();
  const why = reason.trim().replace(/\s+/g, " ");
  if (why.length < 3 || why.length > 120) throw new BillingError("Indica el motivo (3 a 120 caracteres)");
  const workshopId = await transact(async (tx) => {
    const e = await tx.workshopEnrollment.findFirst({ where: { id: enrollmentId, tenantId } });
    if (!e) throw new BillingError("Inscripción no encontrada");
    const r = await tx.workshopEnrollment.updateMany({ where: { id: enrollmentId, tenantId, status: { in: ["ACTIVE", "WAITLIST"] } }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: why } });
    if (r.count !== 1) throw new BillingError("La inscripción ya estaba cancelada o terminada");
    return e.workshopId;
  });
  await promoteWaitlist(tenantId, workshopId);
  await audit({ tenantId, actorId: userId, action: "workshop.enroll.cancel", entity: "WorkshopEnrollment", entityId: enrollmentId, metadata: { reason: why } });
}

/** Pasa a INSCRITOS a quienes esperan, por orden de llegada, mientras haya cupo. Idempotente. */
export async function promoteWaitlist(tenantId: string, workshopId: string): Promise<number> {
  let promoted = 0;
  for (let guard = 0; guard < 50; guard++) {
    const ok = await transact(async (tx) => {
      const w = await tx.workshop.findFirst({ where: { id: workshopId, tenantId } });
      if (!w || w.status === "ARCHIVED") return false;
      const next = await tx.workshopEnrollment.findFirst({ where: { tenantId, workshopId, status: "WAITLIST" }, orderBy: [{ enrolledAt: "asc" }, { id: "asc" }] });
      if (!next) return false;
      const now = new Date().toISOString();
      const n = await tx.$executeRaw`UPDATE "WorkshopEnrollment" SET "status" = 'ACTIVE', "updatedAt" = ${now} WHERE "id" = ${next.id} AND "tenantId" = ${tenantId} AND "status" = 'WAITLIST'
        AND (SELECT COUNT(*) FROM "WorkshopEnrollment" e WHERE e."tenantId" = ${tenantId} AND e."workshopId" = ${workshopId} AND e."status" = 'ACTIVE') < ${w.capacity}`;
      return n === 1;
    });
    if (!ok) break;
    promoted++;
  }
  return promoted;
}

// ---------- Asistencia, visitas sueltas y progreso ----------
export async function markAttendance(i: { tenantId: string; userId: string; viewer: Viewer; sessionId: string; childId: string; status: "PRESENT" | "ABSENT" | "EXCUSED"; note?: string }) {
  await need();
  if (!["PRESENT", "ABSENT", "EXCUSED"].includes(i.status)) throw new BillingError("Estado de asistencia no válido");
  return transact(async (tx) => {
    const s = await tx.workshopSession.findFirst({ where: { id: i.sessionId, tenantId: i.tenantId } });
    if (!s) throw new BillingError("Sesión no encontrada");
    if (!(await tx.workshop.findFirst({ where: { id: s.workshopId, tenantId: i.tenantId, ...scope(i.viewer) }, select: { id: true } }))) throw new BillingError("Sesión no encontrada");
    if (s.status === "CANCELLED") throw new BillingError("La sesión fue cancelada");
    if (s.date > limaDate()) throw new BillingError("La asistencia se registra desde el día de la sesión");
    const enr = await tx.workshopEnrollment.findFirst({ where: { tenantId: i.tenantId, workshopId: s.workshopId, childId: i.childId, status: { in: ["ACTIVE", "COMPLETED"] } } });
    const existing = await tx.workshopAttendance.findFirst({ where: { tenantId: i.tenantId, sessionId: s.id, childId: i.childId } });
    if (!enr && !existing) throw new BillingError("El niño no está inscrito en este taller (para una visita suelta usa «Agregar visita»)");
    const note = (i.note ?? "").trim().slice(0, 300) || null;
    if (existing) { await tx.workshopAttendance.updateMany({ where: { id: existing.id, tenantId: i.tenantId }, data: { status: i.status, note, recordedById: i.userId } }); return { id: existing.id }; }
    return { id: (await tx.workshopAttendance.create({ data: { tenantId: i.tenantId, sessionId: s.id, childId: i.childId, enrollmentId: enr?.id ?? null, status: i.status, note, recordedById: i.userId } })).id };
  });
}

/** Visita suelta: un niño sin inscripción asiste a una sesión (con cupo y, si el taller lo admite, con su pago). */
export async function dropIn(i: { tenantId: string; userId: string; sessionId: string; childId: string; pay: Payment | null; idempotencyKey: string }) {
  await need();
  return transact(async (tx) => {
    const s = await tx.workshopSession.findFirst({ where: { id: i.sessionId, tenantId: i.tenantId } });
    if (!s) throw new BillingError("Sesión no encontrada");
    if (s.status !== "SCHEDULED") throw new BillingError("La sesión ya terminó o fue cancelada");
    const w = await tx.workshop.findFirstOrThrow({ where: { id: s.workshopId, tenantId: i.tenantId } });
    if (w.dropInPriceCents === null) throw new BillingError("Este taller no admite visitas sueltas");
    if (!(await tx.child.findFirst({ where: { id: i.childId, tenantId: i.tenantId }, select: { id: true } }))) throw new BillingError("Niño no válido");
    if (await tx.workshopEnrollment.findFirst({ where: { tenantId: i.tenantId, workshopId: w.id, childId: i.childId, status: { in: ["ACTIVE", "WAITLIST"] } }, select: { id: true } })) throw new BillingError("El niño ya está inscrito en el taller: marca su asistencia");
    const id = randomUUID(), now = new Date().toISOString();
    let n: number;
    try {
      n = await tx.$executeRaw`INSERT INTO "WorkshopAttendance" ("id","tenantId","sessionId","childId","status","recordedById","recordedAt","updatedAt")
        SELECT ${id}, s."tenantId", s."id", ${i.childId}, 'PRESENT', ${i.userId}, ${now}, ${now} FROM "WorkshopSession" s
        WHERE s."id" = ${s.id} AND s."tenantId" = ${i.tenantId} AND s."status" = 'SCHEDULED'
          AND (SELECT COUNT(*) FROM "WorkshopEnrollment" e WHERE e."tenantId" = s."tenantId" AND e."workshopId" = s."workshopId" AND e."status" = 'ACTIVE')
            + (SELECT COUNT(*) FROM "WorkshopAttendance" a WHERE a."tenantId" = s."tenantId" AND a."sessionId" = s."id" AND a."enrollmentId" IS NULL) < s."capacity"`;
    } catch (e) { if (isUnique(e)) throw new BillingError("Ese niño ya está en la sesión"); throw e; }
    if (n !== 1) throw new BillingError("La sesión no tiene cupo");
    let saleId: string | null = null;
    if (i.pay && w.dropInPriceCents > 0) {
      saleId = (await createSaleInTx(tx, { tenantId: i.tenantId, userId: i.userId, kind: "WORKSHOP", pay: i.pay, childId: i.childId, idempotencyKey: `wsd:${i.idempotencyKey}`, items: payItem(`${w.name} (visita suelta)`, w.dropInPriceCents) })).saleId;
      await tx.workshopAttendance.updateMany({ where: { id, tenantId: i.tenantId }, data: { saleId } });
    }
    return { id, saleId };
  });
}

export async function addProgress(i: { tenantId: string; userId: string; viewer: Viewer; workshopId: string; childId: string; sessionId?: string | null; rating: unknown; note: unknown; visibleToParents: boolean }) {
  await need();
  const v = validateProgress({ rating: i.rating, note: i.note });
  if (!v.ok) throw new BillingError(v.error);
  await assertOwnWorkshop(i.tenantId, i.viewer, i.workshopId);
  const took = (await db.workshopEnrollment.findFirst({ where: { tenantId: i.tenantId, workshopId: i.workshopId, childId: i.childId }, select: { id: true } }))
    ?? (await db.workshopAttendance.findFirst({ where: { tenantId: i.tenantId, childId: i.childId, sessionId: { in: (await db.workshopSession.findMany({ where: { tenantId: i.tenantId, workshopId: i.workshopId }, select: { id: true } })).map((s) => s.id) } }, select: { id: true } }));
  if (!took) throw new BillingError("El niño no participa en este taller");
  if (i.sessionId && !(await db.workshopSession.findFirst({ where: { id: i.sessionId, tenantId: i.tenantId, workshopId: i.workshopId }, select: { id: true } }))) throw new BillingError("Sesión no válida");
  const row = await db.workshopProgress.create({ data: { tenantId: i.tenantId, workshopId: i.workshopId, childId: i.childId, sessionId: i.sessionId ?? null, rating: v.rating, note: v.note, visibleToParents: i.visibleToParents, createdById: i.userId } });
  await audit({ tenantId: i.tenantId, actorId: i.userId, action: "workshop.progress", entity: "WorkshopProgress", entityId: row.id });
  return row.id;
}

// ---------- Lecturas ----------
export async function workshopDetail(tenantId: string, v: Viewer, id: string) {
  const w = await getWorkshop(tenantId, v, id);
  if (!w) return null;
  const [slots, enrollments, sessions] = await Promise.all([
    listSlots(tenantId, id),
    db.workshopEnrollment.findMany({ where: { tenantId, workshopId: id }, orderBy: [{ status: "asc" }, { enrolledAt: "asc" }] }),
    db.workshopSession.findMany({ where: { tenantId, workshopId: id }, orderBy: [{ date: "desc" }, { startTime: "desc" }], take: 60 }),
  ]);
  const kids = new Map((enrollments.length ? await db.child.findMany({ where: { tenantId, id: { in: enrollments.map((e) => e.childId) } }, select: { id: true, fullName: true, birthDate: true } }) : []).map((c) => [c.id, c]));
  const att = sessions.length ? await db.workshopAttendance.groupBy({ by: ["sessionId", "status"], where: { tenantId, sessionId: { in: sessions.map((s) => s.id) } }, _count: { _all: true } }) : [];
  return { workshop: w, slots, enrollments: enrollments.map((e) => ({ ...e, childName: kids.get(e.childId)?.fullName ?? "—", ageM: kids.get(e.childId)?.birthDate ? ageMonths(kids.get(e.childId)!.birthDate!, new Date()) : null })), sessions: sessions.map((s) => ({ ...s, present: att.find((a) => a.sessionId === s.id && a.status === "PRESENT")?._count._all ?? 0, absent: att.filter((a) => a.sessionId === s.id && a.status !== "PRESENT").reduce((n, a) => n + a._count._all, 0) })) };
}

export async function sessionsBetween(tenantId: string, v: Viewer, from: string, to: string) {
  if (!(await workshopsReady())) return [];
  const sessions = await db.workshopSession.findMany({ where: { tenantId, date: { gte: from, lte: to }, workshopId: { in: (await db.workshop.findMany({ where: { tenantId, ...scope(v) }, select: { id: true } })).map((w) => w.id) } }, orderBy: [{ date: "asc" }, { startTime: "asc" }] });
  const ws = new Map((sessions.length ? await db.workshop.findMany({ where: { tenantId, id: { in: [...new Set(sessions.map((s) => s.workshopId))] } }, select: { id: true, name: true, category: true } }) : []).map((w) => [w.id, w]));
  const enrolled = sessions.length ? await db.workshopEnrollment.groupBy({ by: ["workshopId"], where: { tenantId, status: "ACTIVE", workshopId: { in: [...ws.keys()] } }, _count: { _all: true } }) : [];
  const drops = sessions.length ? await db.workshopAttendance.groupBy({ by: ["sessionId"], where: { tenantId, enrollmentId: null, sessionId: { in: sessions.map((s) => s.id) } }, _count: { _all: true } }) : [];
  return sessions.map((s) => ({ ...s, workshopName: ws.get(s.workshopId)?.name ?? "—", category: ws.get(s.workshopId)?.category ?? "OTRO", enrolled: enrolled.find((e) => e.workshopId === s.workshopId)?._count._all ?? 0, dropIns: drops.find((d) => d.sessionId === s.id)?._count._all ?? 0 }));
}

export async function sessionRoster(tenantId: string, v: Viewer, sessionId: string) {
  if (!(await workshopsReady())) return null;
  const s = await db.workshopSession.findFirst({ where: { id: sessionId, tenantId } });
  if (!s) return null;
  const w = await getWorkshop(tenantId, v, s.workshopId);
  if (!w) return null;
  const [enrolled, att, progress] = await Promise.all([
    db.workshopEnrollment.findMany({ where: { tenantId, workshopId: w.id, status: { in: ["ACTIVE", "COMPLETED"] } }, orderBy: { enrolledAt: "asc" } }),
    db.workshopAttendance.findMany({ where: { tenantId, sessionId } }),
    db.workshopProgress.findMany({ where: { tenantId, workshopId: w.id, sessionId }, orderBy: { createdAt: "asc" } }),
  ]);
  const ids = [...new Set([...enrolled.map((e) => e.childId), ...att.map((a) => a.childId)])];
  const kids = new Map((ids.length ? await db.child.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, fullName: true, allergies: true, medicalAlerts: true } }) : []).map((c) => [c.id, c]));
  const rows = ids.map((id) => { const a = att.find((x) => x.childId === id); const e = enrolled.find((x) => x.childId === id); const c = kids.get(id); return { childId: id, name: c?.fullName ?? "—", alert: [c?.allergies, c?.medicalAlerts].filter(Boolean).join(" · ") || null, enrolled: !!e, payStatus: e?.payStatus ?? null, dropIn: !!a && !a.enrollmentId, status: a?.status ?? null, note: a?.note ?? null }; }).sort((x, y) => x.name.localeCompare(y.name));
  return { session: s, workshop: w, rows, progress, dropIns: att.filter((a) => !a.enrollmentId).length, seats: s.capacity - enrolled.filter((e) => e.status === "ACTIVE").length - att.filter((a) => !a.enrollmentId).length };
}

/** Historial de participación de un niño: sus talleres, asistencia y notas de progreso (para el personal). */
export async function childHistory(tenantId: string, v: Viewer, childId: string) {
  if (!(await workshopsReady())) return null;
  const child = await db.child.findFirst({ where: { id: childId, tenantId }, select: { id: true, fullName: true } });
  if (!child) return null;
  const visible = (await db.workshop.findMany({ where: { tenantId, ...scope(v) }, select: { id: true, name: true } }));
  const wid = visible.map((w) => w.id), name = new Map(visible.map((w) => [w.id, w.name]));
  const [enrollments, attendance, progress] = await Promise.all([
    db.workshopEnrollment.findMany({ where: { tenantId, childId, workshopId: { in: wid } }, orderBy: { enrolledAt: "desc" } }),
    db.workshopAttendance.findMany({ where: { tenantId, childId }, orderBy: { recordedAt: "desc" }, take: 200 }),
    db.workshopProgress.findMany({ where: { tenantId, childId, workshopId: { in: wid } }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  const sess = attendance.length ? await db.workshopSession.findMany({ where: { tenantId, id: { in: attendance.map((a) => a.sessionId) }, workshopId: { in: wid } } }) : [];
  const rows = attendance.flatMap((a) => { const s = sess.find((x) => x.id === a.sessionId); return s ? [{ ...a, date: s.date, startTime: s.startTime, workshop: name.get(s.workshopId) ?? "—", activities: s.activities }] : []; });
  return { child, enrollments: enrollments.map((e) => ({ ...e, workshop: name.get(e.workshopId) ?? "—" })), attendance: rows, progress: progress.map((p) => ({ ...p, workshop: name.get(p.workshopId) ?? "—" })) };
}

/** Sesiones de hoy (programadas o terminadas) y alumnos inscritos en esos talleres, para el panel principal. */
export async function workshopsToday(tenantId: string) {
  if (!(await workshopsReady())) return { today: 0, seats: 0 };
  const sessions = await db.workshopSession.findMany({ where: { tenantId, date: limaDate(), status: { not: "CANCELLED" } }, select: { workshopId: true } });
  if (sessions.length === 0) return { today: 0, seats: 0 };
  const seats = await db.workshopEnrollment.count({ where: { tenantId, status: "ACTIVE", workshopId: { in: [...new Set(sessions.map((s) => s.workshopId))] } } });
  return { today: sessions.length, seats };
}

/** Busca niños por nombre, o por DNI, teléfono o nombre de su apoderado (para inscribir). */
export async function findChildren(tenantId: string, q: string) {
  const term = q.trim().slice(0, 40);
  if (term.length < 2) return [];
  const digits = term.replace(/\D/g, "");
  const kids = await db.child.findMany({ where: { tenantId, OR: [{ fullName: { contains: term } }, { guardians: { some: { guardian: { OR: [{ dni: term }, ...(digits.length >= 6 ? [{ phoneDigits: digits }] : []), { fullName: { contains: term } }] } } } }] }, take: 8, orderBy: { fullName: "asc" },
    select: { id: true, fullName: true, birthDate: true, guardians: { select: { guardianId: true, guardian: { select: { fullName: true } } }, take: 1 } } });
  return kids.map((k) => ({ id: k.id, name: k.fullName, ageM: k.birthDate ? ageMonths(k.birthDate, new Date()) : null, guardianId: k.guardians[0]?.guardianId ?? null, guardian: k.guardians[0]?.guardian.fullName ?? null }));
}

export { addDays };
