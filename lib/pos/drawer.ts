import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { tableExists } from "@/lib/db/schema";
import { audit } from "@/lib/audit";
import { BillingError, transact, type Tx } from "@/lib/billing/service";
import { isAreaKey, type AreaKey } from "./areas";
import { listMethods } from "./payments";
import { BASES, type Base } from "./payments-pure";

/**
 * Efectivo del cajón (V2-3): ingresos y retiros del turno y devoluciones de ventas. Todo en céntimos; cada operación es una transacción y la que mueve efectivo
 * se condiciona (en la misma sentencia) a que haya efectivo suficiente en el cajón del turno ABIERTO.
 */
export const movementsReady = (q?: unknown) => tableExists("CashMovement", q as never);
export const refundsReady = (q?: unknown) => tableExists("SaleRefund", q as never);
const isUnique = (e: unknown) => /UNIQUE|constraint/i.test(e instanceof Error ? e.message : "");
const dbText = (e: unknown) => { const x = e as { message?: string; meta?: { driverAdapterError?: { cause?: { originalMessage?: string } } } }; return `${x?.message ?? ""}\n${x?.meta?.driverAdapterError?.cause?.originalMessage ?? ""}`; };

/** Fragmento SQL «+ ingresos − retiros del turno» para las condiciones de efectivo suficiente (vacío si la migración 0028 no está). Úsalo dentro de UPDATE "CashRegisterSession". */
export async function movementsNetSql(q?: unknown): Promise<Prisma.Sql> {
  if (!(await movementsReady(q))) return Prisma.empty;
  return Prisma.sql`+ COALESCE((SELECT SUM(CASE m."type" WHEN 'DEPOSIT' THEN m."amountCents" ELSE -m."amountCents" END) FROM "CashMovement" m WHERE m."tenantId" = "CashRegisterSession"."tenantId" AND m."cashRegisterSessionId" = "CashRegisterSession"."id"), 0)`;
}

/** Ingresos y retiros del turno: neto (ingresos − retiros) y detalle. */
export async function movementsOf(q: Pick<Tx, "cashMovement">, tenantId: string, sessionId: string) {
  const rows = await q.cashMovement.findMany({ where: { tenantId, cashRegisterSessionId: sessionId }, orderBy: { createdAt: "asc" } });
  const deposits = rows.filter((r) => r.type === "DEPOSIT").reduce((n, r) => n + r.amountCents, 0);
  const withdrawals = rows.filter((r) => r.type === "WITHDRAWAL").reduce((n, r) => n + r.amountCents, 0);
  return { rows, depositsCents: deposits, withdrawalsCents: withdrawals, netCents: deposits - withdrawals };
}
export async function movementsNet(q: Tx | typeof db, tenantId: string, sessionId: string): Promise<{ depositsCents: number; withdrawalsCents: number; netCents: number }> {
  if (!(await movementsReady(q as never))) return { depositsCents: 0, withdrawalsCents: 0, netCents: 0 };
  const m = await movementsOf(q as typeof db, tenantId, sessionId);
  return { depositsCents: m.depositsCents, withdrawalsCents: m.withdrawalsCents, netCents: m.netCents };
}

export type MovementType = "DEPOSIT" | "WITHDRAWAL";
export function validateMovement(i: { amountCents: unknown; reason: unknown }): { ok: true; amountCents: number; reason: string } | { ok: false; error: string } {
  const n = Number(i.amountCents);
  if (!Number.isSafeInteger(n) || n <= 0 || n > 100_000_000) return { ok: false, error: "Importe inválido" };
  const reason = String(i.reason ?? "").trim().replace(/\s+/g, " ");
  if (reason.length < 3 || reason.length > 120) return { ok: false, error: "Indica el motivo (3 a 120 caracteres)" };
  return { ok: true, amountCents: n, reason };
}

/**
 * Ingreso o retiro de efectivo del cajón del turno abierto. Un retiro solo se registra si hay efectivo suficiente (misma sentencia, sin carreras).
 * Quien lo autoriza (OWNER/ADMIN) queda registrado junto con quien lo ejecuta. Idempotente por clave.
 */
export async function registerCashMovement(i: { tenantId: string; userId: string; authorizedById: string; type: MovementType; amountCents: number; reason: string; idempotencyKey: string }): Promise<{ id: string; duplicate: boolean }> {
  if (!(await movementsReady())) throw new BillingError("Falta aplicar la migración 0028 en la base de datos: los ingresos y retiros de caja aún no están disponibles");
  const v = validateMovement(i);
  if (!v.ok) throw new BillingError(v.error);
  const dup = async () => (await db.cashMovement.findFirst({ where: { tenantId: i.tenantId, idempotencyKey: i.idempotencyKey }, select: { id: true } }))?.id ?? null;
  const prev = await dup();
  if (prev) return { id: prev, duplicate: true };
  const id = randomUUID();
  try {
    await transact(async (tx) => {
      const now = new Date().toISOString();
      const n = i.type === "DEPOSIT"
        ? await tx.$executeRaw`INSERT INTO "CashMovement" ("id","tenantId","cashRegisterSessionId","type","amountCents","reason","authorizedById","idempotencyKey","createdById","createdAt")
            SELECT ${id}, s."tenantId", s."id", 'DEPOSIT', ${v.amountCents}, ${v.reason}, ${i.authorizedById}, ${i.idempotencyKey}, ${i.userId}, ${now} FROM "CashRegisterSession" s WHERE s."tenantId" = ${i.tenantId} AND s."status" = 'OPEN'`
        : await tx.$executeRaw`INSERT INTO "CashMovement" ("id","tenantId","cashRegisterSessionId","type","amountCents","reason","authorizedById","idempotencyKey","createdById","createdAt")
            SELECT ${id}, s."tenantId", s."id", 'WITHDRAWAL', ${v.amountCents}, ${v.reason}, ${i.authorizedById}, ${i.idempotencyKey}, ${i.userId}, ${now} FROM "CashRegisterSession" s
            WHERE s."tenantId" = ${i.tenantId} AND s."status" = 'OPEN'
              AND (s."openingBalanceCents" + COALESCE((SELECT SUM(x."cashCents") FROM "Sale" x WHERE x."tenantId" = s."tenantId" AND x."cashRegisterSessionId" = s."id"), 0) - s."cashRefundsCents" - s."cashExpensesCents"
                   + COALESCE((SELECT SUM(CASE m."type" WHEN 'DEPOSIT' THEN m."amountCents" ELSE -m."amountCents" END) FROM "CashMovement" m WHERE m."tenantId" = s."tenantId" AND m."cashRegisterSessionId" = s."id"), 0)) >= ${v.amountCents}`;
      if (n !== 1) {
        const open = await tx.cashRegisterSession.findFirst({ where: { tenantId: i.tenantId, status: "OPEN" }, select: { id: true } });
        throw new BillingError(open ? "No hay suficiente efectivo en el cajón para este retiro" : "No hay turno de caja abierto");
      }
    });
  } catch (e) {
    if (isUnique(e)) { const p = await dup(); if (p) return { id: p, duplicate: true }; }
    throw e;
  }
  await audit({ tenantId: i.tenantId, actorId: i.userId, action: i.type === "DEPOSIT" ? "cash.deposit" : "cash.withdrawal", entity: "CashMovement", entityId: id, metadata: { amountCents: v.amountCents, authorizedById: i.authorizedById } });
  return { id, duplicate: false };
}

// ---------- Devoluciones de ventas ----------
const REFUND_KINDS = new Set(["POS", "PLAYGROUND"]);
export type RefundInput = { tenantId: string; userId: string; authorizedById: string; saleId: string; methodCode: string; amountCents: number; areaKey?: string | null; reason: string; idempotencyKey: string };

/** Lo que se puede devolver de una venta por cada medio de cobro y el total (descontando lo ya devuelto). */
export async function refundableOf(q: Tx | typeof db, tenantId: string, saleId: string) {
  const c = q as typeof db;
  const sale = await c.sale.findFirst({ where: { id: saleId, tenantId } });
  if (!sale) return null;
  const paid: Record<Base, number> = { EFECTIVO: sale.cashCents, YAPE_PLIN: sale.yapePlinCents, TARJETA: sale.cardCents, TRANSFERENCIA: sale.transferCents };
  const done = (await refundsReady(q as never)) ? await c.saleRefund.findMany({ where: { tenantId, saleId } }) : [];
  const left = { ...paid };
  for (const r of done) left[r.base as Base] -= r.amountCents;
  const doc = await c.sunatDocument.findFirst({ where: { tenantId, saleId, status: { not: "REJECTED" } }, select: { id: true } });
  return { sale, paid, left, refunded: done.reduce((n, r) => n + r.amountCents, 0), refunds: done, hasVoucher: !!doc };
}

/**
 * Devuelve dinero de una venta cerrada SIN modificarla: queda un registro aparte (inmutable) con responsable, autorizador y motivo. Atómico: el límite por medio de cobro lo
 * garantiza la base (no se devuelve más de lo cobrado ni con devoluciones simultáneas), y una devolución en efectivo solo sale si hay efectivo en el cajón del turno abierto.
 * Las ventas con comprobante electrónico se corrigen con nota de crédito; las de reservas, mensualidades y cuponeras, desde su propio módulo; con cupón o puntos, con el administrador.
 */
export async function refundSale(i: RefundInput): Promise<{ id: string; duplicate: boolean }> {
  if (!(await refundsReady())) throw new BillingError("Falta aplicar la migración 0028 en la base de datos: las devoluciones aún no están disponibles");
  if (!Number.isSafeInteger(i.amountCents) || i.amountCents <= 0) throw new BillingError("Monto inválido");
  const v = validateMovement({ amountCents: i.amountCents, reason: i.reason });
  if (!v.ok) throw new BillingError(v.error);
  const dup = async () => (await db.saleRefund.findFirst({ where: { tenantId: i.tenantId, idempotencyKey: i.idempotencyKey }, select: { id: true } }))?.id ?? null;
  const prev = await dup();
  if (prev) return { id: prev, duplicate: true };
  try {
    return await transact(async (tx) => {
      const r = await refundableOf(tx, i.tenantId, i.saleId);
      if (!r) throw new BillingError("Venta no encontrada");
      const s = r.sale;
      if (!REFUND_KINDS.has(s.kind)) throw new BillingError("Las devoluciones de reservas, mensualidades y cuponeras se hacen desde su propio módulo");
      if (r.hasVoucher) throw new BillingError("La venta tiene comprobante electrónico: se corrige con una nota de crédito, no con una devolución");
      if (s.pointsEarned > 0 || s.pointsRedeemed > 0 || s.couponId) throw new BillingError("La venta usó cupón o puntos de fidelización: ajústala con el administrador");
      const methods = await listMethods(i.tenantId, { includeInactive: true, q: tx });
      const m = methods.find((x) => x.code === i.methodCode) ?? (BASES.includes(i.methodCode as Base) ? { code: i.methodCode, label: i.methodCode, base: i.methodCode as Base } : null);
      if (!m) throw new BillingError("Medio de devolución no válido");
      if (i.amountCents > r.left[m.base]) throw new BillingError(r.left[m.base] > 0 ? `Con ese medio solo se pueden devolver S/ ${(r.left[m.base] / 100).toFixed(2)}` : "Esa venta no se cobró con ese medio de pago (o ya se devolvió todo)");
      const open = await tx.cashRegisterSession.findFirst({ where: { tenantId: i.tenantId, status: "OPEN" }, select: { id: true } });
      if (!open) throw new BillingError("No hay turno de caja abierto: abre el turno para registrar la devolución");
      let areaKey: AreaKey | null = null;
      if (i.areaKey) {
        if (!isAreaKey(i.areaKey)) throw new BillingError("Área no válida");
        areaKey = i.areaKey;
        const areas = await tx.saleArea.findMany({ where: { tenantId: i.tenantId, saleId: s.id } });
        const a = areas.find((x) => x.areaKey === areaKey);
        if (areas.length > 0 && !a) throw new BillingError("La venta no tiene importes en esa área");
        if (a) {
          const used = (await tx.saleRefund.findMany({ where: { tenantId: i.tenantId, saleId: s.id, areaKey } })).reduce((n, x) => n + x.amountCents, 0);
          if (used + i.amountCents > a.amountCents) throw new BillingError(`En esa área solo se pueden devolver S/ ${((a.amountCents - used) / 100).toFixed(2)}`);
        }
      } else {
        const areas = await tx.saleArea.findMany({ where: { tenantId: i.tenantId, saleId: s.id } });
        if (areas.length === 1) areaKey = areas[0]!.areaKey as AreaKey;
        else if (areas.length > 1) throw new BillingError("La venta tiene varias áreas: indica de cuál se devuelve");
      }
      if (m.base === "EFECTIVO") {
        const net = await movementsNetSql(tx);
        const n = await tx.$executeRaw`
          UPDATE "CashRegisterSession" SET "cashRefundsCents" = "cashRefundsCents" + ${i.amountCents}
          WHERE "id" = ${open.id} AND "tenantId" = ${i.tenantId} AND "status" = 'OPEN'
            AND ("openingBalanceCents" + COALESCE((SELECT SUM(s2."cashCents") FROM "Sale" s2 WHERE s2."tenantId" = ${i.tenantId} AND s2."cashRegisterSessionId" = "CashRegisterSession"."id"), 0)
                 - "cashRefundsCents" - "cashExpensesCents" ${net}) >= ${i.amountCents}`;
        if (n !== 1) throw new BillingError("No hay suficiente efectivo en el cajón para esta devolución");
      }
      try {
        const row = await tx.saleRefund.create({ data: { tenantId: i.tenantId, saleId: s.id, cashRegisterSessionId: open.id, areaKey, base: m.base, methodCode: m.code, amountCents: i.amountCents, reason: v.reason, authorizedById: i.authorizedById, idempotencyKey: i.idempotencyKey, createdById: i.userId } });
        return { id: row.id, duplicate: false };
      } catch (e) {
        if (/supera lo cobrado/i.test(dbText(e))) throw new BillingError("La devolución supera lo cobrado con ese medio de pago");
        throw e;
      }
    });
  } catch (e) {
    if (isUnique(e)) { const p = await dup(); if (p) return { id: p, duplicate: true }; }
    throw e;
  }
}

/** Auditoría de una devolución ya registrada (se llama desde la acción, fuera de la transacción). */
export const auditRefund = (tenantId: string, userId: string, refundId: string, saleId: string, amountCents: number, authorizedById: string) =>
  audit({ tenantId, actorId: userId, action: "sale.refund", entity: "SaleRefund", entityId: refundId, metadata: { saleId, amountCents, authorizedById } });

/** Total devuelto de ventas entre dos instantes (para restarlo de los ingresos del día). 0 si la migración 0028 no está. */
export async function saleRefundsTotal(tenantId: string, from: Date, to: Date): Promise<number> {
  if (!(await refundsReady())) return 0;
  const a = await db.saleRefund.aggregate({ where: { tenantId, createdAt: { gte: from, lte: to } }, _sum: { amountCents: true } });
  return a._sum.amountCents ?? 0;
}
