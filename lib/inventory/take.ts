import "server-only";
import type { Tx } from "@/lib/billing/service";
import { BillingError } from "@/lib/billing/errors";

/** Descuenta stock dentro de la transacción del llamador (condicionado: nunca queda negativo ni siquiera con operaciones simultáneas) y deja el movimiento. */
export async function takeStock(tx: Tx, tenantId: string, userId: string, productId: string, quantity: number, reason: string) {
  const r = await tx.product.updateMany({ where: { id: productId, tenantId, isActive: true, stock: { gte: quantity } }, data: { stock: { decrement: quantity } } });
  if (r.count !== 1) throw new BillingError("Stock insuficiente");
  const after = await tx.product.findFirstOrThrow({ where: { id: productId, tenantId } });
  await tx.stockMovement.create({ data: { tenantId, productId, type: "OUT", quantity, stockAfter: after.stock, reason, createdById: userId } });
}

/** Devuelve stock (anulación de un cargo). Si el producto ya no existe no hay nada que devolver. */
export async function giveStock(tx: Tx, tenantId: string, userId: string, productId: string, quantity: number, reason: string) {
  const r = await tx.product.updateMany({ where: { id: productId, tenantId }, data: { stock: { increment: quantity } } });
  if (r.count !== 1) return;
  const after = await tx.product.findFirstOrThrow({ where: { id: productId, tenantId } });
  await tx.stockMovement.create({ data: { tenantId, productId, type: "IN", quantity, stockAfter: after.stock, reason, createdById: userId } });
}
