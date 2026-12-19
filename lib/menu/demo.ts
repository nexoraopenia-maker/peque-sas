import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { BillingError, transact } from "@/lib/billing/service";
import { inventoryReady } from "@/lib/inventory/ledger";
import { audit } from "@/lib/audit";
import { menuReady, templatesReady } from "./service";
import { TEMPLATES_0032 } from "./presets";

/**
 * Carta de demostración (V2-6): crea platos armables de ejemplo con sus insumos y recetas para probar el configurador, el pedido por QR, la cocina y el inventario.
 * Los platos y las ilustraciones son DE EJEMPLO (no fotografías): el local los reemplaza por los suyos. No toca productos que ya existan con el mismo nombre.
 */
import { DISHES, INGREDIENTS, type Dish } from "./demo-data";
export { DISHES, INGREDIENTS };

/**
 * Crea los platos de ejemplo que falten (sin tocar los que ya existen) con sus insumos, recetas, grupos, opciones e incompatibilidades.
 * AGRUPADO: se calcula todo en memoria y se inserta con pocas sentencias (una por tabla) dentro de UNA transacción: antes eran ~670 consultas secuenciales (una por fila), que por red
 * (Turso) tardaban segundos o minutos; ahora son unas 20 y el resultado es TODO o NADA. Produce exactamente las mismas filas que la versión secuencial (lo demuestra una prueba).
 */
export async function seedDemoMenu(tenantId: string, userId: string): Promise<{ created: string[]; existing: string[]; skipped: string[] }> {
  if (!(await menuReady())) throw new BillingError("Falta aplicar la migración 0031 en la base de datos");
  if (!(await inventoryReady())) throw new Error("MIGRATION_PENDING");
  const newTemplates = await templatesReady();
  const prod = new Map((await db.product.findMany({ where: { tenantId }, select: { id: true, name: true } })).map((p) => [p.name, p.id]));
  const catIds = new Map((await db.productCategory.findMany({ where: { tenantId } })).map((c) => [c.name, c.id]));
  const created: string[] = [], existing: string[] = [], skipped: string[] = [];
  const todo: Dish[] = [];
  for (const d of DISHES) {
    if (prod.has(d.name)) { existing.push(d.name); continue; }
    if (TEMPLATES_0032.includes(d.template) && !newTemplates) { skipped.push(d.name); continue; }       // sin la migración 0032 no se pueden guardar malteadas, postres ni bebidas
    todo.push(d);
  }

  // ---- todo en memoria (ids propios; las filas dependientes los usan sin consultar)
  const productRows: { id: string; tenantId: string; name: string; sku: null; unit: string; priceCents: number; minStock: number; isActive: boolean; stock?: number }[] = [];
  const detailRows: { id: string; tenantId: string; productId: string; kind: string; sellable: boolean; categoryId: string | null; description: string | null; stockMode?: string; updatedById: string }[] = [];
  const priceRows: { tenantId: string; productId: string; field: string; oldValue: null; newValue: number; reason: string; changedById: string }[] = [];
  const addProduct = (name: string, o: { kind: "INGREDIENT" | "FINISHED"; sellable: boolean; priceCents: number; minStock: number; stock?: number; categoryId?: string | null; description?: string | null; recipe?: boolean }) => {
    const id = randomUUID(); prod.set(name, id);
    productRows.push({ id, tenantId, name, sku: null, unit: "unidad", priceCents: o.priceCents, minStock: o.minStock, isActive: true, ...(o.stock !== undefined ? { stock: o.stock } : {}) });
    detailRows.push({ id: randomUUID(), tenantId, productId: id, kind: o.kind, sellable: o.sellable, categoryId: o.categoryId ?? null, description: o.description ?? null, ...(o.recipe ? { stockMode: "RECIPE" } : {}), updatedById: userId });
    priceRows.push({ tenantId, productId: id, field: "PRICE", oldValue: null, newValue: o.priceCents, reason: "Alta del producto", changedById: userId });
    return id;
  };
  for (const n of INGREDIENTS) if (!prod.has(n)) addProduct(n, { kind: "INGREDIENT", sellable: false, priceCents: 0, minStock: 20, stock: 200 });       // existencias de ejemplo
  const catRows: { id: string; tenantId: string; name: string; sortOrder: number }[] = [];
  let sort = (await db.productCategory.aggregate({ where: { tenantId }, _max: { sortOrder: true } }))._max.sortOrder ?? 0;
  const ensureCat = (n: string) => { if (!catIds.has(n)) { const id = randomUUID(); catIds.set(n, id); catRows.push({ id, tenantId, name: n.trim(), sortOrder: ++sort }); } return catIds.get(n)!; };

  const recipeRows: { id: string; tenantId: string; productId: string; notes: string; isActive: boolean; updatedById: string }[] = [];
  const itemRows: { tenantId: string; recipeId: string; ingredientId: string; quantity: number }[] = [];
  const menuProductRows: { tenantId: string; productId: string; visible: boolean; featured: boolean; template: string; allowHalves: boolean }[] = [];
  const groupRows: { id: string; tenantId: string; productId: string; name: string; minSelect: number; maxSelect: number; allowHalves: boolean; sortOrder: number }[] = [];
  const optionRows: { id: string; tenantId: string; groupId: string; name: string; priceCents: number; includedQty: number; maxQty: number; isRequired: boolean; presetKey: string | null; consumeProductId: string | null; consumeQty: number; sortOrder: number }[] = [];
  const conflictRows: { tenantId: string; optionAId: string; optionBId: string }[] = [];
  for (const d of todo) {
    const id = addProduct(d.name, { kind: "FINISHED", sellable: true, priceCents: Math.round(d.price * 100), minStock: 0, categoryId: ensureCat(d.category), description: d.description, recipe: true });
    const recipeId = randomUUID();
    recipeRows.push({ id: recipeId, tenantId, productId: id, notes: "Receta base de ejemplo (el resto de insumos sale de las opciones elegidas)", isActive: true, updatedById: userId });
    itemRows.push({ tenantId, recipeId, ingredientId: prod.get(d.base)!, quantity: 1 });
    menuProductRows.push({ tenantId, productId: id, visible: true, featured: created.length === 0, template: d.template, allowHalves: !!d.halves });
    const optId = new Map<string, string>(); let gi = 0;
    for (const g of d.groups) {
      const groupId = randomUUID();
      groupRows.push({ id: groupId, tenantId, productId: id, name: g.name, minSelect: g.min, maxSelect: g.max, allowHalves: !!g.halves, sortOrder: ++gi });
      let oi = 0;
      for (const o of g.options) {
        const oid = randomUUID(); optId.set(`${g.name}/${o.name}`, oid);
        optionRows.push({ id: oid, tenantId, groupId, name: o.name, priceCents: Math.round((o.price ?? 0) * 100), includedQty: o.included ?? 0, maxQty: Math.max(o.max ?? 1, o.included ?? 0, 1), isRequired: !!o.required, presetKey: o.preset ?? null, consumeProductId: o.uses ? prod.get(o.uses) ?? null : null, consumeQty: 1, sortOrder: ++oi });
      }
    }
    for (const [a, b] of d.conflicts ?? []) { const x = optId.get(a), y = optId.get(b); if (x && y) { const [p, q] = x < y ? [x, y] : [y, x]; conflictRows.push({ tenantId, optionAId: p, optionBId: q }); } }
    created.push(d.name);
  }

  // ---- una transacción, una sentencia por tabla (todo o nada)
  await transact(async (tx) => {
    if (catRows.length) await tx.productCategory.createMany({ data: catRows });
    if (productRows.length) await tx.product.createMany({ data: productRows });
    if (detailRows.length) await tx.productDetail.createMany({ data: detailRows });
    if (priceRows.length) await tx.productPriceChange.createMany({ data: priceRows });
    if (recipeRows.length) { await tx.recipe.createMany({ data: recipeRows }); await tx.recipeItem.createMany({ data: itemRows }); }
    if (menuProductRows.length) await tx.menuProduct.createMany({ data: menuProductRows });
    if (groupRows.length) await tx.menuGroup.createMany({ data: groupRows });
    if (optionRows.length) await tx.menuOption.createMany({ data: optionRows });
    if (conflictRows.length) await tx.menuConflict.createMany({ data: conflictRows });
  });
  await audit({ tenantId, actorId: userId, action: "menu.demo.seed", entity: "MenuSettings", entityId: tenantId, metadata: { created: created.length } });
  return { created, existing, skipped };
}
