import "server-only";
import { db } from "@/lib/db";
import { transact } from "@/lib/billing/service";
import { BillingError } from "@/lib/billing/errors";
import { costCents, weightedAverageCost } from "./pricing";
import { inventoryReady, tagMovement } from "./ledger";

export type PurchaseLine = { productId: string; quantity: number; unitCostMilli: number };
export type PurchaseInput = { tenantId: string; userId: string; supplierId: string | null; reference: string | null; notes: string | null; lines: PurchaseLine[]; idempotencyKey: string };

/**
 * Registra una compra: cada línea entra al stock como movimiento «Compra» y actualiza el costo promedio ponderado del producto (queda en el historial).
 * Todo o nada, y una misma compra (misma clave) nunca entra dos veces. Una compra registrada no se edita: un error se corrige con un ajuste.
 */
export async function registerPurchase(i: PurchaseInput): Promise<{ purchaseId: string; totalCents: number; duplicate: boolean }> {
  if (!(await inventoryReady())) throw new Error("MIGRATION_PENDING");
  if (i.lines.length === 0 || i.lines.length > 100) throw new BillingError("La compra necesita entre 1 y 100 líneas");
  if (new Set(i.lines.map((l) => l.productId)).size !== i.lines.length) throw new BillingError("Un producto no puede repetirse en la misma compra");
  for (const l of i.lines) if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 1_000_000 || !Number.isInteger(l.unitCostMilli) || l.unitCostMilli < 0) throw new BillingError("Cantidades y costos no válidos");
  try {
    return await transact(async (tx) => {
      const dup = await tx.purchase.findFirst({ where: { tenantId: i.tenantId, idempotencyKey: i.idempotencyKey } });
      if (dup) return { purchaseId: dup.id, totalCents: dup.totalCents, duplicate: true };
      if (i.supplierId && !(await tx.supplier.findFirst({ where: { id: i.supplierId, tenantId: i.tenantId, isActive: true } }))) throw new BillingError("El proveedor no existe o está desactivado");
      const products = await tx.product.findMany({ where: { tenantId: i.tenantId, id: { in: i.lines.map((l) => l.productId) } } });
      if (products.length !== i.lines.length) throw new BillingError("Algún producto no existe en este establecimiento");
      const lineTotals = i.lines.map((l) => costCents(l.unitCostMilli, l.quantity));
      const total = lineTotals.reduce((a, b) => a + b, 0);
      const purchase = await tx.purchase.create({ data: { tenantId: i.tenantId, supplierId: i.supplierId, reference: i.reference, notes: i.notes, totalCents: total, idempotencyKey: i.idempotencyKey, createdById: i.userId } });
      for (const [n, l] of i.lines.entries()) {
        const p = products.find((x) => x.id === l.productId)!;
        await tx.purchaseItem.create({ data: { tenantId: i.tenantId, purchaseId: purchase.id, productId: l.productId, quantity: l.quantity, unitCostMilli: l.unitCostMilli, totalCents: lineTotals[n]! } });
        const detail = await tx.productDetail.findFirst({ where: { tenantId: i.tenantId, productId: l.productId } });
        const newCost = weightedAverageCost(p.stock, detail?.unitCostMilli ?? null, l.quantity, l.unitCostMilli);
        await tx.product.updateMany({ where: { id: l.productId, tenantId: i.tenantId }, data: { stock: { increment: l.quantity } } });
        const after = await tx.product.findFirstOrThrow({ where: { id: l.productId, tenantId: i.tenantId } });
        const mv = await tx.stockMovement.create({ data: { tenantId: i.tenantId, productId: l.productId, type: "IN", quantity: l.quantity, stockAfter: after.stock, reason: `Compra${i.reference ? ` ${i.reference}` : ""}`.slice(0, 200), createdById: i.userId } });
        await tagMovement(tx, i.tenantId, mv.id, "PURCHASE", { purchaseId: purchase.id, unitCostMilli: l.unitCostMilli });
        if ((detail?.unitCostMilli ?? null) !== newCost) {
          await tx.productDetail.upsert({ where: { tenantId_productId: { tenantId: i.tenantId, productId: l.productId } }, create: { tenantId: i.tenantId, productId: l.productId, unitCostMilli: newCost, updatedById: i.userId }, update: { unitCostMilli: newCost, updatedById: i.userId } });
          await tx.productPriceChange.create({ data: { tenantId: i.tenantId, productId: l.productId, field: "COST", oldValue: detail?.unitCostMilli ?? null, newValue: newCost, reason: `Compra (costo promedio ponderado)`, changedById: i.userId } });
        }
      }
      return { purchaseId: purchase.id, totalCents: total, duplicate: false };
    });
  } catch (e) {
    if (/UNIQUE|constraint/i.test(e instanceof Error ? e.message : "")) {          // carrera con la misma clave: la otra compra ya entró
      const dup = await db.purchase.findFirst({ where: { tenantId: i.tenantId, idempotencyKey: i.idempotencyKey } });
      if (dup) return { purchaseId: dup.id, totalCents: dup.totalCents, duplicate: true };
    }
    throw e;
  }
}

export async function listPurchases(tenantId: string, take = 30) {
  if (!(await inventoryReady())) return [];
  const rows = await db.purchase.findMany({ where: { tenantId }, orderBy: { purchasedAt: "desc" }, take });
  const sup = new Map((await db.supplier.findMany({ where: { tenantId, id: { in: rows.flatMap((r) => (r.supplierId ? [r.supplierId] : [])) } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
  const items = await db.purchaseItem.findMany({ where: { tenantId, purchaseId: { in: rows.map((r) => r.id) } } });
  return rows.map((r) => ({ ...r, supplier: r.supplierId ? sup.get(r.supplierId) ?? "—" : null, itemCount: items.filter((x) => x.purchaseId === r.id).length }));
}

export const listSuppliers = async (tenantId: string, includeInactive = false) => (await inventoryReady()) ? db.supplier.findMany({ where: { tenantId, ...(includeInactive ? {} : { isActive: true }) }, orderBy: { name: "asc" } }) : [];
