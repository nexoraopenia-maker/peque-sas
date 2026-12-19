import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { BillingError, payReservation, transact, type Payment } from "@/lib/billing/service";
import { appendConsumptionTx, eventsReady, MIGRATION_HINT } from "@/lib/reservations/events";
import { addLineTx, assertNoPendingOrders, closeAccountTx, eventAccountTx, liveLinesTx, voidLineTx, type LineInput } from "./tx";
import { chargedCents, includedCents } from "./pure";

/** Cuentas de consumo (migración 0025). Sin ella nada de esto está disponible y las pantallas lo explican. */
export const accountsReady = () => tableExists("Account");
export const ACCOUNTS_HINT = "Falta aplicar la migración 0025 en la base de datos: las cuentas de consumo aún no están disponibles";
async function need() { if (!(await accountsReady())) throw new BillingError(ACCOUNTS_HINT); }

/** Abre una cuenta de apoderado o de grupo (sin sesión). Apoderado y menor, si se indican, deben ser del establecimiento. */
export async function openStandaloneAccount(i: { tenantId: string; userId: string; kind: "GUARDIAN" | "GROUP"; label: string; guardianId?: string | null; childId?: string | null }) {
  await need();
  const label = i.label.trim().replace(/\s+/g, " ").slice(0, 120);
  if (label.length < 2) throw new BillingError("Escribe un nombre para la cuenta (mínimo 2 caracteres)");
  if (i.kind === "GUARDIAN" && !i.guardianId) throw new BillingError("Elige el apoderado de la cuenta");
  if (i.guardianId && !(await db.guardian.findFirst({ where: { id: i.guardianId, tenantId: i.tenantId }, select: { id: true } }))) throw new BillingError("Apoderado no válido");
  if (i.childId && !(await db.child.findFirst({ where: { id: i.childId, tenantId: i.tenantId }, select: { id: true } }))) throw new BillingError("Menor no válido");
  const a = await db.account.create({ data: { tenantId: i.tenantId, kind: i.kind, label, guardianId: i.guardianId ?? null, childId: i.childId ?? null, openedById: i.userId } });
  return a.id;
}

/** Agrega un cargo a una cuenta abierta de apoderado/grupo (las de sesión y evento tienen sus propias entradas). */
export async function addStandaloneLine(i: { tenantId: string; userId: string; accountId: string; input: LineInput }) {
  await need();
  return transact(async (tx) => {
    const account = await tx.account.findFirst({ where: { id: i.accountId, tenantId: i.tenantId, kind: { in: ["GUARDIAN", "GROUP"] } } });
    if (!account) throw new BillingError("Cuenta no encontrada");
    if ((await tableExists("TabInfo", tx as never)) && (await tx.tabInfo.findFirst({ where: { tenantId: i.tenantId, accountId: account.id }, select: { id: true } }))) throw new BillingError("Esta cuenta es de una mesa o pedido: sus cargos se agregan con una comanda");
    return addLineTx(tx, { tenantId: i.tenantId, userId: i.userId, account, input: i.input });
  });
}

/** Cargo de producto o libre a la cuenta maestra de un evento (se abre sola con el primer cargo). Requiere las migraciones 0023 y 0025. */
export async function addEventLine(i: { tenantId: string; userId: string; reservationId: string; input: LineInput }) {
  await need();
  if (!(await eventsReady())) throw new BillingError(MIGRATION_HINT);
  return transact(async (tx) => {
    const account = await eventAccountTx(tx, i.tenantId, i.userId, i.reservationId);
    return addLineTx(tx, { tenantId: i.tenantId, userId: i.userId, account, input: i.input });
  });
}

export async function voidAccountLine(i: { tenantId: string; userId: string; lineId: string; reason: string }) {
  await need();
  return transact((tx) => voidLineTx(tx, i));
}

/**
 * Cierra la cuenta maestra de un evento: sus cargos cobrables pasan a la reserva (el total sube y queda el saldo consolidado) y la cuenta se cierra
 * para siempre, todo en una transacción. Los cargos «incluidos en el paquete» no se cobran. El cobro del saldo es un paso aparte (payReservation).
 */
export async function closeEventAccount(i: { tenantId: string; userId: string; reservationId: string }) {
  await need();
  if (!(await eventsReady())) throw new BillingError(MIGRATION_HINT);
  return transact(async (tx) => {
    const acc = await tx.account.findFirst({ where: { tenantId: i.tenantId, reservationId: i.reservationId, kind: "EVENT", status: "OPEN" } });
    if (!acc) throw new BillingError("Este evento no tiene una cuenta de consumos abierta");
    await assertNoPendingOrders(tx, i.tenantId, acc.id);
    const lines = await liveLinesTx(tx, i.tenantId, acc.id);
    const charged = lines.filter((l) => !l.included);
    const r = await appendConsumptionTx(tx, i.tenantId, i.reservationId, charged.map((l) => ({ description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents, totalCents: l.totalCents })));
    await closeAccountTx(tx, { tenantId: i.tenantId, userId: i.userId, accountId: acc.id, saleId: null, expectedCents: chargedCents(lines) });
    return { accountId: acc.id, chargedCents: chargedCents(lines), includedCents: includedCents(lines), includedCount: lines.length - charged.length, reservationTotalCents: r.total };
  });
}

/** Cierra la cuenta del evento y cobra TODO el saldo consolidado de una vez (un solo comprobante de caja por el total pendiente). */
export async function closeEventAccountAndCharge(i: { tenantId: string; userId: string; reservationId: string; pay: Payment; idempotencyKey: string }) {
  const closed = await closeEventAccount(i);
  const r = await db.reservation.findFirst({ where: { id: i.reservationId, tenantId: i.tenantId }, select: { totalAmountCents: true, advancePaidCents: true } });
  const balance = r ? r.totalAmountCents - r.advancePaidCents : 0;
  if (balance <= 0) return { ...closed, saleId: null as string | null, paidCents: 0 };
  const paid = await payReservation({ tenantId: i.tenantId, userId: i.userId, reservationId: i.reservationId, amountCents: balance, pay: i.pay, idempotencyKey: i.idempotencyKey });
  return { ...closed, saleId: paid.saleId as string | null, paidCents: balance };
}

// ---------- Lecturas para las pantallas ----------
const empty = { account: null, lines: [] as Awaited<ReturnType<typeof db.accountLine.findMany>> };

export async function eventAccountView(tenantId: string, reservationId: string) {
  if (!(await accountsReady())) return { ready: false as const, ...empty };
  const account = await db.account.findFirst({ where: { tenantId, reservationId } });
  const lines = account ? await db.accountLine.findMany({ where: { tenantId, accountId: account.id }, orderBy: { createdAt: "asc" } }) : [];
  return { ready: true as const, account, lines };
}

/** Cuentas de sesión abiertas con sus cargos, por sesión (una sola consulta para toda la pantalla en vivo). */
export async function sessionAccounts(tenantId: string, sessionIds: string[]) {
  const out = new Map<string, { id: string; lines: Awaited<ReturnType<typeof db.accountLine.findMany>> }>();
  if (sessionIds.length === 0 || !(await accountsReady())) return out;
  const accounts = await db.account.findMany({ where: { tenantId, status: "OPEN", sessionId: { in: sessionIds } } });
  if (accounts.length === 0) return out;
  const lines = await db.accountLine.findMany({ where: { tenantId, accountId: { in: accounts.map((a) => a.id) } }, orderBy: { createdAt: "asc" } });
  for (const a of accounts) if (a.sessionId) out.set(a.sessionId, { id: a.id, lines: lines.filter((l) => l.accountId === a.id) });
  return out;
}

export async function listStandaloneAccounts(tenantId: string, status: "OPEN" | "CLOSED") {
  if (!(await accountsReady())) return [];
  // las cuentas de mesa o pedido (con fila en TabInfo) se ven en Cafetería y mesas, no aquí
  const tabIds = (await tableExists("TabInfo")) ? (await db.tabInfo.findMany({ where: { tenantId }, select: { accountId: true } })).map((x) => x.accountId) : [];
  const accounts = await db.account.findMany({ where: { tenantId, kind: { in: ["GUARDIAN", "GROUP"] }, status, ...(tabIds.length ? { id: { notIn: tabIds } } : {}) }, orderBy: status === "OPEN" ? { openedAt: "asc" } : { closedAt: "desc" }, take: status === "OPEN" ? 100 : 20 });
  const lines = accounts.length ? await db.accountLine.findMany({ where: { tenantId, accountId: { in: accounts.map((a) => a.id) } }, orderBy: { createdAt: "asc" } }) : [];
  return accounts.map((a) => ({ ...a, lines: lines.filter((l) => l.accountId === a.id) }));
}
