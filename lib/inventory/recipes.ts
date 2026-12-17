import "server-only";
import { db } from "@/lib/db";
import { transact } from "@/lib/billing/service";
import { BillingError } from "@/lib/billing/errors";
import { canMake } from "./availability";
import { costCents, recipeCostMilli } from "./pricing";
import { inventoryReady } from "./ledger";
import { validateRecipe, type RecipeInput } from "./recipe-pure";

export type RecipeView = {
  productId: string; exists: boolean; isActive: boolean; notes: string | null; stockMode: "OWN" | "RECIPE";
  lines: { ingredientId: string; name: string; unit: string; quantity: number; stock: number; unitCostMilli: number | null; lineCostCents: number | null }[];
  costMilli: number; costCents: number; complete: boolean; makeable: number | null;
};

export async function getRecipe(tenantId: string, productId: string): Promise<RecipeView | null> {
  if (!(await inventoryReady())) return null;
  const [recipe, detail] = await Promise.all([db.recipe.findFirst({ where: { tenantId, productId } }), db.productDetail.findFirst({ where: { tenantId, productId }, select: { stockMode: true } })]);
  const items = recipe ? await db.recipeItem.findMany({ where: { tenantId, recipeId: recipe.id } }) : [];
  const ing = await db.product.findMany({ where: { tenantId, id: { in: items.map((i) => i.ingredientId) } } });
  const costs = new Map((await db.productDetail.findMany({ where: { tenantId, productId: { in: ing.map((p) => p.id) } }, select: { productId: true, unitCostMilli: true } })).map((d) => [d.productId, d.unitCostMilli]));
  const byId = new Map(ing.map((p) => [p.id, p]));
  const lines = items.map((i) => {
    const p = byId.get(i.ingredientId);
    const c = costs.get(i.ingredientId) ?? null;
    return { ingredientId: i.ingredientId, name: p?.name ?? "—", unit: p?.unit ?? "", quantity: i.quantity, stock: p?.stock ?? 0, unitCostMilli: c, lineCostCents: c === null ? null : costCents(c, i.quantity) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const rc = recipeCostMilli(lines.map((l) => ({ ingredientId: l.ingredientId, quantity: l.quantity, unitCostMilli: l.unitCostMilli })));
  return {
    productId, exists: !!recipe, isActive: recipe?.isActive ?? false, notes: recipe?.notes ?? null, stockMode: (detail?.stockMode ?? "OWN") as "OWN" | "RECIPE",
    lines, costMilli: rc.milli, costCents: costCents(rc.milli, 1), complete: rc.complete, makeable: canMake(lines, new Map(lines.map((l) => [l.ingredientId, l.stock]))),
  };
}

/** Guarda la receta completa (reemplaza las líneas) y, si se pide, activa el descuento por receta. Todo en una transacción. */
export async function saveRecipe(tenantId: string, userId: string, productId: string, lines: RecipeInput[], notes: string | null, deductByRecipe: boolean) {
  if (!(await inventoryReady())) throw new Error("MIGRATION_PENDING");
  return transact(async (tx) => {
    const product = await tx.product.findFirst({ where: { id: productId, tenantId } });
    if (!product) throw new BillingError("Producto no encontrado");
    const ing = await tx.product.findMany({ where: { tenantId, id: { in: lines.map((l) => l.ingredientId) } }, select: { id: true } });
    if (ing.length !== new Set(lines.map((l) => l.ingredientId)).size) throw new BillingError("Algún ingrediente no existe en este establecimiento");
    const withRecipe = new Set((await tx.productDetail.findMany({ where: { tenantId, productId: { in: lines.map((l) => l.ingredientId) }, stockMode: "RECIPE" }, select: { productId: true } })).map((d) => d.productId));
    const err = validateRecipe(productId, lines, withRecipe);
    if (err) throw new BillingError(err);
    // ningún producto cuyo ingrediente sea este mismo producto (las recetas no se anidan en ningún sentido)
    const usedAsIngredient = await tx.recipeItem.count({ where: { tenantId, ingredientId: productId } });
    if (usedAsIngredient > 0 && deductByRecipe) throw new BillingError("Este producto es ingrediente de otra receta: no puede descontarse por receta");
    const recipe = await tx.recipe.upsert({ where: { tenantId_productId: { tenantId, productId } }, create: { tenantId, productId, notes, isActive: true, updatedById: userId }, update: { notes, isActive: true, updatedById: userId } });
    await tx.recipeItem.deleteMany({ where: { tenantId, recipeId: recipe.id } });
    await tx.recipeItem.createMany({ data: lines.map((l) => ({ tenantId, recipeId: recipe.id, ingredientId: l.ingredientId, quantity: l.quantity })) });
    await tx.productDetail.upsert({ where: { tenantId_productId: { tenantId, productId } }, create: { tenantId, productId, stockMode: deductByRecipe ? "RECIPE" : "OWN", updatedById: userId }, update: { stockMode: deductByRecipe ? "RECIPE" : "OWN", updatedById: userId } });
    return recipe.id;
  });
}

/** Desactiva la receta (no se borra: queda el historial de consumos) y vuelve al stock propio. */
export async function deactivateRecipe(tenantId: string, userId: string, productId: string) {
  return transact(async (tx) => {
    const r = await tx.recipe.updateMany({ where: { tenantId, productId }, data: { isActive: false, updatedById: userId } });
    if (r.count !== 1) throw new BillingError("Este producto no tiene receta");
    await tx.productDetail.updateMany({ where: { tenantId, productId }, data: { stockMode: "OWN", updatedById: userId } });
  });
}
