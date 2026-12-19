import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { transact, type Tx } from "@/lib/billing/service";
import { BillingError } from "@/lib/billing/errors";
import { effectiveAvailability, canMake, type Availability, type Effective } from "./availability";
import { costCents, margin, recipeCostMilli, type Margin } from "./pricing";
import { inventoryReady } from "./ledger";

export { KIND_LABEL, KINDS, type Kind, type ProductInput } from "./catalog-types";
import type { Kind, ProductInput } from "./catalog-types";

export type CatalogRow = {
  id: string; name: string; sku: string | null; unit: string; priceCents: number; stock: number; minStock: number; isActive: boolean;
  kind: Kind; sellable: boolean; categoryId: string | null; categoryName: string | null; categorySort: number; description: string | null; imageKey: string | null;
  unitCostMilli: number | null; costCents: number | null; costFromRecipe: boolean; margin: Margin | null;
  availability: Availability; availabilityUntil: Date | null; availabilityNote: string | null; effective: Effective;
  stockMode: "OWN" | "RECIPE"; hasRecipe: boolean; makeable: number | null; low: boolean; configured: boolean;
};

/**
 * Catálogo unificado: Product (existente) + su ficha ampliada (0027) + categoría + receta. Sin la 0027 devuelve los productos con valores por defecto
 * (disponible, producto terminado, stock propio): nada se rompe antes de migrar.
 */
export async function loadCatalog(tenantId: string, opts: { includeInactive?: boolean; now?: Date; q?: typeof db } = {}): Promise<{ ready: boolean; rows: CatalogRow[] }> {
  const q = opts.q ?? db, now = opts.now ?? new Date();
  const products = await q.product.findMany({ where: { tenantId, ...(opts.includeInactive ? {} : { isActive: true }) }, orderBy: { name: "asc" }, take: 5000 });
  const ready = await inventoryReady(q);
  const details = ready ? new Map((await q.productDetail.findMany({ where: { tenantId } })).map((d) => [d.productId, d])) : new Map();
  const catRows = ready ? await q.productCategory.findMany({ where: { tenantId } }) : [];
  const cats = new Map(catRows.map((c) => [c.id, c.name])), catSort = new Map(catRows.map((c) => [c.id, c.sortOrder]));
  const recipes = ready ? await q.recipe.findMany({ where: { tenantId, isActive: true }, include: undefined }) : [];
  const items = ready && recipes.length ? await q.recipeItem.findMany({ where: { tenantId, recipeId: { in: recipes.map((r) => r.id) } } }) : [];
  const stocks = new Map(products.map((p) => [p.id, p.stock]));
  const costOf = new Map(products.map((p) => [p.id, details.get(p.id)?.unitCostMilli ?? null] as const));
  const byRecipe = new Map(recipes.map((r) => [r.productId, items.filter((i) => i.recipeId === r.id)]));
  return {
    ready,
    rows: products.map((p) => {
      const d = details.get(p.id);
      const lines = byRecipe.get(p.id) ?? [];
      const stockMode = (d?.stockMode ?? "OWN") as "OWN" | "RECIPE";
      const makeable = lines.length ? canMake(lines, stocks) : null;
      const rc = lines.length ? recipeCostMilli(lines.map((l) => ({ ingredientId: l.ingredientId, quantity: l.quantity, unitCostMilli: costOf.get(l.ingredientId) ?? null }))) : null;
      const unitCostMilli: number | null = rc && rc.complete ? rc.milli : d?.unitCostMilli ?? null;
      const cost = unitCostMilli === null ? null : costCents(unitCostMilli, 1);
      const availability = (d?.availability ?? "AVAILABLE") as Availability;
      return {
        id: p.id, name: p.name, sku: p.sku, unit: p.unit, priceCents: p.priceCents, stock: p.stock, minStock: p.minStock, isActive: p.isActive,
        kind: (d?.kind ?? "FINISHED") as Kind, sellable: d?.sellable ?? true, categoryId: d?.categoryId ?? null, categoryName: d?.categoryId ? cats.get(d.categoryId) ?? null : null, categorySort: d?.categoryId ? catSort.get(d.categoryId) ?? 0 : 9999,
        description: d?.description ?? null, imageKey: d?.imageKey ?? null, unitCostMilli, costCents: cost, costFromRecipe: !!rc && rc.complete, margin: margin(p.priceCents, cost),
        availability, availabilityUntil: d?.availabilityUntil ?? null, availabilityNote: d?.availabilityNote ?? null,
        effective: effectiveAvailability({ manual: availability, until: d?.availabilityUntil ?? null, now, stockMode, stock: p.stock, makeable }),
        stockMode, hasRecipe: lines.length > 0, makeable, low: stockMode === "OWN" && p.stock <= p.minStock && (d?.kind ?? "FINISHED") !== undefined, configured: !!d,
      };
    }),
  };
}

/** Productos con stock en el mínimo o por debajo (insumos incluidos). Los productos por receta no tienen stock propio: sus ingredientes avisan. */
export const lowStock = (rows: CatalogRow[]) => rows.filter((r) => r.isActive && r.low && (r.stockMode === "OWN")).sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name));

/** Lo que el punto de venta puede ofrecer: activos, vendibles y disponibles ahora (los agotados y ocultos no aparecen). */
export async function sellableProducts(tenantId: string, now = new Date()) {
  const { rows } = await loadCatalog(tenantId, { now });
  return rows.filter((r) => r.sellable && r.effective.state === "AVAILABLE");
}

/** Productos para el punto de venta con la forma de siempre (id, nombre, precio y «stock»): por receta, el stock es cuántas unidades se pueden preparar. */
export async function posProducts(tenantId: string, now = new Date()) {
  return (await sellableProducts(tenantId, now))
    .map((r) => ({ id: r.id, name: r.name, priceCents: r.priceCents, unit: r.unit, stock: r.stockMode === "RECIPE" ? r.makeable ?? 0 : r.stock }))
    .filter((r) => r.stock > 0);
}



async function writeDetail(tx: Tx, tenantId: string, userId: string, productId: string, i: ProductInput, prev: { unitCostMilli: number | null } | null) {
  const data = { kind: i.kind, sellable: i.sellable, categoryId: i.categoryId, description: i.description, unitCostMilli: i.unitCostMilli, availability: i.availability, availabilityUntil: i.availabilityUntil, availabilityNote: i.availabilityNote, updatedById: userId };
  await tx.productDetail.upsert({ where: { tenantId_productId: { tenantId, productId } }, create: { tenantId, productId, ...data }, update: data });
  if ((prev?.unitCostMilli ?? null) !== i.unitCostMilli && i.unitCostMilli !== null) await tx.productPriceChange.create({ data: { tenantId, productId, field: "COST", oldValue: prev?.unitCostMilli ?? null, newValue: i.unitCostMilli, reason: i.reason ?? null, changedById: userId } });
}

async function checkCategory(tx: Tx, tenantId: string, categoryId: string | null) {
  if (categoryId && !(await tx.productCategory.findFirst({ where: { id: categoryId, tenantId } }))) throw new BillingError("La categoría no existe");
}

export async function createProduct(tenantId: string, userId: string, i: ProductInput): Promise<string> {
  if (!(await inventoryReady())) throw new Error("MIGRATION_PENDING");
  return transact(async (tx) => {
    await checkCategory(tx, tenantId, i.categoryId);
    const p = await tx.product.create({ data: { tenantId, name: i.name, sku: i.sku, unit: i.unit, priceCents: i.priceCents, minStock: i.minStock, isActive: i.isActive } });
    await writeDetail(tx, tenantId, userId, p.id, i, null);
    await tx.productPriceChange.create({ data: { tenantId, productId: p.id, field: "PRICE", oldValue: null, newValue: i.priceCents, reason: "Alta del producto", changedById: userId } });
    return p.id;
  });
}

/** Edita el producto y su ficha. Cambios de precio y de costo quedan en el historial (inmutable) con quién y por qué; el precio nuevo rige desde ya, sin tocar lo ya vendido. */
export async function updateProduct(tenantId: string, userId: string, productId: string, i: ProductInput) {
  if (!(await inventoryReady())) throw new Error("MIGRATION_PENDING");
  return transact(async (tx) => {
    const cur = await tx.product.findFirst({ where: { id: productId, tenantId } });
    if (!cur) throw new BillingError("Producto no encontrado");
    await checkCategory(tx, tenantId, i.categoryId);
    const prev = await tx.productDetail.findFirst({ where: { tenantId, productId } });
    await tx.product.updateMany({ where: { id: productId, tenantId }, data: { name: i.name, sku: i.sku, unit: i.unit, priceCents: i.priceCents, minStock: i.minStock, isActive: i.isActive } });
    if (cur.priceCents !== i.priceCents) await tx.productPriceChange.create({ data: { tenantId, productId, field: "PRICE", oldValue: cur.priceCents, newValue: i.priceCents, reason: i.reason ?? null, changedById: userId } });
    await writeDetail(tx, tenantId, userId, productId, i, prev);
    return { priceChanged: cur.priceCents !== i.priceCents, costChanged: (prev?.unitCostMilli ?? null) !== i.unitCostMilli };
  });
}

export async function setImageKey(tenantId: string, userId: string, productId: string, imageKey: string | null): Promise<string | null> {
  return transact(async (tx) => {
    if (!(await tx.product.findFirst({ where: { id: productId, tenantId }, select: { id: true } }))) throw new BillingError("Producto no encontrado");
    const prev = await tx.productDetail.findFirst({ where: { tenantId, productId }, select: { imageKey: true } });
    await tx.productDetail.upsert({ where: { tenantId_productId: { tenantId, productId } }, create: { tenantId, productId, imageKey, updatedById: userId }, update: { imageKey, updatedById: userId } });
    return prev?.imageKey ?? null;
  });
}

export async function priceHistory(tenantId: string, productId: string, take = 10) {
  if (!(await tableExists("ProductPriceChange"))) return [];
  const rows = await db.productPriceChange.findMany({ where: { tenantId, productId }, orderBy: { createdAt: "desc" }, take });
  const users = new Map((await db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.changedById))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => ({ ...r, by: users.get(r.changedById) ?? "—" }));
}

// ---------- Categorías ----------
export async function createCategory(tenantId: string, name: string) {
  if (!(await inventoryReady())) throw new Error("MIGRATION_PENDING");
  const n = name.trim();
  if (n.length < 1 || n.length > 60) throw new BillingError("El nombre de la categoría debe tener de 1 a 60 caracteres");
  const max = await db.productCategory.aggregate({ where: { tenantId }, _max: { sortOrder: true } });
  return db.productCategory.create({ data: { tenantId, name: n, sortOrder: (max._max.sortOrder ?? 0) + 1 } });
}
export const listCategories = async (tenantId: string, includeInactive = false) => (await inventoryReady()) ? db.productCategory.findMany({ where: { tenantId, ...(includeInactive ? {} : { isActive: true }) }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }) : [];
