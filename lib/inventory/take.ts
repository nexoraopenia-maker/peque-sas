import "server-only";
import type { Tx } from "@/lib/billing/service";
import { BillingError } from "@/lib/billing/errors";
import { assertSellable, giveByRecipe, inventoryReady, tagMovement, takeByRecipe, type StockSource } from "./ledger";

/**
 * Descuenta stock dentro de la transacción del llamador (condicionado: nunca queda negativo ni siquiera con operaciones simultáneas) y deja el movimiento.
 * Con la migración 0027: bloquea productos agotados/ocultos/no vendibles, etiqueta el movimiento (venta) y, si el producto se descuenta por RECETA,
 * descuenta sus ingredientes una sola vez por `source` (la venta, el cargo o el consumo que lo origina; obligatorio en ese caso).
 */
export async function takeStock(tx: Tx, tenantId: string, userId: string, productId: string, quantity: number, reason: string, source?: StockSource) {
  const v2 = await inventoryReady(tx);
  const detail = v2 ? await tx.productDetail.findFirst({ where: { tenantId, productId } }) : null;
  if (detail) await assertSellable(tx, tenantId, productId, detail);
  if (detail?.stockMode === "RECIPE") {
    if (!source) throw new BillingError("Error interno: la venta de un producto por receta necesita su origen");
    return takeByRecipe(tx, tenantId, userId, productId, quantity, reason, source);
  }
  const r = await tx.product.updateMany({ where: { id: productId, tenantId, isActive: true, stock: { gte: quantity } }, data: { stock: { decrement: quantity } } });
  if (r.count !== 1) throw new BillingError("Stock insuficiente");
  const after = await tx.product.findFirstOrThrow({ where: { id: productId, tenantId } });
  const mv = await tx.stockMovement.create({ data: { tenantId, productId, type: "OUT", quantity, stockAfter: after.stock, reason, createdById: userId } });
  if (v2) await tagMovement(tx, tenantId, mv.id, "SALE", { source });
}

/** Devuelve stock (anulación de un cargo). Si el producto ya no existe no hay nada que devolver. Un producto por receta devuelve exactamente lo que descontó. */
export async function giveStock(tx: Tx, tenantId: string, userId: string, productId: string, quantity: number, reason: string, source?: StockSource) {
  const v2 = await inventoryReady(tx);
  const detail = v2 ? await tx.productDetail.findFirst({ where: { tenantId, productId } }) : null;
  if (detail?.stockMode === "RECIPE") {
    if (source) await giveByRecipe(tx, tenantId, userId, productId, reason, source);
    return;
  }
  const r = await tx.product.updateMany({ where: { id: productId, tenantId }, data: { stock: { increment: quantity } } });
  if (r.count !== 1) return;
  const after = await tx.product.findFirstOrThrow({ where: { id: productId, tenantId } });
  const mv = await tx.stockMovement.create({ data: { tenantId, productId, type: "IN", quantity, stockAfter: after.stock, reason, createdById: userId } });
  if (v2) await tagMovement(tx, tenantId, mv.id, "RETURN", { source });
}
