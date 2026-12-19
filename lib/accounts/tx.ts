import "server-only";
import { randomUUID } from "node:crypto";
import type { Tx } from "@/lib/billing/service";
import { BillingError } from "@/lib/billing/errors";
import { giveStock, takeStock } from "@/lib/inventory/take";
import { tableExists } from "@/lib/db/schema";
import { MAX_LINES, chargedCents, validateExtra, validateQuantity, validateVoidReason, type AccountKind } from "./pure";

/**
 * Operaciones de cuentas DENTRO de una transacción del llamador (nada aquí abre su propia transacción). Todas validan la pertenencia al
 * establecimiento y nunca confían en ids del navegador.
 */
const isUnique = (e: unknown) => /UNIQUE|constraint/i.test(e instanceof Error ? e.message : "");
/** Texto del error de la base: según el motor está en el mensaje o solo en el error del adaptador (SQLite local). */
const dbText = (e: unknown) => { const x = e as { message?: string; meta?: { driverAdapterError?: { cause?: { originalMessage?: string } } } }; return `${x?.message ?? ""}\n${x?.meta?.driverAdapterError?.cause?.originalMessage ?? ""}`; };

export type AccountRow = { id: string; tenantId: string; kind: string; label: string; sessionId: string | null; reservationId: string | null; childId: string | null; guardianId: string | null; status: string; saleId: string | null };

/** Cuenta de una sesión abierta (se crea al primer cargo; a lo sumo una por sesión, lo garantiza un índice único). */
export async function sessionAccountTx(tx: Tx, tenantId: string, userId: string, sessionId: string): Promise<AccountRow> {
  const session = await tx.playgroundSession.findFirst({ where: { id: sessionId, tenantId, status: "OPEN" }, select: { id: true, childId: true } });
  if (!session) throw new BillingError("Sesión abierta no encontrada");
  const found = await tx.account.findFirst({ where: { tenantId, sessionId } });
  if (found) { if (found.status !== "OPEN") throw new BillingError("La cuenta de esta sesión ya está cerrada"); return found; }
  const child = await tx.child.findFirst({ where: { id: session.childId, tenantId }, select: { fullName: true } });
  try {
    return await tx.account.create({ data: { tenantId, kind: "SESSION", label: (child?.fullName ?? "Menor").slice(0, 120), sessionId, childId: session.childId, openedById: userId } });
  } catch (e) {
    if (!isUnique(e)) throw e;
    return tx.account.findFirstOrThrow({ where: { tenantId, sessionId } });
  }
}

/** Cuenta maestra de una reserva abierta (pendiente o confirmada). */
export async function eventAccountTx(tx: Tx, tenantId: string, userId: string, reservationId: string): Promise<AccountRow> {
  const r = await tx.reservation.findFirst({ where: { id: reservationId, tenantId }, select: { id: true, status: true, contactName: true, childId: true } });
  if (!r) throw new BillingError("Reserva no encontrada");
  if (r.status !== "PENDING" && r.status !== "CONFIRMED") throw new BillingError("Solo se cargan consumos a reservas pendientes o confirmadas");
  const found = await tx.account.findFirst({ where: { tenantId, reservationId } });
  if (found) { if (found.status !== "OPEN") throw new BillingError("La cuenta de este evento ya está cerrada"); return found; }
  try {
    return await tx.account.create({ data: { tenantId, kind: "EVENT", label: r.contactName.slice(0, 120), reservationId, childId: r.childId, openedById: userId } });
  } catch (e) {
    if (!isUnique(e)) throw e;
    return tx.account.findFirstOrThrow({ where: { tenantId, reservationId } });
  }
}

/** Plato armado en el configurador (V2-6): el precio y el consumo de insumos los calculó el servidor con las reglas de la carta. */
export type ConfiguredLine = { unitPriceCents: number; consumptions: { productId: string; quantity: number }[] };
export type LineInput =
  | { kind: "PRODUCT"; productId: string; quantity: unknown; included?: boolean; idempotencyKey?: string; configured?: ConfiguredLine }
  | { kind: "EXTRA"; description: unknown; unitPriceCents: unknown; quantity: unknown; included?: boolean; idempotencyKey?: string };

/**
 * Agrega un cargo a una cuenta ABIERTA. Un producto descuenta inventario ahora mismo (a precio de hoy) en la misma transacción; un extra libre
 * es un servicio sin inventario. `included` (solo cuentas de evento) = incluido en el paquete: descuenta inventario pero no se cobra.
 * Idempotente por `idempotencyKey`: repetir el mismo envío no duplica el cargo ni vuelve a descontar stock.
 */
export async function addLineTx(tx: Tx, p: { tenantId: string; userId: string; account: AccountRow; input: LineInput }): Promise<{ id: string; duplicate: boolean }> {
  const { tenantId, userId, account, input } = p;
  if (account.status !== "OPEN") throw new BillingError("La cuenta está cerrada");
  const included = input.included === true;
  if (included && account.kind !== "EVENT") throw new BillingError("Solo las cuentas de evento admiten cargos incluidos en el paquete");
  const q = validateQuantity(input.quantity);
  if (!q.ok) throw new BillingError(q.error);
  if (input.idempotencyKey) {
    const dup = await tx.accountLine.findFirst({ where: { tenantId, idempotencyKey: input.idempotencyKey }, select: { id: true, accountId: true } });
    if (dup) { if (dup.accountId !== account.id) throw new BillingError("Esa clave de operación ya se usó"); return { id: dup.id, duplicate: true }; }
  }
  if ((await tx.accountLine.count({ where: { tenantId, accountId: account.id } })) >= MAX_LINES) throw new BillingError(`Máximo ${MAX_LINES} cargos por cuenta`);
  const id = randomUUID();
  let row: { kind: string; productId: string | null; description: string; unitPriceCents: number };
  if (input.kind === "PRODUCT") {
    const prod = await tx.product.findFirst({ where: { id: input.productId, tenantId, isActive: true } });
    if (!prod) throw new BillingError("Producto no válido");
    row = { kind: "PRODUCT", productId: prod.id, description: prod.name.slice(0, 160), unitPriceCents: input.configured ? input.configured.unitPriceCents : prod.priceCents };
  } else {
    const e = validateExtra(input.description, input.unitPriceCents, included);
    if (!e.ok) throw new BillingError(e.error);
    row = { kind: "EXTRA", productId: null, description: e.description, unitPriceCents: e.unitPriceCents };
  }
  try {
    await tx.accountLine.create({ data: { id, tenantId, accountId: account.id, ...row, quantity: q.quantity, totalCents: row.unitPriceCents * q.quantity, included, idempotencyKey: input.idempotencyKey ?? null, createdById: userId } });
  } catch (e) {
    if (/cuenta est[aá] cerrada/i.test(dbText(e))) throw new BillingError("La cuenta se cerró mientras se cargaba: revisa el cobro");
    if (isUnique(e)) throw new BillingError("Operación duplicada: ya fue registrada");
    if (/cuenta est[aá] cerrada/i.test(dbText(e))) throw new BillingError("La cuenta se cerró mientras se cargaba: revisa el cobro");
    throw e;
  }
  if (row.productId) await takeStock(tx, tenantId, userId, row.productId, q.quantity, `Cuenta ${account.id.slice(0, 8)}${included ? " (incluido en paquete)" : ""}`, { type: "ACCOUNT_LINE", id });
  // Insumos de las opciones elegidas (V2-6): se descuentan igual que el plato (todo o nada) y se anotan para devolverlos exactamente al anular el cargo
  if (input.kind === "PRODUCT" && input.configured && input.configured.consumptions.length > 0) {
    for (const c of input.configured.consumptions) {
      const total = c.quantity * q.quantity;
      await takeStock(tx, tenantId, userId, c.productId, total, `Opciones del cargo ${id.slice(0, 8)}`, { type: "ACCOUNT_LINE", id }, { internal: true });
      await tx.accountLineOption.create({ data: { tenantId, lineId: id, productId: c.productId, quantity: total } });
    }
  }
  return { id, duplicate: false };
}

/** Anula un cargo de una cuenta abierta y devuelve su stock. Queda registrado quién y por qué. */
export async function voidLineTx(tx: Tx, p: { tenantId: string; userId: string; lineId: string; reason: unknown }): Promise<{ accountId: string }> {
  const why = validateVoidReason(p.reason);
  if (!why.ok) throw new BillingError(why.error);
  const line = await tx.accountLine.findFirst({ where: { id: p.lineId, tenantId: p.tenantId } });
  if (!line) throw new BillingError("Cargo no encontrado");
  if (line.voidedAt) throw new BillingError("El cargo ya estaba anulado");
  const acc = await tx.account.findFirst({ where: { id: line.accountId, tenantId: p.tenantId } });
  if (!acc || acc.status !== "OPEN") throw new BillingError("La cuenta ya está cerrada: no se pueden anular cargos");
  const r = await tx.accountLine.updateMany({ where: { id: line.id, tenantId: p.tenantId, voidedAt: null }, data: { voidedAt: new Date(), voidedById: p.userId, voidReason: why.reason } });
  if (r.count !== 1) throw new BillingError("El cargo ya estaba anulado");
  if (line.productId) await giveStock(tx, p.tenantId, p.userId, line.productId, line.quantity, `Anulación de cargo (cuenta ${acc.id.slice(0, 8)}): ${why.reason}`.slice(0, 200), { type: "ACCOUNT_LINE", id: line.id });
  // devuelve exactamente los insumos de las opciones que descontó el plato armado (V2-6; la tabla puede no existir antes de la migración 0031)
  if (await tableExists("AccountLineOption", tx as never)) {
    for (const o of await tx.accountLineOption.findMany({ where: { tenantId: p.tenantId, lineId: line.id } })) await giveStock(tx, p.tenantId, p.userId, o.productId, o.quantity, `Anulación de cargo (opciones): ${why.reason}`.slice(0, 200), { type: "ACCOUNT_LINE", id: `${line.id}:opt` });
  }
  return { accountId: acc.id };
}

export const liveLinesTx = (tx: Tx, tenantId: string, accountId: string) => tx.accountLine.findMany({ where: { tenantId, accountId, voidedAt: null }, orderBy: { createdAt: "asc" } });

/** Cargos cobrables de la cuenta de una sesión, ya como ítems de venta (vacío si la sesión no tiene cuenta o la tabla no existe). */
export async function sessionChargeItems(tx: Tx, tenantId: string, sessionId: string) {
  const acc = await tx.account.findFirst({ where: { tenantId, sessionId, status: "OPEN" } });
  if (!acc) return { accountId: null as string | null, items: [] as { kind: "PRODUCT"; description: string; quantity: number; unitPriceCents: number; totalCents: number; productId?: string }[], totalCents: 0 };
  const lines = await liveLinesTx(tx, tenantId, acc.id);
  const items = lines.filter((l) => !l.included).map((l) => ({ kind: "PRODUCT" as const, description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents, totalCents: l.totalCents, ...(l.productId ? { productId: l.productId } : {}) }));
  return { accountId: acc.id, items, totalCents: chargedCents(lines) };
}

/**
 * Cierra la cuenta en la MISMA transacción del cobro. Primero se marca cerrada (toma la escritura) y recién después se vuelve a sumar lo cargado:
 * si no coincide con lo cobrado (alguien cargó o anuló algo mientras se cobraba), se aborta TODO el cobro y no queda nada a medias.
 */
export async function closeAccountTx(tx: Tx, p: { tenantId: string; userId: string; accountId: string; saleId: string | null; expectedCents: number }): Promise<void> {
  const r = await tx.account.updateMany({ where: { id: p.accountId, tenantId: p.tenantId, status: "OPEN" }, data: { status: "CLOSED", closedAt: new Date(), closedById: p.userId, saleId: p.saleId } });
  if (r.count !== 1) throw new BillingError("La cuenta ya estaba cerrada");
  const now = chargedCents(await liveLinesTx(tx, p.tenantId, p.accountId));
  if (now !== p.expectedCents) throw new BillingError("La cuenta cambió mientras se cobraba: revisa los cargos y vuelve a cobrar");
}

export type { AccountKind };

/**
 * Comandas de cocina que cargaron a esta cuenta y aún NO se entregaron (recibidas, confirmadas, en preparación o listas). Una cuenta de ludoteca, apoderado, grupo o evento
 * no se cierra mientras haya pedidos en camino: se entregan (o se cancelan) en Cocina. Las cuentas de mesa y de «cobrar ahora» no pasan por aquí.
 */
export async function pendingOrderNumbers(tx: Tx, tenantId: string, accountId: string): Promise<number[]> {
  if (!(await tableExists("PosOrder", tx as never))) return [];
  const rows = await tx.$queryRaw<{ number: number | bigint }[]>`
    SELECT DISTINCT o."number" AS number FROM "PosOrder" o
    JOIN "PosOrderItem" i ON i."orderId" = o."id" AND i."tenantId" = o."tenantId"
    JOIN "AccountLine" l ON l."id" = i."accountLineId" AND l."tenantId" = i."tenantId"
    WHERE o."tenantId" = ${tenantId} AND l."accountId" = ${accountId} AND l."voidedAt" IS NULL AND o."status" IN ('RECEIVED','CONFIRMED','PREPARING','READY')
    ORDER BY o."number"`;
  return rows.map((r) => Number(r.number));
}
export async function assertNoPendingOrders(tx: Tx, tenantId: string, accountId: string): Promise<void> {
  const n = await pendingOrderNumbers(tx, tenantId, accountId);
  if (n.length > 0) throw new BillingError(`Hay ${n.length === 1 ? "un pedido" : `${n.length} pedidos`} sin entregar en esta cuenta (#${n.slice(0, 5).join(", #")}): entrégalo${n.length === 1 ? "" : "s"} o cancélalo${n.length === 1 ? "" : "s"} en Cocina antes de cobrar`);
}

/** Motivo por el que una reserva no puede completarse ni cancelarse: su cuenta de consumos sigue abierta con cargos vigentes. null si no hay impedimento. */
export async function eventAccountBlocker(tx: Pick<Tx, "account" | "accountLine">, tenantId: string, reservationId: string): Promise<string | null> {
  const acc = await tx.account.findFirst({ where: { tenantId, reservationId, status: "OPEN" }, select: { id: true } });
  if (!acc) return null;
  const n = await tx.accountLine.count({ where: { tenantId, accountId: acc.id, voidedAt: null } });
  return n > 0 ? "La cuenta de consumos del evento sigue abierta: ciérrala (para consolidar el cobro) o anula sus cargos antes" : null;
}
