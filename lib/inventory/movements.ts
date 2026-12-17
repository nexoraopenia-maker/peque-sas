import "server-only";
import { db } from "@/lib/db";
import { transact } from "@/lib/billing/service";
import { BillingError } from "@/lib/billing/errors";
import { stockDelta } from "./stock";
import { inventoryReady, tagMovement } from "./ledger";
import type { MovementKind } from "./movements-pure";

/** Movimiento manual (entrada, merma, ajuste o devolución) con descuento condicionado: nunca deja el stock negativo ni siquiera con operaciones simultáneas. */
export async function registerManualMovement(i: { tenantId: string; userId: string; productId: string; kind: Exclude<MovementKind, "PURCHASE" | "SALE" | "CONSUMPTION">; type: "IN" | "OUT" | "ADJUST"; quantity: number; reason: string | null }) {
  return transact(async (tx) => {
    const product = await tx.product.findFirst({ where: { id: i.productId, tenantId: i.tenantId } });
    if (!product) throw new BillingError("Producto no encontrado");
    let delta: number;
    try { delta = stockDelta(i.type, i.quantity, product.stock); } catch (e) { throw new BillingError(e instanceof Error ? e.message : "Cantidad inválida"); }
    const r = await tx.product.updateMany({ where: { id: i.productId, tenantId: i.tenantId, stock: { gte: Math.max(0, -delta) } }, data: { stock: { increment: delta } } });
    if (r.count !== 1) throw new BillingError("Stock insuficiente");
    const after = await tx.product.findFirstOrThrow({ where: { id: i.productId, tenantId: i.tenantId } });
    const mv = await tx.stockMovement.create({ data: { tenantId: i.tenantId, productId: i.productId, type: i.type, quantity: i.quantity, stockAfter: after.stock, reason: i.reason, createdById: i.userId } });
    if (await inventoryReady(tx)) await tagMovement(tx, i.tenantId, mv.id, i.kind);
    return { movementId: mv.id, stockAfter: after.stock };
  });
}

export type MovementRow = { id: string; at: Date; productId: string; product: string; unit: string; type: string; kind: string | null; quantity: number; stockAfter: number; reason: string | null; by: string; sourceType: string | null };

/** Movimientos recientes con quién los hizo y de qué tipo (los anteriores a la 0027 no tienen tipo y se muestran por su entrada/salida). */
export async function listMovements(tenantId: string, f: { productId?: string; kind?: string; take?: number } = {}): Promise<MovementRow[]> {
  const ready = await inventoryReady();
  const details = ready && f.kind ? await db.stockMovementDetail.findMany({ where: { tenantId, kind: f.kind }, select: { movementId: true }, take: 5000 }) : null;
  const rows = await db.stockMovement.findMany({
    where: { tenantId, ...(f.productId ? { productId: f.productId } : {}), ...(details ? { id: { in: details.map((d) => d.movementId) } } : {}) },
    orderBy: { createdAt: "desc" }, take: Math.min(f.take ?? 100, 500),
  });
  const [products, users, tags] = await Promise.all([
    db.product.findMany({ where: { tenantId, id: { in: [...new Set(rows.map((r) => r.productId))] } }, select: { id: true, name: true, unit: true } }),
    db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, name: true } }),
    ready ? db.stockMovementDetail.findMany({ where: { tenantId, movementId: { in: rows.map((r) => r.id) } } }) : [],
  ]);
  const pm = new Map(products.map((p) => [p.id, p])), um = new Map(users.map((u) => [u.id, u.name])), tm = new Map(tags.map((t) => [t.movementId, t]));
  return rows.map((r) => ({ id: r.id, at: r.createdAt, productId: r.productId, product: pm.get(r.productId)?.name ?? "—", unit: pm.get(r.productId)?.unit ?? "", type: r.type, kind: tm.get(r.id)?.kind ?? null, quantity: r.quantity, stockAfter: r.stockAfter, reason: r.reason, by: um.get(r.createdById) ?? "—", sourceType: tm.get(r.id)?.sourceType ?? null }));
}
