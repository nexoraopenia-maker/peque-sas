import "server-only";
import type { Tx } from "@/lib/billing/service";
import { BillingError } from "@/lib/billing/errors";
import { assertSellable, giveByRecipe, inventoryReady, tagMovement, takeByRecipe, type StockSource } from "./ledger";

/**
 * Descuenta stock dentro de la transacción del llamador (condicionado: nunca queda negativo ni siquiera con operaciones simultáneas) y deja el movimiento.
 * Con la migración 0027: bloquea productos agotados/ocultos/no vendibles, etiqueta el movimiento (venta) y, si el producto se descuenta por RECETA,
 * descuenta sus ingredientes una sola vez por `source` (la venta, el cargo o el consumo que lo origina; obligatorio en ese caso).
 */
export async function takeStock(tx: Tx, tenantId: string, userId: string, productId: string, quantity: number, reason: string, source?: StockSource, opts: { internal?: boolean } = {}) {
  const v2 = await inventoryReady(tx);
  const detail = v2 ? await tx.productDetail.findFirst({ where: { tenantId, productId } }) : null;
  if (detail && !opts.internal) await assertSellable(tx, tenantId, productId, detail);   // `internal`: insumos de una opción del configurador (no se venden solos)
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

/**
 * Consumo INTERNO de stock que no es una venta (kits de cumpleaños y eventos): descuenta hasta `wanted` unidades con el mismo motor que las ventas
 * (movimiento etiquetado como consumo y con su origen; un producto por receta descuenta sus ingredientes una sola vez por origen). Si no alcanza, descuenta lo posible
 * y devuelve el faltante (no lanza error: un evento no se puede detener por falta de insumos). No exige que el producto esté «disponible» para la venta.
 */
export async function consumeStock(tx: Tx, tenantId: string, userId: string, productId: string, wanted: number, reason: string, source: StockSource): Promise<{ taken: number; short: number; movementId: string | null }> {
  const v2 = await inventoryReady(tx);
  const detail = v2 ? await tx.productDetail.findFirst({ where: { tenantId, productId } }) : null;
  if (detail?.stockMode === "RECIPE") {
    const recipe = await tx.recipe.findFirst({ where: { tenantId, productId, isActive: true } });
    const items = recipe ? await tx.recipeItem.findMany({ where: { tenantId, recipeId: recipe.id } }) : [];
    if (!recipe || items.length === 0) return { taken: 0, short: wanted, movementId: null };
    const stocks = new Map((await tx.product.findMany({ where: { tenantId, id: { in: items.map((x) => x.ingredientId) } }, select: { id: true, stock: true } })).map((p) => [p.id, p.stock]));
    const makeable = Math.min(...items.map((x) => Math.floor(Math.max(0, stocks.get(x.ingredientId) ?? 0) / Math.max(1, x.quantity))));
    const taken = Math.max(0, Math.min(wanted, makeable));
    if (taken > 0) await takeByRecipe(tx, tenantId, userId, productId, taken, reason, source);
    return { taken, short: wanted - taken, movementId: null };
  }
  const p = await tx.product.findFirst({ where: { id: productId, tenantId }, select: { id: true, stock: true } });
  const taken = Math.max(0, Math.min(wanted, p?.stock ?? 0));
  if (!p || taken === 0) return { taken: 0, short: wanted, movementId: null };
  const u = await tx.product.updateMany({ where: { id: p.id, tenantId, stock: { gte: taken } }, data: { stock: { decrement: taken } } });
  if (u.count !== 1) throw new BillingError("El stock cambió mientras se descontaba: inténtalo de nuevo");
  const after = await tx.product.findFirstOrThrow({ where: { id: p.id, tenantId }, select: { stock: true } });
  const mv = await tx.stockMovement.create({ data: { tenantId, productId: p.id, type: "OUT", quantity: taken, stockAfter: after.stock, reason: reason.slice(0, 200), createdById: userId } });
  if (v2) await tagMovement(tx, tenantId, mv.id, "CONSUMPTION", { source });
  return { taken, short: wanted - taken, movementId: mv.id };
}
