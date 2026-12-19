import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { BillingError, transact } from "@/lib/billing/service";
import { addLineTx, eventAccountTx, sessionAccountTx, type LineInput } from "./tx";
import { chargedCents } from "./pure";
import { accountsReady } from "./service";
import { pendingOrderNumbers } from "./tx";
import { quotePlayground } from "@/lib/billing/service";

/**
 * Tablero de cuentas abiertas (V2-16): TODAS las cuentas de consumo vivas de un establecimiento en una sola lista —menores con sesión en la ludoteca, apoderados, grupos y
 * eventos—, con lo que recepción necesita para cargar y cobrar: niño, apoderado, hora de ingreso y salida prevista, origen y total. Las cuentas de mesa o de pedido (Cafetería)
 * no entran: se ven en «Cafetería y mesas».
 */
export type AccountOrigin = "SESSION" | "GUARDIAN" | "GROUP" | "EVENT";
export const ORIGIN_LABEL: Record<AccountOrigin, string> = { SESSION: "Ludoteca", GUARDIAN: "Apoderado", GROUP: "Grupo", EVENT: "Evento" };

export type AccountCard = {
  id: string; origin: AccountOrigin; title: string; guardianName: string | null; openedAt: Date;
  /** Solo cuentas de ludoteca: ingreso y salida prevista (ingreso + tiempo contratado) */
  checkInAt: Date | null; plannedOutAt: Date | null;
  /** Solo eventos: «2026-12-20 15:00–17:00» */
  eventWhen: string | null;
  totalCents: number; lineCount: number; sessionId: string | null; reservationId: string | null; childId: string | null;
};

export async function openAccountBoard(tenantId: string): Promise<AccountCard[]> {
  if (!(await accountsReady())) return [];
  const cards = await boardCards(tenantId);
  // Niños que ya estaban dentro antes de que el ingreso abriera su cuenta (o cuya cuenta aún no existe): se muestran igual, con total 0; la cuenta se crea al primer cargo
  const withAccount = new Set(cards.flatMap((c) => (c.sessionId ? [c.sessionId] : [])));
  const open = await db.playgroundSession.findMany({ where: { tenantId, status: "OPEN" }, orderBy: { checkInAt: "asc" }, take: 300, select: { id: true, childId: true, checkInAt: true, contractedMinutes: true } });
  const missing = open.filter((s) => !withAccount.has(s.id));
  if (missing.length === 0) return cards;
  const [kids, links] = await Promise.all([
    db.child.findMany({ where: { tenantId, id: { in: missing.map((s) => s.childId) } }, select: { id: true, fullName: true } }),
    db.childGuardian.findMany({ where: { tenantId, childId: { in: missing.map((s) => s.childId) } }, orderBy: { canPickup: "desc" }, select: { childId: true, guardian: { select: { fullName: true } } } }),
  ]);
  const name = new Map(kids.map((k) => [k.id, k.fullName])), g = new Map<string, string>();
  for (const l of links) if (!g.has(l.childId)) g.set(l.childId, l.guardian.fullName);
  const virtual: AccountCard[] = missing.map((s) => ({
    id: `${VIRTUAL_PREFIX}${s.id}`, origin: "SESSION", title: name.get(s.childId) ?? "Menor", guardianName: g.get(s.childId) ?? null, openedAt: s.checkInAt, checkInAt: s.checkInAt,
    plannedOutAt: new Date(s.checkInAt.getTime() + s.contractedMinutes * 60_000), eventWhen: null, totalCents: 0, lineCount: 0, sessionId: s.id, reservationId: null, childId: s.childId,
  }));
  return [...cards, ...virtual];
}

/** Id de una «cuenta virtual»: la sesión abierta cuya cuenta todavía no existe. */
export const VIRTUAL_PREFIX = "session:";

async function boardCards(tenantId: string): Promise<AccountCard[]> {
  const tabIds = (await tableExists("TabInfo")) ? (await db.tabInfo.findMany({ where: { tenantId }, select: { accountId: true } })).map((x) => x.accountId) : [];
  const accounts = await db.account.findMany({ where: { tenantId, status: "OPEN", kind: { in: ["SESSION", "GUARDIAN", "GROUP", "EVENT"] }, ...(tabIds.length ? { id: { notIn: tabIds } } : {}) }, orderBy: { openedAt: "asc" }, take: 300 });
  if (accounts.length === 0) return [];
  const ids = accounts.map((a) => a.id);
  const sessionIds = accounts.flatMap((a) => (a.sessionId ? [a.sessionId] : []));
  const reservationIds = accounts.flatMap((a) => (a.reservationId ? [a.reservationId] : []));
  const childIds = [...new Set(accounts.flatMap((a) => (a.childId ? [a.childId] : [])))];
  const guardianIds = [...new Set(accounts.flatMap((a) => (a.guardianId ? [a.guardianId] : [])))];
  const [lines, sessions, reservations, links, guardians] = await Promise.all([
    db.accountLine.findMany({ where: { tenantId, accountId: { in: ids } } }),
    sessionIds.length ? db.playgroundSession.findMany({ where: { tenantId, id: { in: sessionIds } }, select: { id: true, checkInAt: true, contractedMinutes: true } }) : [],
    reservationIds.length ? db.reservation.findMany({ where: { tenantId, id: { in: reservationIds } }, select: { id: true, contactName: true, date: true, startTime: true, endTime: true } }) : [],
    childIds.length ? db.childGuardian.findMany({ where: { tenantId, childId: { in: childIds } }, orderBy: { canPickup: "desc" }, select: { childId: true, guardian: { select: { fullName: true } } } }) : [],
    guardianIds.length ? db.guardian.findMany({ where: { tenantId, id: { in: guardianIds } }, select: { id: true, fullName: true } }) : [],
  ]);
  const byAccount = new Map<string, typeof lines>();
  for (const l of lines) byAccount.set(l.accountId, [...(byAccount.get(l.accountId) ?? []), l]);
  const sess = new Map(sessions.map((s) => [s.id, s])), res = new Map(reservations.map((r) => [r.id, r])), gName = new Map(guardians.map((g) => [g.id, g.fullName]));
  const firstGuardian = new Map<string, string>();
  for (const l of links) if (!firstGuardian.has(l.childId)) firstGuardian.set(l.childId, l.guardian.fullName);
  return accounts.map((a) => {
    const mine = byAccount.get(a.id) ?? [], s = a.sessionId ? sess.get(a.sessionId) : undefined, r = a.reservationId ? res.get(a.reservationId) : undefined;
    return {
      id: a.id, origin: a.kind as AccountOrigin, title: a.label, openedAt: a.openedAt,
      guardianName: a.kind === "SESSION" ? (a.childId ? firstGuardian.get(a.childId) ?? null : null) : a.kind === "GUARDIAN" ? (a.guardianId ? gName.get(a.guardianId) ?? null : null) : a.kind === "EVENT" ? r?.contactName ?? null : null,
      checkInAt: s?.checkInAt ?? null, plannedOutAt: s ? new Date(s.checkInAt.getTime() + s.contractedMinutes * 60_000) : null,
      eventWhen: r ? `${r.date} ${r.startTime}–${r.endTime}` : null,
      totalCents: chargedCents(mine), lineCount: mine.filter((l) => !l.voidedAt).length, sessionId: a.sessionId, reservationId: a.reservationId, childId: a.childId,
    };
  });
}

/**
 * Carga un producto o un cargo libre a una cuenta abierta, cualquiera sea su tipo: niño en ludoteca, apoderado, grupo o evento. Todo en una transacción; las reglas de cada tipo
 * (sesión abierta, reserva pendiente o confirmada, cuenta no cerrada) las aplica la capa de cuentas. Las cuentas de mesa o pedido se cargan con comandas, no por aquí.
 */
export async function addLineToAccount(i: { tenantId: string; userId: string; accountId: string; input: LineInput }): Promise<{ id: string; duplicate: boolean; kind: string }> {
  return transact(async (tx) => {
    if (i.accountId.startsWith(VIRTUAL_PREFIX)) {      // sesión abierta sin cuenta todavía: se crea ahora (a lo sumo una por sesión) y se carga en la misma transacción
      const account = await sessionAccountTx(tx, i.tenantId, i.userId, i.accountId.slice(VIRTUAL_PREFIX.length));
      return { ...(await addLineTx(tx, { tenantId: i.tenantId, userId: i.userId, account, input: i.input })), kind: "SESSION" };
    }
    const acc = await tx.account.findFirst({ where: { id: i.accountId, tenantId: i.tenantId, kind: { in: ["SESSION", "GUARDIAN", "GROUP", "EVENT"] } } });
    if (!acc) throw new BillingError("Cuenta no encontrada");
    if (acc.status !== "OPEN") throw new BillingError("La cuenta ya está cerrada");
    if ((await tableExists("TabInfo", tx as never)) && (await tx.tabInfo.findFirst({ where: { tenantId: i.tenantId, accountId: acc.id }, select: { id: true } }))) throw new BillingError("Esta cuenta es de una mesa o pedido: sus consumos se cargan con comandas en Cafetería y mesas");
    const account = acc.kind === "SESSION" ? await sessionAccountTx(tx, i.tenantId, i.userId, acc.sessionId!) : acc.kind === "EVENT" ? await eventAccountTx(tx, i.tenantId, i.userId, acc.reservationId!) : acc;
    const r = await addLineTx(tx, { tenantId: i.tenantId, userId: i.userId, account, input: i.input });
    return { ...r, kind: acc.kind };
  });
}

/** Una cuenta lista para cobrar en Caja: con el desglose «estadía + consumos» y los pedidos de cocina que aún no se entregaron (bloquean el cobro). */
export type CashAccount = AccountCard & { stayCents: number | null; consumptionCents: number; pendingOrders: number[] };

export async function cashAccountBoard(tenantId: string, opts: { events: boolean }): Promise<CashAccount[]> {
  const cards = (await openAccountBoard(tenantId)).filter((c) => c.origin !== "EVENT" || opts.events);
  const out: CashAccount[] = [];
  for (const c of cards) {
    const pending = await transact((tx) => pendingOrderNumbers(tx, tenantId, c.id)).catch(() => [] as number[]);
    let stay: number | null = null, consumption = c.totalCents;
    if (c.origin === "SESSION" && c.sessionId) {
      // La estadía se calcula a la hora actual con las reglas vigentes (tolerancia y tiempo adicional); lo demás de la cuenta son consumos
      const q = await quotePlayground(tenantId, c.sessionId).catch(() => null);
      if (q) { consumption = q.accountCents ?? c.totalCents; stay = Math.max(0, q.totalCents - consumption); }
    }
    out.push({ ...c, stayCents: stay, consumptionCents: consumption, pendingOrders: pending });
  }
  return out;
}
