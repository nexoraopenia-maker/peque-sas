import "server-only";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { limaDate } from "@/lib/utils/date";
import { describeLog, type LogKind } from "@/lib/daycare/log";
import { membershipState, STATE_LABEL, weekdaysLabel } from "@/lib/memberships/pure";
import { membershipsReady } from "@/lib/memberships/service";
import { workshopsReady } from "@/lib/workshops/service";
import { buildNotices, type Notice } from "./notices-pure";

/**
 * Datos del portal de padres. REGLA DE SEGURIDAD: toda función que lee datos de un menor recibe un `MyChild`, y la ÚNICA
 * forma de obtenerlo es `requireMyChild`, que verifica en `ChildGuardian` que el apoderado de la sesión esté vinculado a ese
 * menor dentro de SU establecimiento. El tenantId y el apoderado salen de la sesión, nunca del navegador.
 * Se devuelven solo los campos que el apoderado debe ver (sin nombres de trabajadores ni DNI de terceros).
 */
export type Me = { id: string; tenantId: string };
export type MyChild = { readonly __brand: "MyChild"; readonly tenantId: string; readonly childId: string; readonly guardianId: string; readonly fullName: string };

export async function myChildren(g: Me) {
  const links = await db.childGuardian.findMany({
    where: { tenantId: g.tenantId, guardianId: g.id },
    include: { child: { select: { id: true, fullName: true, allergies: true, medicalAlerts: true, prepaidMinutes: true } } },
    orderBy: { child: { fullName: "asc" } },
  });
  return links.map((l) => l.child);
}

export async function requireMyChild(g: Me, childId: string): Promise<MyChild> {
  const link = await db.childGuardian.findFirst({
    where: { tenantId: g.tenantId, guardianId: g.id, childId: String(childId).slice(0, 64) },
    include: { child: { select: { fullName: true } } },
  });
  if (!link) notFound(); // mismo 404 que un id inexistente: no revela si el menor existe
  return { __brand: "MyChild", tenantId: g.tenantId, childId, guardianId: g.id, fullName: link.child.fullName };
}

const W = (c: MyChild) => ({ tenantId: c.tenantId, childId: c.childId });

export async function childOverview(c: MyChild) {
  const today = limaDate();
  const [child, attendance, open, enrollment, profile, pickups] = await Promise.all([
    db.child.findFirstOrThrow({ where: { id: c.childId, tenantId: c.tenantId }, select: { fullName: true, birthDate: true, allergies: true, medicalAlerts: true, prepaidMinutes: true } }),
    db.daycareAttendance.findFirst({ where: { ...W(c), date: today }, select: { status: true, checkInAt: true, checkOutAt: true, lateMinutes: true } }),
    db.playgroundSession.findFirst({ where: { ...W(c), status: "OPEN" }, select: { checkInAt: true, contractedMinutes: true } }),
    db.enrollment.findFirst({ where: { ...W(c), status: "ACTIVE" }, select: { entryTime: true, exitTime: true, schoolYear: true } }),
    db.daycareProfile.findFirst({ where: W(c), select: { bloodType: true, pediatrician: true, pediatricianPhone: true, insurance: true, medications: true, dietaryNotes: true, emergencyContactName: true, emergencyContactPhone: true, photoConsent: true } }),
    db.authorizedPickup.findMany({ where: { ...W(c), isActive: true }, select: { fullName: true, relationship: true } }),
  ]);
  return { child, attendance, openPlayground: open, enrollment, profile, pickups };
}

/** Bitácora de la pizarra: SOLO registros marcados como visibles para los padres. */
export async function dayLog(c: MyChild, date: string) {
  const logs = await db.daycareLog.findMany({ where: { ...W(c), date, visibleToParents: true }, orderBy: { occurredAt: "asc" }, select: { id: true, kind: true, subtype: true, level: true, notes: true, occurredAt: true, endedAt: true } });
  return logs.map((l) => ({ id: l.id, at: l.occurredAt, text: describeLog({ ...l, kind: l.kind as LogKind }) }));
}

export const recentNews = (c: MyChild) =>
  db.daycareNotification.findMany({ where: W(c), orderBy: { createdAt: "desc" }, take: 20, select: { id: true, message: true, createdAt: true } });

export async function attendanceMonth(c: MyChild, month: string) {
  return db.daycareAttendance.findMany({
    where: { ...W(c), date: { gte: `${month}-01`, lte: `${month}-31` } }, orderBy: { date: "asc" },
    select: { date: true, status: true, checkInAt: true, checkOutAt: true, lateMinutes: true },
  });
}

export const playgroundHistory = (c: MyChild) =>
  db.playgroundSession.findMany({ where: W(c), orderBy: { checkInAt: "desc" }, take: 20, select: { id: true, status: true, checkInAt: true, checkOutAt: true, contractedMinutes: true, amountCents: true } });

export async function incidents(c: MyChild) {
  const [daycare, playground] = await Promise.all([
    db.daycareIncident.findMany({ where: W(c), orderBy: { createdAt: "desc" }, take: 20, select: { id: true, date: true, type: true, description: true, parentNotified: true } }),
    db.playgroundIncident.findMany({ where: W(c), orderBy: { createdAt: "desc" }, take: 20, select: { id: true, createdAt: true, type: true, description: true } }),
  ]);
  return [
    ...daycare.map((i) => ({ id: i.id, date: i.date, area: "Guardería" as const, type: i.type, description: i.description })),
    ...playground.map((i) => ({ id: i.id, date: limaDate(i.createdAt), area: "Ludoteca" as const, type: i.type, description: i.description })),
  ].sort((a, b) => b.date.localeCompare(a.date));
}

export async function finances(c: MyChild) {
  const today = limaDate();
  const [child, ledger, invoices, sales] = await Promise.all([
    db.child.findFirstOrThrow({ where: { id: c.childId, tenantId: c.tenantId }, select: { prepaidMinutes: true } }),
    db.prepaidLedger.findMany({ where: W(c), orderBy: { createdAt: "desc" }, take: 30, select: { id: true, type: true, minutes: true, balanceAfter: true, createdAt: true } }),
    db.daycareInvoice.findMany({ where: W(c), orderBy: { period: "desc" }, select: { id: true, period: true, amountCents: true, dueDate: true, status: true, paidAt: true } }),
    db.sale.findMany({ where: W(c), orderBy: { createdAt: "desc" }, take: 20, select: { id: true, kind: true, totalCents: true, createdAt: true } }),
  ]);
  const pending = invoices.filter((i) => i.status === "PENDING");
  const overdue = pending.filter((i) => i.dueDate < today);
  return {
    prepaidMinutes: child.prepaidMinutes, ledger, invoices, sales,
    pendingCents: pending.reduce((n, i) => n + i.amountCents, 0), overdueCents: overdue.reduce((n, i) => n + i.amountCents, 0), overdueCount: overdue.length,
  };
}

export async function reservations(c: MyChild) {
  const today = limaDate();
  const rows = await db.reservation.findMany({
    where: { tenantId: c.tenantId, childId: c.childId }, orderBy: [{ date: "desc" }, { startTime: "asc" }], take: 40,
    select: { id: true, serviceType: true, date: true, startTime: true, endTime: true, status: true, attendees: true, packageName: true, totalAmountCents: true, advancePaidCents: true },
  });
  return { upcoming: rows.filter((r) => r.date >= today && (r.status === "PENDING" || r.status === "CONFIRMED")).sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime)), past: rows.filter((r) => !(r.date >= today && (r.status === "PENDING" || r.status === "CONFIRMED"))) };
}

// ---------- V2-7: membresías, talleres, pagos pendientes y avisos ----------
// Todo recibe un `MyChild` (verificado en ChildGuardian). Se devuelve solo lo que el apoderado debe ver: nada de nombres de trabajadores,
// notas internas, motivos de anulación ni de otros menores. Sin las migraciones 0029/0030 las funciones devuelven vacío.

export type MyMembership = Awaited<ReturnType<typeof childMemberships>>[number];
export async function childMemberships(c: MyChild) {
  if (!(await membershipsReady())) return [];
  const today = limaDate();
  const links = await db.membershipChild.findMany({ where: W(c), select: { membershipId: true } });
  if (links.length === 0) return [];
  const ids = links.map((l) => l.membershipId);
  const [rows, ledger] = await Promise.all([
    db.membership.findMany({
      where: { tenantId: c.tenantId, id: { in: ids } }, orderBy: { createdAt: "desc" },
      select: { id: true, planName: true, planKind: true, status: true, startsOn: true, endsOn: true, visitsLeft: true, minutesLeft: true, creditLeftCents: true, discountPercent: true, weekdays: true, shareable: true, maxChildren: true, priceCents: true },
    }),
    db.membershipLedger.findMany({
      where: { tenantId: c.tenantId, membershipId: { in: ids }, OR: [{ childId: c.childId }, { childId: null }] }, orderBy: { createdAt: "desc" }, take: 60,
      select: { id: true, membershipId: true, type: true, visitsDelta: true, minutesDelta: true, creditDelta: true, visitsAfter: true, minutesAfter: true, creditAfter: true, createdAt: true },
    }),
  ]);
  return rows.map((m) => {
    const state = membershipState(m, today);
    return { ...m, state, stateLabel: STATE_LABEL[state], weekdaysLabel: weekdaysLabel(m.weekdays), movements: ledger.filter((l) => l.membershipId === m.id).slice(0, 10) };
  });
}

export async function childWorkshops(c: MyChild) {
  const empty = { enrollments: [], upcoming: [], attendance: [], progress: [] };
  if (!(await workshopsReady())) return empty;
  const today = limaDate();
  const enrollments = await db.workshopEnrollment.findMany({
    where: { ...W(c), status: { in: ["ACTIVE", "WAITLIST", "COMPLETED"] } }, orderBy: { enrolledAt: "desc" },
    select: { id: true, workshopId: true, status: true, payStatus: true, priceCents: true, enrolledAt: true },
  });
  if (enrollments.length === 0) return empty;
  const workshopIds = [...new Set(enrollments.map((e) => e.workshopId))];
  const activeIds = [...new Set(enrollments.filter((e) => e.status === "ACTIVE").map((e) => e.workshopId))];
  const [workshops, sessions, attendance, progress] = await Promise.all([
    db.workshop.findMany({ where: { tenantId: c.tenantId, id: { in: workshopIds } }, select: { id: true, name: true, category: true, description: true, durationMinutes: true } }),
    activeIds.length ? db.workshopSession.findMany({ where: { tenantId: c.tenantId, workshopId: { in: activeIds }, status: "SCHEDULED", date: { gte: today } }, orderBy: [{ date: "asc" }, { startTime: "asc" }], take: 10, select: { id: true, workshopId: true, date: true, startTime: true, endTime: true } }) : Promise.resolve([]),
    db.workshopAttendance.findMany({ where: W(c), orderBy: { recordedAt: "desc" }, take: 15, select: { id: true, sessionId: true, status: true, recordedAt: true } }),
    // SOLO las observaciones que el docente marcó como visibles para los padres
    db.workshopProgress.findMany({ where: { ...W(c), visibleToParents: true }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, workshopId: true, rating: true, note: true, createdAt: true } }),
  ]);
  const name = new Map(workshops.map((w) => [w.id, w.name]));
  const attSessions = attendance.length ? await db.workshopSession.findMany({ where: { tenantId: c.tenantId, id: { in: attendance.map((a) => a.sessionId) } }, select: { id: true, workshopId: true, date: true, startTime: true } }) : [];
  const sessById = new Map(attSessions.map((x) => [x.id, x]));
  return {
    enrollments: enrollments.map((e) => ({ ...e, workshop: workshops.find((w) => w.id === e.workshopId) ?? null })),
    upcoming: sessions.map((x) => ({ ...x, workshopName: name.get(x.workshopId) ?? "Taller" })),
    attendance: attendance.map((a) => { const x = sessById.get(a.sessionId); return { id: a.id, status: a.status, date: x?.date ?? limaDate(a.recordedAt), startTime: x?.startTime ?? "", workshopName: x ? (name.get(x.workshopId) ?? "Taller") : "Taller" }; }),
    progress: progress.map((p) => ({ id: p.id, rating: p.rating, note: p.note, createdAt: p.createdAt, workshopName: name.get(p.workshopId) ?? "Taller" })),
  };
}

/** Pagos pendientes del menor: mensualidades, talleres sin pagar y membresías con pago pendiente. */
export async function pendingPayments(c: MyChild) {
  const [invoices, workshopsPending, memberships] = await Promise.all([
    db.daycareInvoice.findMany({ where: { ...W(c), status: "PENDING" }, orderBy: { dueDate: "asc" }, select: { id: true, period: true, amountCents: true, dueDate: true } }),
    workshopsReady().then((ok) => ok ? db.workshopEnrollment.findMany({ where: { ...W(c), status: { in: ["ACTIVE", "WAITLIST"] }, payStatus: "PENDING", priceCents: { gt: 0 } }, select: { id: true, workshopId: true, priceCents: true } }) : []),
    childMemberships(c),
  ]);
  const wnames = workshopsPending.length ? await db.workshop.findMany({ where: { tenantId: c.tenantId, id: { in: workshopsPending.map((e) => e.workshopId) } }, select: { id: true, name: true } }) : [];
  const today = limaDate();
  return {
    invoices: invoices.map((i) => ({ ...i, overdue: i.dueDate < today })),
    workshops: workshopsPending.map((e) => ({ id: e.id, priceCents: e.priceCents, workshopName: wnames.find((w) => w.id === e.workshopId)?.name ?? "Taller" })),
    memberships: memberships.filter((m) => m.state === "PENDING").map((m) => ({ id: m.id, planName: m.planName, priceCents: m.priceCents })),
  };
}

/** Avisos calculados (vencimientos, saldos bajos, talleres de hoy o mañana, pagos pendientes). Respetan los módulos contratados. */
export async function childNotices(c: MyChild, modules: { memberships: boolean; workshops: boolean }): Promise<Notice[]> {
  const today = limaDate();
  const base = `/parent-portal/children/${c.childId}`;
  const [mem, ws, pay] = await Promise.all([
    modules.memberships ? childMemberships(c) : Promise.resolve([]),
    modules.workshops ? childWorkshops(c) : Promise.resolve({ enrollments: [], upcoming: [], attendance: [], progress: [] }),
    pendingPayments(c),
  ]);
  const overdue = pay.invoices.filter((i) => i.overdue);
  return buildNotices({
    today,
    memberships: mem.map((m) => ({ id: m.id, planName: m.planName, state: m.state, endsOn: m.endsOn, visitsLeft: m.visitsLeft, minutesLeft: m.minutesLeft, creditLeftCents: m.creditLeftCents })),
    nextSessions: ws.upcoming.map((x) => ({ id: x.id, workshopName: x.workshopName, date: x.date, startTime: x.startTime })),
    pendingWorkshops: modules.workshops ? pay.workshops.map((w) => ({ id: w.id, workshopName: w.workshopName, priceCents: w.priceCents })) : [],
    overdueInvoices: { count: overdue.length, cents: overdue.reduce((n, i) => n + i.amountCents, 0) },
  }, base);
}
