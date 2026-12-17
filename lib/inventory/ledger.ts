import "server-only";
import { tableExists } from "@/lib/db/schema";
import type { Tx } from "@/lib/billing/service";
import { BillingError } from "@/lib/billing/errors";
import { effectiveAvailability, isSellable, type Availability } from "./availability";
import type { MovementKind } from "./movements-pure";

/**
 * Motor de inventario de la V2-2 (migración 0027). Todo corre DENTRO de la transacción del llamador:
 *  - cada movimiento lleva su tipo y origen (compra, venta, consumo, merma, ajuste, devolución);
 *  - un producto con receta descuenta sus INGREDIENTES (no su propio stock), una sola vez por venta (libro `StockConsumption` con índice único),
 *    sin dejar saldos negativos (descuento condicionado) y todo o nada;
 *  - al anular, se devuelve exactamente lo que se descontó (no lo que diga la receta de hoy).
 * Sin la migración 0027 nada de esto se usa y rige el descuento de siempre.
 */
export const inventoryReady = (q?: unknown) => tableExists("ProductDetail", q as never);
export type StockSource = { type: string; id: string };

export async function tagMovement(tx: Tx, tenantId: string, movementId: string, kind: MovementKind, extra: { source?: StockSource; purchaseId?: string; unitCostMilli?: number | null } = {}) {
  await tx.stockMovementDetail.create({ data: { tenantId, movementId, kind, sourceType: extra.source?.type ?? null, sourceId: extra.source?.id ?? null, purchaseId: extra.purchaseId ?? null, unitCostMilli: extra.unitCostMilli ?? null } });
}

/** Bloquea la venta de un producto agotado, oculto o «próximamente» (estado manual vigente) o que no se vende (insumo). */
export async function assertSellable(tx: Tx, tenantId: string, productId: string, detail: { availability: string; availabilityUntil: Date | null; sellable: boolean }, now = new Date()) {
  if (!detail.sellable) {
    const p = await tx.product.findFirst({ where: { id: productId, tenantId }, select: { name: true } });
    throw new BillingError(`«${p?.name ?? "El producto"}» es un insumo y no se vende`);
  }
  const eff = effectiveAvailability({ manual: detail.availability as Availability, until: detail.availabilityUntil, now, stockMode: "OWN", stock: 1, makeable: null, tracksStock: false });
  if (!isSellable(eff)) {
    const p = await tx.product.findFirst({ where: { id: productId, tenantId }, select: { name: true } });
    throw new BillingError(`«${p?.name ?? "El producto"}» no está disponible (${eff.state === "SOLD_OUT" ? "agotado" : eff.state === "HIDDEN" ? "oculto temporalmente" : "próximamente"})`);
  }
}

/** Descuenta los ingredientes de la receta de `productId` por `quantity` unidades vendidas. Idempotente por origen. */
export async function takeByRecipe(tx: Tx, tenantId: string, userId: string, productId: string, quantity: number, reason: string, source: StockSource) {
  const already = await tx.stockConsumption.count({ where: { tenantId, sourceType: source.type, sourceId: source.id, productId } });
  if (already > 0) return;                                          // esta venta ya descontó sus ingredientes: no se repite
  const product = await tx.product.findFirstOrThrow({ where: { id: productId, tenantId }, select: { name: true } });
  const recipe = await tx.recipe.findFirst({ where: { tenantId, productId, isActive: true } });
  const items = recipe ? await tx.recipeItem.findMany({ where: { tenantId, recipeId: recipe.id }, orderBy: { ingredientId: "asc" } }) : [];
  if (!recipe || items.length === 0) throw new BillingError(`«${product.name}» descuenta por receta, pero no tiene una receta activa`);
  for (const it of items) {                                         // orden fijo para no bloquearse entre ventas simultáneas
    const need = it.quantity * quantity;
    const r = await tx.product.updateMany({ where: { id: it.ingredientId, tenantId, stock: { gte: need } }, data: { stock: { decrement: need } } });
    if (r.count !== 1) {
      const ing = await tx.product.findFirst({ where: { id: it.ingredientId, tenantId }, select: { name: true, unit: true, stock: true } });
      throw new BillingError(`No alcanza «${ing?.name ?? "un ingrediente"}» para «${product.name}» (hay ${ing?.stock ?? 0} ${ing?.unit ?? ""}, se necesitan ${need})`);
    }
    const after = await tx.product.findFirstOrThrow({ where: { id: it.ingredientId, tenantId } });
    const mv = await tx.stockMovement.create({ data: { tenantId, productId: it.ingredientId, type: "OUT", quantity: need, stockAfter: after.stock, reason: `${reason} · receta de «${product.name}» ×${quantity}`.slice(0, 200), createdById: userId } });
    await tagMovement(tx, tenantId, mv.id, "CONSUMPTION", { source });
    await tx.stockConsumption.create({ data: { tenantId, sourceType: source.type, sourceId: source.id, productId, ingredientId: it.ingredientId, quantity: need, movementId: mv.id } });
  }
}

/** Devuelve lo que ese origen descontó por receta (y solo una vez). */
export async function giveByRecipe(tx: Tx, tenantId: string, userId: string, productId: string, reason: string, source: StockSource) {
  const rows = await tx.stockConsumption.findMany({ where: { tenantId, sourceType: source.type, sourceId: source.id, productId, reversedAt: null } });
  for (const row of rows) {
    const r = await tx.product.updateMany({ where: { id: row.ingredientId, tenantId }, data: { stock: { increment: row.quantity } } });
    if (r.count !== 1) continue;
    const after = await tx.product.findFirstOrThrow({ where: { id: row.ingredientId, tenantId } });
    const mv = await tx.stockMovement.create({ data: { tenantId, productId: row.ingredientId, type: "IN", quantity: row.quantity, stockAfter: after.stock, reason: reason.slice(0, 200), createdById: userId } });
    await tagMovement(tx, tenantId, mv.id, "RETURN", { source });
    await tx.stockConsumption.updateMany({ where: { id: row.id, tenantId, reversedAt: null }, data: { reversedAt: new Date(), reversedMovementId: mv.id } });
  }
}
