import { refundsBetween } from "@/lib/reservations/events";
import { saleRefundsTotal } from "@/lib/pos/drawer";
import "server-only";
import { tenantDb } from "@/lib/db/tenant";
import { db } from "@/lib/db";
import { getOpenSession, sessionTotals } from "@/lib/billing/service";
import { limaDate } from "@/lib/utils/date";
import { addDays } from "@/lib/reservations/calendar";
import { loadCatalog, lowStock } from "@/lib/inventory/catalog";
import { listMemberships } from "@/lib/memberships/service";
import { workshopsToday } from "@/lib/workshops/service";
import { getTimeSettings } from "@/lib/playground/settings";
import { getOccupancy, type OccupancyData } from "@/lib/playground/occupancy";
import { stateTimeline } from "@/lib/playground/time";
import { limaDayBounds, upcomingBirthdays, type Birthday, type WidgetKey } from "./pure";

export type DashboardData = {
  today: string;
  playgroundPresent?: { present: number; capacity: number };
  /** niños presentes con la línea de tiempo de cada uno (el panel decide en vivo quién está por vencer, agotado o excedido) */
  ending?: { items: { id: string; name: string; bracelet: string; warnAt: number; dueAt: number; billedFrom: number }[]; serverNow: number; soundDefault: boolean };
  occupancy?: OccupancyData;
  daycarePresent?: { present: number; capacity: number };
  revenue?: { totalCents: number; sales: number };
  cash?: { open: boolean; openedAt: Date | null; shiftSalesCents: number; shiftSales: number };
  reservations?: { total: number; items: { id: string; startTime: string; endTime: string; serviceType: string; contactName: string; attendees: number; status: string }[] };
  events?: { id: string; date: string; startTime: string; serviceType: string; contactName: string; attendees: number; status: string }[];
  birthdays?: Birthday[];
  overdue?: { count: number; totalCents: number };
  workshops?: { today: number; seats: number };
  memberships?: { active: number; expiring: number; expired: number; pending: number };
  stock?: { low: number; items: { id: string; name: string; stock: number; unit: string; minStock: number }[] };
};

/**
 * Datos del dashboard. TODA consulta pasa por tenantDb(tenantId) (el tenantId sale de la sesión) y solo se calculan los widgets
 * que el rol y los módulos permiten (`wanted`): un rol sin permiso para ver ingresos nunca los consulta.
 */
export async function getDashboard(tenantId: string, wanted: Set<WidgetKey>, now = new Date()): Promise<DashboardData> {
  const tdb = tenantDb(tenantId);
  const today = limaDate(now);
  const { start, end } = limaDayBounds(today);
  const out: DashboardData = { today };
  const need = (k: WidgetKey) => wanted.has(k);
  const tenant = need("playgroundPresent") || need("daycarePresent") ? await db.tenant.findUnique({ where: { id: tenantId }, select: { playgroundCapacity: true, daycareCapacity: true } }) : null;

  await Promise.all([
    need("playgroundEnding") && (async () => {
      const [sessions, rules] = await Promise.all([
        tdb.playgroundSession.findMany({ where: { status: "OPEN" }, select: { id: true, braceletCode: true, checkInAt: true, contractedMinutes: true, child: { select: { fullName: true } } }, orderBy: { checkInAt: "asc" }, take: 500 }),
        getTimeSettings(tenantId),
      ]);
      out.ending = { serverNow: now.getTime(), soundDefault: rules.soundEnabled, items: sessions.map((s) => ({ id: s.id, name: s.child.fullName, bracelet: s.braceletCode, ...stateTimeline(s, rules) })) };
    })(),
    need("occupancy") && getOccupancy(tenantId, now).then((o) => { out.occupancy = o; }),
    need("playgroundPresent") && tdb.playgroundSession.count({ where: { status: "OPEN" } }).then((n) => { out.playgroundPresent = { present: n, capacity: tenant?.playgroundCapacity ?? 0 }; }),
    need("daycarePresent") && tdb.daycareAttendance.count({ where: { date: today, status: "PRESENT", checkOutAt: null } }).then((n) => { out.daycarePresent = { present: n, capacity: tenant?.daycareCapacity ?? 0 }; }),
    need("revenue") && Promise.all([tdb.sale.aggregate({ where: { createdAt: { gte: start, lt: end } }, _sum: { totalCents: true }, _count: { _all: true } }), refundsBetween(tenantId, start, new Date(end.getTime() - 1)), saleRefundsTotal(tenantId, start, new Date(end.getTime() - 1))]).then(([a, rf, sr]) => { out.revenue = { totalCents: (a._sum.totalCents ?? 0) - rf.totalCents - sr, sales: a._count._all }; }),   // las devoluciones del día restan (Fase 6b)
    need("cash") && (async () => {
      const open = await getOpenSession(tenantId);
      const t = open ? await sessionTotals(tenantId, open.id) : null;
      out.cash = { open: !!open, openedAt: open?.openedAt ?? null, shiftSalesCents: t?.total ?? 0, shiftSales: t?.count ?? 0 };
    })(),
    need("reservations") && Promise.all([
      tdb.reservation.count({ where: { date: today, status: { in: ["PENDING", "CONFIRMED"] } } }),
      tdb.reservation.findMany({ where: { date: today, status: { in: ["PENDING", "CONFIRMED"] } }, orderBy: { startTime: "asc" }, take: 6, select: { id: true, startTime: true, endTime: true, serviceType: true, contactName: true, attendees: true, status: true } }),
    ]).then(([total, items]) => { out.reservations = { total, items }; }),
    need("events") && tdb.reservation.findMany({
      where: { date: { gt: today, lte: addDays(today, 7) }, status: { in: ["PENDING", "CONFIRMED"] }, serviceType: { in: ["CUMPLEANOS", "EVENTO"] } },
      orderBy: [{ date: "asc" }, { startTime: "asc" }], take: 5, select: { id: true, date: true, startTime: true, serviceType: true, contactName: true, attendees: true, status: true },
    }).then((r) => { out.events = r; }),
    need("birthdays") && tdb.child.findMany({ where: { birthDate: { not: null } }, select: { id: true, fullName: true, birthDate: true }, take: 2000 }).then((c) => { out.birthdays = upcomingBirthdays(c, today, 14).slice(0, 6); }),
    need("overdue") && tdb.daycareInvoice.aggregate({ where: { status: "PENDING", dueDate: { lt: today } }, _sum: { amountCents: true }, _count: { _all: true } }).then((a) => { out.overdue = { count: a._count._all, totalCents: a._sum.amountCents ?? 0 }; }),
    need("workshops") && workshopsToday(tenantId).then((w) => { out.workshops = w; }),
    need("memberships") && listMemberships(tenantId).then((m) => { out.memberships = { active: m.summary.active, expiring: m.summary.expiring, expired: m.summary.expired, pending: m.summary.pending }; }),
    need("stock") && loadCatalog(tenantId).then(({ rows }) => { const low = lowStock(rows); out.stock = { low: low.length, items: low.slice(0, 8).map((r) => ({ id: r.id, name: r.name, stock: r.stock, unit: r.unit, minStock: r.minStock })) }; }),
  ].filter(Boolean) as Promise<unknown>[]);
  return out;
}
