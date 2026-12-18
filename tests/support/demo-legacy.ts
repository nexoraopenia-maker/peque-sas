// Implementación ANTERIOR de la carta de ejemplo (una consulta por fila). Se conserva SOLO para que las pruebas demuestren que la versión agrupada produce exactamente los mismos datos.
import { db } from "@/lib/db";
import { createCategory, createProduct } from "@/lib/inventory/catalog";
import { saveRecipe } from "@/lib/inventory/recipes";
import { BillingError } from "@/lib/billing/service";
import { audit } from "@/lib/audit";
import { menuReady, templatesReady } from "@/lib/menu/service";
import { TEMPLATES_0032 } from "@/lib/menu/presets";
import { DISHES, INGREDIENTS } from "@/lib/menu/demo";

/** Crea los platos de ejemplo que falten (sin tocar los que ya existen) con sus insumos, recetas, grupos, opciones e incompatibilidades. */
export async function seedDemoMenuSequential(tenantId: string, userId: string): Promise<{ created: string[]; existing: string[]; skipped: string[] }> {
  if (!(await menuReady())) throw new BillingError("Falta aplicar la migración 0031 en la base de datos");
  const catIds = new Map<string, string>();
  for (const c of await db.productCategory.findMany({ where: { tenantId } })) catIds.set(c.name, c.id);
  const ensureCat = async (n: string) => { if (!catIds.has(n)) catIds.set(n, (await createCategory(tenantId, n)).id); return catIds.get(n)!; };
  const prod = new Map((await db.product.findMany({ where: { tenantId }, select: { id: true, name: true } })).map((p) => [p.name, p.id]));
  const input = (name: string, extra: object) => ({ name, sku: null, unit: "unidad", priceCents: 0, minStock: 0, isActive: true, kind: "INGREDIENT" as const, sellable: false, categoryId: null, description: null, unitCostMilli: null, availability: "AVAILABLE" as const, availabilityUntil: null, availabilityNote: null, ...extra });
  for (const n of INGREDIENTS) if (!prod.has(n)) {
    const id = await createProduct(tenantId, userId, input(n, { minStock: 20 }));
    await db.product.updateMany({ where: { id, tenantId }, data: { stock: 200 } });         // existencias de ejemplo
    prod.set(n, id);
  }
  const created: string[] = [], existing: string[] = [], skipped: string[] = [];
  const newTemplates = await templatesReady();
  for (const d of DISHES) {
    if (prod.has(d.name)) { existing.push(d.name); continue; }
    if (TEMPLATES_0032.includes(d.template) && !newTemplates) { skipped.push(d.name); continue; }       // sin la migración 0032 no se pueden guardar malteadas, postres ni bebidas
    const id = await createProduct(tenantId, userId, input(d.name, { kind: "FINISHED", sellable: true, priceCents: Math.round(d.price * 100), categoryId: await ensureCat(d.category), description: d.description }));
    prod.set(d.name, id);
    await saveRecipe(tenantId, userId, id, [{ ingredientId: prod.get(d.base)!, quantity: 1 }], "Receta base de ejemplo (el resto de insumos sale de las opciones elegidas)", true);
    await db.menuProduct.create({ data: { tenantId, productId: id, visible: true, featured: created.length === 0, template: d.template, allowHalves: !!d.halves } });
    const optId = new Map<string, string>();
    let gi = 0;
    for (const g of d.groups) {
      const gr = await db.menuGroup.create({ data: { tenantId, productId: id, name: g.name, minSelect: g.min, maxSelect: g.max, allowHalves: !!g.halves, sortOrder: ++gi } });
      let oi = 0;
      for (const o of g.options) {
        const used = o.uses ? prod.get(o.uses) ?? null : null;
        const op = await db.menuOption.create({ data: { tenantId, groupId: gr.id, name: o.name, priceCents: Math.round((o.price ?? 0) * 100), includedQty: o.included ?? 0, maxQty: Math.max(o.max ?? 1, o.included ?? 0, 1), isRequired: !!o.required, presetKey: o.preset ?? null, consumeProductId: used, consumeQty: 1, sortOrder: ++oi } });
        optId.set(`${g.name}/${o.name}`, op.id);
      }
    }
    for (const [a, b] of d.conflicts ?? []) { const x = optId.get(a), y = optId.get(b); if (x && y) { const [p, q] = x < y ? [x, y] : [y, x]; await db.menuConflict.create({ data: { tenantId, optionAId: p, optionBId: q } }); } }
    created.push(d.name);
  }
  await audit({ tenantId, actorId: userId, action: "menu.demo.seed", entity: "MenuSettings", entityId: tenantId, metadata: { created: created.length } });
  return { created, existing, skipped };
}
