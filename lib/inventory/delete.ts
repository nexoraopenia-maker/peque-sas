import "server-only";
import { db } from "@/lib/db";
import { BillingError, retryBusy, type Tx } from "@/lib/billing/service";
import { audit } from "@/lib/audit";
import { getStorage } from "@/lib/storage";
import { keyBelongsTo } from "@/lib/storage/image";
import { HISTORY_MOVEMENT_KINDS, SAMPLE_CATEGORIES, blockedMessage, isSampleCatalogItem, settleDeletable, type Blocker } from "./delete-pure";

/**
 * Borrado DEFINITIVO de productos e insumos (V2-16). Siempre dentro del establecimiento (cada consulta filtra por `tenantId`) y en UNA transacción.
 * Solo se borra lo que no tiene historia (ver delete-pure.ts); lo demás se desactiva desde su ficha. Las tablas que apuntan a un producto no borran
 * en cascada (RESTRICT): aquí se borra en orden lo que es propio del producto (ficha, precios, receta, carta, áreas y movimientos manuales).
 */
const TX = { maxWait: 10_000, timeout: 60_000 } as const;
type Q = Pick<Tx, "saleItem" | "posOrderItem" | "posOrderItemOption" | "accountLine" | "accountLineOption" | "playgroundConsumption" | "stockConsumption" | "purchaseItem" | "reservationKitUse" | "stockMovement" | "stockMovementDetail" | "recipeItem" | "recipe" | "menuOption" | "menuGroup">;

/** Qué impide borrar cada producto de `ids`, considerando que TODO `ids` se borra a la vez (un insumo usado solo por platos que también se borran no queda bloqueado). */
export async function deletionBlockers(q: Q, tenantId: string, ids: string[], o: { together?: boolean } = { together: true }): Promise<Map<string, Blocker[]>> {
  const out = new Map<string, Blocker[]>(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  // together=false: cada producto se evalúa SOLO (para la fila del catálogo): cualquier receta u opción de carta de otro producto lo bloquea
  const inIds = { in: ids }, set = new Set(o.together === false ? [] : ids);
  const add = (id: string | null | undefined, b: Blocker) => { const l = id ? out.get(id) : undefined; if (l && !l.includes(b)) l.push(b); };
  const [sales, orders, orderOpts, lines, lineOpts, play, cons, purch, kits, moves, recipeUses, menuUses] = await Promise.all([
    q.saleItem.findMany({ where: { tenantId, productId: inIds }, select: { productId: true }, distinct: ["productId"] }),
    q.posOrderItem.findMany({ where: { tenantId, productId: inIds }, select: { productId: true }, distinct: ["productId"] }),
    q.posOrderItemOption.findMany({ where: { tenantId, consumeProductId: inIds }, select: { consumeProductId: true }, distinct: ["consumeProductId"] }),
    q.accountLine.findMany({ where: { tenantId, productId: inIds }, select: { productId: true }, distinct: ["productId"] }),
    q.accountLineOption.findMany({ where: { tenantId, productId: inIds }, select: { productId: true }, distinct: ["productId"] }),
    q.playgroundConsumption.findMany({ where: { tenantId, productId: inIds }, select: { productId: true }, distinct: ["productId"] }),
    q.stockConsumption.findMany({ where: { tenantId, OR: [{ productId: inIds }, { ingredientId: inIds }] }, select: { productId: true, ingredientId: true } }),
    q.purchaseItem.findMany({ where: { tenantId, productId: inIds }, select: { productId: true }, distinct: ["productId"] }),
    q.reservationKitUse.findMany({ where: { tenantId, productId: inIds }, select: { productId: true }, distinct: ["productId"] }),
    q.stockMovement.findMany({ where: { tenantId, productId: inIds }, select: { id: true, productId: true, type: true } }),
    q.recipeItem.findMany({ where: { tenantId, ingredientId: inIds }, select: { ingredientId: true, recipeId: true } }),
    q.menuOption.findMany({ where: { tenantId, consumeProductId: inIds }, select: { consumeProductId: true, groupId: true } }),
  ]);
  // movimientos que son historia: los que vienen de venta, consumo, compra o devolución, y las salidas antiguas sin detalle (ventas anteriores a la 0027)
  const kind = new Map((await q.stockMovementDetail.findMany({ where: { tenantId, movementId: { in: moves.map((m) => m.id) } }, select: { movementId: true, kind: true } })).map((d) => [d.movementId, d.kind]));
  const history = new Set<string>(HISTORY_MOVEMENT_KINDS);
  const recipeOwner = new Map((await q.recipe.findMany({ where: { tenantId, id: { in: [...new Set(recipeUses.map((r) => r.recipeId))] } }, select: { id: true, productId: true } })).map((r) => [r.id, r.productId]));
  const groupOwner = new Map((await q.menuGroup.findMany({ where: { tenantId, id: { in: [...new Set(menuUses.map((m) => m.groupId))] } }, select: { id: true, productId: true } })).map((g) => [g.id, g.productId]));
  for (const r of sales) add(r.productId, "SALES");
  for (const r of orders) add(r.productId, "ORDERS");
  for (const r of orderOpts) add(r.consumeProductId, "ORDERS");
  for (const r of lines) add(r.productId, "ACCOUNTS");
  for (const r of lineOpts) add(r.productId, "ACCOUNTS");
  for (const r of play) add(r.productId, "PLAYGROUND");
  for (const r of cons) { add(r.productId, "RECIPE_CONSUMPTION"); add(r.ingredientId, "RECIPE_CONSUMPTION"); }
  for (const r of purch) add(r.productId, "PURCHASES");
  for (const r of kits) add(r.productId, "KITS");
  for (const m of moves) { const k = kind.get(m.id); if (k ? history.has(k) : m.type === "OUT") add(m.productId, "MOVEMENTS"); }
  // recetas (activas o no) y opciones de carta de un producto que NO se borra
  for (const r of recipeUses) { const owner = recipeOwner.get(r.recipeId); if (!owner || !set.has(owner)) add(r.ingredientId, "RECIPE_OF"); }
  for (const m of menuUses) { const owner = groupOwner.get(m.groupId); if (!owner || !set.has(owner)) add(m.consumeProductId, "MENU_OF"); }
  return out;
}

/** Borra `ids` (ya comprobados: sin bloqueos) y lo que les pertenece. Devuelve nombres y claves de foto para limpiar el almacenamiento después. */
async function removeProducts(tx: Tx, tenantId: string, ids: string[]) {
  const ps = { in: ids };
  const found = await tx.product.findMany({ where: { tenantId, id: ps }, select: { id: true, name: true, sku: true } });
  if (found.length !== ids.length) throw new BillingError("Producto no encontrado");
  const image = new Map((await tx.productDetail.findMany({ where: { tenantId, productId: ps }, select: { productId: true, imageKey: true } })).map((d) => [d.productId, d.imageKey]));
  const products = found.map((p) => ({ ...p, imageKey: image.get(p.id) ?? null }));
  // carta: grupos y opciones del plato, opciones que consumen estos insumos (de platos que también se borran) e incompatibilidades
  const groups = (await tx.menuGroup.findMany({ where: { tenantId, productId: ps }, select: { id: true } })).map((g) => g.id);
  const options = (await tx.menuOption.findMany({ where: { tenantId, OR: [{ groupId: { in: groups } }, { consumeProductId: ps }] }, select: { id: true } })).map((o) => o.id);
  await tx.menuConflict.deleteMany({ where: { tenantId, OR: [{ optionAId: { in: options } }, { optionBId: { in: options } }] } });
  await tx.menuOption.deleteMany({ where: { tenantId, id: { in: options } } });
  await tx.menuGroup.deleteMany({ where: { tenantId, id: { in: groups } } });
  await tx.menuProduct.deleteMany({ where: { tenantId, productId: ps } });
  // recetas propias y renglones donde son ingrediente (solo de recetas de productos que también se borran: lo demás bloquea)
  const recipes = (await tx.recipe.findMany({ where: { tenantId, productId: ps }, select: { id: true } })).map((r) => r.id);
  await tx.recipeItem.deleteMany({ where: { tenantId, OR: [{ recipeId: { in: recipes } }, { ingredientId: ps }] } });
  await tx.recipe.deleteMany({ where: { tenantId, id: { in: recipes } } });
  // movimientos manuales (entradas, mermas, ajustes): los que son historia ya bloquearon
  const moves = (await tx.stockMovement.findMany({ where: { tenantId, productId: ps }, select: { id: true } })).map((m) => m.id);
  await tx.stockMovementDetail.deleteMany({ where: { tenantId, movementId: { in: moves } } });
  await tx.stockMovement.deleteMany({ where: { tenantId, id: { in: moves } } });
  await tx.productArea.deleteMany({ where: { tenantId, productId: ps } });
  await tx.productPriceChange.deleteMany({ where: { tenantId, productId: ps } });
  await tx.productDetail.deleteMany({ where: { tenantId, productId: ps } });
  const r = await tx.product.deleteMany({ where: { tenantId, id: ps } });
  if (r.count !== ids.length) throw new BillingError("No se pudo borrar: el catálogo cambió mientras tanto. Vuelve a intentarlo.");
  return products;
}

export async function dropImages(tenantId: string, keys: (string | null)[]) {
  const storage = getStorage();
  if (!storage) return;
  for (const k of keys) if (k && keyBelongsTo(tenantId, k)) await storage.delete(k).catch(() => undefined);
}

/** Borra UN producto del establecimiento. Si tiene historia, se niega con el motivo y la alternativa (desactivar). */
export async function deleteProduct(i: { tenantId: string; actorId: string; productId: string }): Promise<{ name: string }> {
  const removed = await retryBusy(() => db.$transaction(async (tx: Tx) => {
    const p = await tx.product.findFirst({ where: { id: i.productId, tenantId: i.tenantId }, select: { id: true, name: true } });
    if (!p) throw new BillingError("Producto no encontrado");
    const reasons = (await deletionBlockers(tx, i.tenantId, [p.id])).get(p.id) ?? [];
    if (reasons.length) throw new BillingError(blockedMessage(p.name, reasons));
    return removeProducts(tx, i.tenantId, [p.id]);
  }, TX));
  const p = removed[0]!;
  await audit({ tenantId: i.tenantId, actorId: i.actorId, action: "product.delete", entity: "Product", entityId: p.id, metadata: { name: p.name, sku: p.sku } });
  await dropImages(i.tenantId, removed.map((x) => x.imageKey));
  return { name: p.name };
}

export type SamplePreview = { deletable: { id: string; name: string }[]; kept: { id: string; name: string; reasons: Blocker[] }[] };

/** Qué se borraría al «Limpiar el catálogo de ejemplo» y qué se queda (con el motivo). No cambia nada. */
export async function previewSampleCatalog(tenantId: string, q: Tx | typeof db = db): Promise<SamplePreview> {
  const all = (await q.product.findMany({ where: { tenantId }, select: { id: true, name: true, sku: true } })).filter(isSampleCatalogItem);
  const name = new Map(all.map((p) => [p.id, p.name]));
  const { deletable, kept } = await settleDeletable(all.map((p) => p.id), (set) => deletionBlockers(q, tenantId, set));
  return { deletable: deletable.map((id) => ({ id, name: name.get(id)! })), kept: [...kept].map(([id, reasons]) => ({ id, name: name.get(id)!, reasons })) };
}

/**
 * Borra el catálogo de ejemplo (productos de la demo y la «Carta de ejemplo») que no tenga historia, y las categorías de ejemplo que queden vacías.
 * Se usa desde Inventario y al convertir una demo en cuenta real (con `tx`, dentro de la transacción de la conversión).
 */
export async function purgeSampleCatalogTx(tx: Tx, tenantId: string): Promise<{ deleted: number; kept: number; images: (string | null)[] }> {
  const prev = await previewSampleCatalog(tenantId, tx);
  const removed = prev.deletable.length ? await removeProducts(tx, tenantId, prev.deletable.map((p) => p.id)) : [];
  const cats = await tx.productCategory.findMany({ where: { tenantId, name: { in: SAMPLE_CATEGORIES } }, select: { id: true } });
  for (const c of cats) if ((await tx.productDetail.count({ where: { tenantId, categoryId: c.id } })) === 0) await tx.productCategory.deleteMany({ where: { tenantId, id: c.id } });
  return { deleted: removed.length, kept: prev.kept.length, images: removed.map((p) => p.imageKey) };
}

export async function purgeSampleCatalog(i: { tenantId: string; actorId: string }): Promise<{ deleted: number; kept: number }> {
  const r = await retryBusy(() => db.$transaction((tx: Tx) => purgeSampleCatalogTx(tx, i.tenantId), TX));
  await audit({ tenantId: i.tenantId, actorId: i.actorId, action: "inventory.sample.purge", entity: "Tenant", entityId: i.tenantId, metadata: { deleted: r.deleted, kept: r.kept } });
  await dropImages(i.tenantId, r.images);
  return { deleted: r.deleted, kept: r.kept };
}
