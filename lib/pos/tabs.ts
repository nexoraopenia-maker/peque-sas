import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { BillingError, closeEmptyAccount, settleStandaloneAccount, transact, type Payment, type Tx } from "@/lib/billing/service";
import { closeAccountTx, eventAccountTx, liveLinesTx, sessionAccountTx } from "@/lib/accounts/tx";
import { tenantHasModule } from "@/lib/plans/modules";
import { chargedCents } from "@/lib/accounts/pure";
import type { PromoInput } from "@/lib/billing/promos";
import { SERVICE_LABEL, tableState, type OrderStatus, type ServiceKind, type TableState } from "./orders-pure";
import { needPos } from "./tables";
import { posReady } from "./payments";

/**
 * Cuentas de mesa o de pedido (Account de tipo TAB + TabInfo). Una mesa puede tener varias cuentas abiertas (cuentas separadas); sus comandas cargan en la cuenta,
 * el inventario se descuenta al confirmar cada comanda y el cobro es UNA venta de la cuenta (con comprobante si se emite).
 */
export type TabOpen = { tenantId: string; userId: string; kind: ServiceKind; tableId?: string | null; customerName?: string | null; guests?: number | null };

export async function openTabTx(tx: Tx, i: TabOpen): Promise<{ accountId: string; label: string }> {
  let label: string;
  let tableId: string | null = null;
  if (i.kind === "TABLE") {
    if (!i.tableId) throw new BillingError("Elige la mesa");
    const t = await tx.diningTable.findFirst({ where: { id: i.tableId, tenantId: i.tenantId, isActive: true } });
    if (!t) throw new BillingError("Mesa no válida");
    tableId = t.id;
    const others = await tx.tabInfo.findMany({ where: { tenantId: i.tenantId, tableId: t.id }, select: { accountId: true } });
    const open = others.length ? await tx.account.count({ where: { tenantId: i.tenantId, id: { in: others.map((o) => o.accountId) }, status: "OPEN" } }) : 0;
    label = open === 0 ? `Mesa ${t.name}` : `Mesa ${t.name} · cuenta ${open + 1}`;
  } else {
    const n = (await tx.tabInfo.count({ where: { tenantId: i.tenantId, serviceKind: i.kind } })) + 1;
    const who = (i.customerName ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    label = `${SERVICE_LABEL[i.kind]} #${n}${who ? ` · ${who}` : ""}`;
  }
  const accountId = randomUUID();
  await tx.account.create({ data: { id: accountId, tenantId: i.tenantId, kind: "GROUP", label: label.slice(0, 120), openedById: i.userId } });
  const guests = i.guests && Number.isInteger(i.guests) && i.guests >= 1 && i.guests <= 99 ? i.guests : null;
  await tx.tabInfo.create({ data: { tenantId: i.tenantId, accountId, serviceKind: i.kind, tableId, customerName: (i.customerName ?? "").trim().slice(0, 60) || null, guests } });
  return { accountId, label };
}

/** Cuenta de mesa o pedido abierta del establecimiento (o error). */
export async function loadOpenTab(tx: Tx, tenantId: string, accountId: string) {
  const info = await tx.tabInfo.findFirst({ where: { tenantId, accountId } });
  const acc = info ? await tx.account.findFirst({ where: { id: accountId, tenantId, kind: "GROUP" } }) : null;
  if (!acc || !info) throw new BillingError("Cuenta no encontrada");
  if (acc.status !== "OPEN") throw new BillingError("La cuenta ya está cerrada");
  return { acc, info };
}

export async function requestBill(tenantId: string, userId: string, accountId: string) {
  await needPos();
  await transact(async (tx) => {
    const { info } = await loadOpenTab(tx, tenantId, accountId);
    if (info.billRequestedAt) return;
    await tx.tabInfo.updateMany({ where: { id: info.id, tenantId, billRequestedAt: null }, data: { billRequestedAt: new Date() } });
  });
  void userId;
}

/** Transfiere la cuenta a otra mesa (libre u ocupada: en ese caso queda como una cuenta más de esa mesa; para juntarlas, usar «Unir»). */
export async function transferTab(tenantId: string, userId: string, accountId: string, toTableId: string) {
  await needPos();
  const r = await transact(async (tx) => {
    const { info } = await loadOpenTab(tx, tenantId, accountId);
    const t = await tx.diningTable.findFirst({ where: { id: toTableId, tenantId, isActive: true } });
    if (!t) throw new BillingError("Mesa de destino no válida");
    if (info.tableId === t.id) throw new BillingError("La cuenta ya está en esa mesa");
    const from = info.tableId ? await tx.diningTable.findFirst({ where: { id: info.tableId, tenantId }, select: { name: true } }) : null;
    await tx.tabInfo.updateMany({ where: { id: info.id, tenantId }, data: { serviceKind: "TABLE", tableId: t.id } });
    const there = await tx.tabInfo.findMany({ where: { tenantId, tableId: t.id, accountId: { not: accountId } }, select: { accountId: true } });
    const others = there.length ? await tx.account.count({ where: { tenantId, id: { in: there.map((x) => x.accountId) }, status: "OPEN" } }) : 0;
    await tx.account.updateMany({ where: { id: accountId, tenantId, status: "OPEN" }, data: { label: others === 0 ? `Mesa ${t.name}` : `Mesa ${t.name} · cuenta ${others + 1}` } });
    return { from: from?.name ?? info.serviceKind, to: t.name };
  });
  await audit({ tenantId, actorId: userId, action: "tab.transfer", entity: "Account", entityId: accountId, metadata: { from: r.from, to: r.to } });
}

async function moveLinesTx(tx: Tx, tenantId: string, userId: string, lineIds: string[], from: string, to: string, kind: "SPLIT" | "MERGE") {
  for (const lineId of lineIds) {
    await tx.accountMove.create({ data: { tenantId, lineId, fromAccountId: from, toAccountId: to, kind, userId } });
    const r = await tx.accountLine.updateMany({ where: { id: lineId, tenantId, accountId: from, voidedAt: null }, data: { accountId: to } });
    if (r.count !== 1) throw new BillingError("Un cargo cambió mientras se dividía la cuenta: inténtalo de nuevo");
  }
}

/** Divide: los cargos elegidos pasan a una cuenta NUEVA de la misma mesa (se cobra aparte, con su propia venta). Debe quedar al menos un cargo en la cuenta original. */
export async function splitTab(tenantId: string, userId: string, accountId: string, lineIds: string[]): Promise<{ accountId: string; label: string; movedCents: number }> {
  await needPos();
  const ids = [...new Set(lineIds)];
  if (ids.length === 0) throw new BillingError("Elige los cargos que pasan a la cuenta nueva");
  const r = await transact(async (tx) => {
    const { info } = await loadOpenTab(tx, tenantId, accountId);
    const live = await liveLinesTx(tx, tenantId, accountId);
    const pick = live.filter((l) => ids.includes(l.id));
    if (pick.length !== ids.length) throw new BillingError("Algún cargo no pertenece a la cuenta o ya está anulado");
    if (pick.length === live.length) throw new BillingError("Deja al menos un cargo en la cuenta original (si quieres moverla toda, usa «Transferir»)");
    const fresh = await openTabTx(tx, { tenantId, userId, kind: info.serviceKind as ServiceKind, tableId: info.tableId, customerName: info.customerName, guests: null });
    await moveLinesTx(tx, tenantId, userId, ids, accountId, fresh.accountId, "SPLIT");
    return { ...fresh, movedCents: chargedCents(pick) };
  });
  await audit({ tenantId, actorId: userId, action: "tab.split", entity: "Account", entityId: accountId, metadata: { to: r.accountId, lines: ids.length, cents: r.movedCents } });
  return r;
}

/** Une: todos los cargos de `fromId` pasan a `intoId` y `fromId` se cierra vacía. Ambas deben ser cuentas abiertas del establecimiento. */
export async function mergeTabs(tenantId: string, userId: string, fromId: string, intoId: string): Promise<{ movedCents: number; lines: number }> {
  await needPos();
  if (fromId === intoId) throw new BillingError("Elige dos cuentas distintas");
  const r = await transact(async (tx) => {
    await loadOpenTab(tx, tenantId, fromId); await loadOpenTab(tx, tenantId, intoId);
    const live = await liveLinesTx(tx, tenantId, fromId);
    await moveLinesTx(tx, tenantId, userId, live.map((l) => l.id), fromId, intoId, "MERGE");
    await closeAccountTx(tx, { tenantId, userId, accountId: fromId, saleId: null, expectedCents: 0 });
    // las comandas siguen su camino en cocina y pasan a mostrarse en la cuenta unida
    await tx.posOrder.updateMany({ where: { tenantId, accountId: fromId }, data: { accountId: intoId } });
    return { movedCents: chargedCents(live), lines: live.length };
  });
  await audit({ tenantId, actorId: userId, action: "tab.merge", entity: "Account", entityId: intoId, metadata: { from: fromId, lines: r.lines, cents: r.movedCents } });
  return r;
}

/**
 * Pasa TODA la cuenta a la cuenta de consumo de un menor en ludoteca (se cobra con su salida) o a la de un evento (se consolida en la reserva): los cargos cambian de cuenta con
 * su registro y la cuenta de mesa se cierra. El inventario ya se descontó al confirmar cada comanda y no se toca. Cada módulo se comprueba contra los contratados.
 */
export type ChargeTarget = { type: "SESSION" | "EVENT"; id: string };

/** Mueve TODA la cuenta abierta (de mesa o pedido) a la cuenta de un menor en ludoteca o de un evento y la cierra, dentro de la transacción en curso. Usado por «Cargar a cuenta». */
export async function chargeTabToTx(tx: Tx, p: { tenantId: string; userId: string; accountId: string; target: ChargeTarget }): Promise<{ label: string; lines: number; destId: string }> {
  const { tenantId, userId, accountId, target } = p;
  const t = await tx.tenant.findFirst({ where: { id: tenantId }, select: { modules: true } });
  if (!tenantHasModule(t?.modules, target.type === "SESSION" ? "PLAYGROUND" : "RESERVATIONS")) throw new BillingError(`El módulo de ${target.type === "SESSION" ? "ludoteca" : "reservas y eventos"} no está contratado`);
  await loadOpenTab(tx, tenantId, accountId);
  const live = await liveLinesTx(tx, tenantId, accountId);
  if (live.length === 0) throw new BillingError("La cuenta no tiene cargos que pasar");
  const dest = target.type === "SESSION" ? await sessionAccountTx(tx, tenantId, userId, target.id) : await eventAccountTx(tx, tenantId, userId, target.id);
  await moveLinesTx(tx, tenantId, userId, live.map((l) => l.id), accountId, dest.id, "MERGE");
  await closeAccountTx(tx, { tenantId, userId, accountId, saleId: null, expectedCents: 0 });
  return { label: dest.label, lines: live.length, destId: dest.id };
}

export async function chargeTabTo(tenantId: string, userId: string, accountId: string, target: ChargeTarget): Promise<{ label: string; lines: number }> {
  await needPos();
  const r = await transact((tx) => chargeTabToTx(tx, { tenantId, userId, accountId, target }));
  await audit({ tenantId, actorId: userId, action: "tab.charge_to", entity: "Account", entityId: accountId, metadata: { to: r.destId, type: target.type, lines: r.lines } });
  return { label: r.label, lines: r.lines };
}

/**
 * Carga la cuenta a una MESA (V2-17): si la mesa tiene UNA cuenta abierta, los cargos se suman a ella (unir); si no tiene o tiene varias, la cuenta pasa a la mesa
 * (transferir). Así un pedido para llevar o de mostrador termina en la cuenta de la mesa sin rehacerlo ni cobrar dos veces.
 */
export async function chargeTabToTable(tenantId: string, userId: string, accountId: string, tableId: string): Promise<{ label: string; merged: boolean }> {
  await needPos();
  const t = await db.diningTable.findFirst({ where: { id: tableId, tenantId, isActive: true }, select: { id: true, name: true } });
  if (!t) throw new BillingError("Mesa de destino no válida");
  const infos = await db.tabInfo.findMany({ where: { tenantId, tableId: t.id, accountId: { not: accountId } }, select: { accountId: true } });
  const open = infos.length ? await db.account.findMany({ where: { tenantId, id: { in: infos.map((x) => x.accountId) }, status: "OPEN", kind: "GROUP" }, select: { id: true, label: true } }) : [];
  if (open.length === 1) { await mergeTabs(tenantId, userId, accountId, open[0]!.id); return { label: open[0]!.label, merged: true }; }
  await transferTab(tenantId, userId, accountId, t.id);
  return { label: `Mesa ${t.name}`, merged: false };
}

/** Cobra la cuenta (una venta de caja con áreas y pagos) y la cierra. */
export async function settleTab(i: { tenantId: string; userId: string; accountId: string; pay: Payment; idempotencyKey: string; promo?: PromoInput }) {
  await needPos();
  return settleStandaloneAccount({ ...i, tab: true });
}
/** Cierra sin cobro una cuenta sin cargos vigentes. */
export async function closeEmptyTab(tenantId: string, userId: string, accountId: string) {
  await needPos();
  return closeEmptyAccount({ tenantId, userId, accountId, tab: true });
}

// ---------- Lecturas ----------
export type TabSummary = { accountId: string; label: string; serviceKind: ServiceKind; tableId: string | null; customerName: string | null; guests: number | null; billRequested: boolean; openedAt: Date; orders: { id: string; number: number; status: OrderStatus }[]; totalCents: number; lines: number };

/** Cuentas TAB abiertas con lo necesario para el mapa. */
export async function openTabs(tenantId: string): Promise<TabSummary[]> {
  if (!(await posReady())) return [];
  const allInfos = await db.tabInfo.findMany({ where: { tenantId } });
  const accounts = allInfos.length ? await db.account.findMany({ where: { tenantId, kind: "GROUP", status: "OPEN", id: { in: allInfos.map((x) => x.accountId) } }, orderBy: { openedAt: "asc" } }) : [];
  if (accounts.length === 0) return [];
  const ids = accounts.map((a) => a.id);
  const [infos, orders, lines] = await Promise.all([
    Promise.resolve(allInfos),
    db.posOrder.findMany({ where: { tenantId, accountId: { in: ids } }, orderBy: { number: "asc" }, select: { id: true, number: true, status: true, accountId: true } }),
    db.accountLine.findMany({ where: { tenantId, accountId: { in: ids }, voidedAt: null } }),
  ]);
  return accounts.flatMap((a) => {
    const info = infos.find((x) => x.accountId === a.id);
    if (!info) return [];
    const ls = lines.filter((l) => l.accountId === a.id);
    return [{ accountId: a.id, label: a.label, serviceKind: info.serviceKind as ServiceKind, tableId: info.tableId, customerName: info.customerName, guests: info.guests, billRequested: !!info.billRequestedAt, openedAt: a.openedAt,
      orders: orders.filter((o) => o.accountId === a.id).map((o) => ({ id: o.id, number: o.number, status: o.status as OrderStatus })), totalCents: chargedCents(ls), lines: ls.length }];
  });
}

export type TableCard = { id: string; name: string; zone: string | null; capacity: number; posX: number; posY: number; shape: string; state: TableState; tabs: TabSummary[] };
export async function tableMap(tenantId: string) {
  if (!(await posReady())) return { tables: [] as TableCard[], loose: [] as TabSummary[] };
  const [tables, tabs] = await Promise.all([db.diningTable.findMany({ where: { tenantId, isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }), openTabs(tenantId)]);
  const cards: TableCard[] = tables.map((t) => {
    const mine = tabs.filter((x) => x.tableId === t.id);
    return { id: t.id, name: t.name, zone: t.zone, capacity: t.capacity, posX: t.posX, posY: t.posY, shape: t.shape, tabs: mine, state: tableState(mine.map((x) => ({ billRequested: x.billRequested, orders: x.orders.map((o) => o.status) }))) };
  });
  return { tables: cards, loose: tabs.filter((x) => !x.tableId) };
}

export async function tabDetail(tenantId: string, accountId: string) {
  if (!(await posReady())) return null;
  const info = await db.tabInfo.findFirst({ where: { tenantId, accountId } });
  const acc = info ? await db.account.findFirst({ where: { id: accountId, tenantId, kind: "GROUP" } }) : null;
  if (!acc) return null;
  const [lines, orders, moves] = await Promise.all([
    db.accountLine.findMany({ where: { tenantId, accountId }, orderBy: { createdAt: "asc" } }),
    db.posOrder.findMany({ where: { tenantId, accountId }, orderBy: { number: "asc" } }),
    db.accountMove.findMany({ where: { tenantId, OR: [{ fromAccountId: accountId }, { toAccountId: accountId }] }, orderBy: { createdAt: "asc" } }),
  ]);
  const table = info?.tableId ? await db.diningTable.findFirst({ where: { id: info.tableId, tenantId } }) : null;
  const items = orders.length ? await db.posOrderItem.findMany({ where: { tenantId, orderId: { in: orders.map((o) => o.id) } }, orderBy: { createdAt: "asc" } }) : [];
  return { account: acc, info, table, lines, orders: orders.map((o) => ({ ...o, status: o.status as OrderStatus, items: items.filter((x) => x.orderId === o.id) })), moves, totalCents: chargedCents(lines) };
}

/** Destinos posibles para pasar una cuenta: mesas (si se piden), menores con sesión abierta y reservas pendientes o confirmadas (solo de los módulos contratados). */
export async function chargeTargets(tenantId: string, modules: unknown, opts: { tables?: boolean } = {}) {
  const out: { value: string; label: string }[] = [];
  if (opts.tables) {           // V2-17: también a una mesa (se une a su cuenta abierta o la cuenta pasa a la mesa)
    const ts = await db.diningTable.findMany({ where: { tenantId, isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, zone: true } });
    for (const t of ts) out.push({ value: `TABLE:${t.id}`, label: `Mesa ${t.name}${t.zone ? ` (${t.zone})` : ""}` });
  }
  if (tenantHasModule(modules, "PLAYGROUND")) {
    const ss = await db.playgroundSession.findMany({ where: { tenantId, status: "OPEN" }, orderBy: { checkInAt: "asc" }, take: 100, select: { id: true, childId: true, braceletCode: true } });
    const kids = ss.length ? new Map((await db.child.findMany({ where: { tenantId, id: { in: ss.map((s) => s.childId) } }, select: { id: true, fullName: true } })).map((c) => [c.id, c.fullName])) : new Map<string, string>();
    for (const s of ss) out.push({ value: `SESSION:${s.id}`, label: `Ludoteca · ${kids.get(s.childId) ?? "Menor"} (pulsera ${s.braceletCode})` });
  }
  if (tenantHasModule(modules, "RESERVATIONS")) {
    const rs = await db.reservation.findMany({ where: { tenantId, status: { in: ["PENDING", "CONFIRMED"] } }, orderBy: [{ date: "asc" }, { startTime: "asc" }], take: 50, select: { id: true, contactName: true, date: true, startTime: true } });
    for (const r of rs) out.push({ value: `EVENT:${r.id}`, label: `Evento · ${r.contactName} ${r.date} ${r.startTime}` });
  }
  return out;
}
