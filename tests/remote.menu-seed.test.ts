import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// El contador de peticiones HTTP se instala ANTES de importar la base: el cliente libsql guarda la referencia a `fetch` al crearse.
const net = vi.hoisted(() => { const c = { n: 0 }; const real = globalThis.fetch; globalThis.fetch = ((...a: Parameters<typeof fetch>) => { c.n++; return real(...a); }) as typeof fetch; return c; });
import { db } from "@/lib/db";
import { seedDemoMenu } from "@/lib/menu/demo";
import { seedDemoMenuSequential } from "./support/demo-legacy";

// «Carta de ejemplo» agrupada: debe producir EXACTAMENTE los mismos datos que la versión anterior (una consulta por fila) con muchísimas menos peticiones y todo-o-nada.
// La comparación normaliza los ids por claves naturales (nombre del producto, grupo, opción).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__seed_${Date.now()}`;
let planId = "", A = "", B = "", C = "", uA = "", uB = "", uC = "";
const REMOTE = /^(https?|wss?|libsql):/i.test(process.env.TURSO_DATABASE_URL ?? "");
async function counting<T>(fn: () => Promise<T>): Promise<{ v: T; requests: number | null; ms: number }> {
  const start = net.n, t0 = performance.now(); const v = await fn();
  return { v, requests: REMOTE ? net.n - start : null, ms: Math.round(performance.now() - t0) };
}
/** Todo lo que crea la carta de ejemplo, con ids sustituidos por claves naturales y sin fechas */
async function snapshot(tenantId: string, actor: string) {
  const who = (id: string | null) => (id === actor ? "ACTOR" : id);
  const products = await db.product.findMany({ where: { tenantId }, orderBy: { name: "asc" } });
  const pname = new Map(products.map((p) => [p.id, p.name]));
  const details = await db.productDetail.findMany({ where: { tenantId } });
  const cats = await db.productCategory.findMany({ where: { tenantId }, orderBy: { sortOrder: "asc" } });
  const cname = new Map(cats.map((c) => [c.id, c.name]));
  const prices = await db.productPriceChange.findMany({ where: { tenantId } });
  const recipes = await db.recipe.findMany({ where: { tenantId } });
  const rname = new Map(recipes.map((r) => [r.id, pname.get(r.productId)]));
  const items = await db.recipeItem.findMany({ where: { tenantId } });
  const mps = await db.menuProduct.findMany({ where: { tenantId } });
  const groups = await db.menuGroup.findMany({ where: { tenantId } });
  const gname = new Map(groups.map((g) => [g.id, `${pname.get(g.productId)}/${g.name}`]));
  const options = await db.menuOption.findMany({ where: { tenantId } });
  const oname = new Map(options.map((o) => [o.id, `${gname.get(o.groupId)}/${o.name}`]));
  const conflicts = await db.menuConflict.findMany({ where: { tenantId } });
  const sorted = <T,>(a: T[]) => [...a].sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
  return {
    products: products.map((p) => ({ name: p.name, sku: p.sku, unit: p.unit, priceCents: p.priceCents, stock: p.stock, minStock: p.minStock, isActive: p.isActive })),
    details: sorted(details.map((d) => ({ p: pname.get(d.productId), kind: d.kind, sellable: d.sellable, cat: d.categoryId ? cname.get(d.categoryId) : null, description: d.description, unitCostMilli: d.unitCostMilli, availability: d.availability, stockMode: d.stockMode, by: who(d.updatedById) }))),
    categories: cats.map((c) => ({ name: c.name, sortOrder: c.sortOrder, isActive: c.isActive })),
    prices: sorted(prices.map((x) => ({ p: pname.get(x.productId), field: x.field, oldValue: x.oldValue, newValue: x.newValue, reason: x.reason, by: who(x.changedById) }))),
    recipes: sorted(recipes.map((r) => ({ p: pname.get(r.productId), notes: r.notes, isActive: r.isActive, by: who(r.updatedById) }))),
    items: sorted(items.map((i) => ({ recipe: rname.get(i.recipeId), ingredient: pname.get(i.ingredientId), quantity: i.quantity }))),
    menuProducts: sorted(mps.map((m) => ({ p: pname.get(m.productId), visible: m.visible, featured: m.featured, template: m.template, allowHalves: m.allowHalves, promoLabel: m.promoLabel, promoPriceCents: m.promoPriceCents, sortOrder: m.sortOrder }))),
    groups: sorted(groups.map((g) => ({ g: gname.get(g.id), min: g.minSelect, max: g.maxSelect, halves: g.allowHalves, sortOrder: g.sortOrder }))),
    options: sorted(options.map((o) => ({ o: oname.get(o.id), price: o.priceCents, included: o.includedQty, max: o.maxQty, required: o.isRequired, preset: o.presetKey, consumes: o.consumeProductId ? pname.get(o.consumeProductId) : null, qty: o.consumeQty, sortOrder: o.sortOrder }))),
    conflicts: sorted(conflicts.map((c) => ({ pair: [oname.get(c.optionAId), oname.get(c.optionBId)].sort(), ordered: c.optionAId < c.optionBId }))),     // el par se compara como conjunto: qué opción es «A» depende del valor de los ids
  };
}

run("Carta de ejemplo agrupada ⟷ versión secuencial (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    const mk = async (s: string) => { const t = await db.tenant.create({ data: { name: `${tag}-${s}`, businessType: "t", planId, modules: ["INVENTORY", "POS"] } }); const u = await db.user.create({ data: { email: `${tag}-${s}@example.test`, name: s, role: "OWNER", tenantId: t.id, passwordHash: "x" } }); return [t.id, u.id] as const; };
    [A, uA] = await mk("A"); [B, uB] = await mk("B"); [C, uC] = await mk("C");
  }, 120000);
  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B, C] } } };
    for (const m of ["menuConflict", "menuOption", "menuGroup", "menuProduct", "menuSettings", "recipeItem", "recipe", "productPriceChange", "productDetail", "productCategory", "stockMovement", "product", "auditLog"] as const) await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    await db.user.deleteMany({ where: { tenantId: { in: [A, B, C] } } }); await db.tenant.deleteMany({ where: { id: { in: [A, B, C] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("produce EXACTAMENTE las mismas filas que la versión secuencial (productos, fichas, categorías, historial de precios, recetas, carta, grupos, opciones e incompatibilidades)", async () => {
    const seq = await counting(() => seedDemoMenuSequential(A, uA));
    const bat = await counting(() => seedDemoMenu(B, uB));
    expect(bat.v).toEqual(seq.v);                                                                  // mismos platos creados / existentes / omitidos
    expect(bat.v.created.length).toBeGreaterThanOrEqual(5);
    const a = await snapshot(A, uA), b = await snapshot(B, uB);
    for (const k of Object.keys(a) as (keyof typeof a)[]) expect(b[k], k).toEqual(a[k]);
    // todo lo que hace falta para vender: platos con receta por insumos, opciones vinculadas a insumos y pares de incompatibilidad ordenados
    expect(b.conflicts.length).toBeGreaterThan(0); expect(b.conflicts.every((c) => c.ordered)).toBe(true);
    expect(b.options.some((o) => o.consumes)).toBe(true);
    if (REMOTE) {
      process.stderr.write(`[carta de ejemplo] peticiones HTTP: secuencial ${seq.requests} (${seq.ms} ms) → agrupada ${bat.requests} (${bat.ms} ms)\n`);
      expect(seq.requests!).toBeGreaterThan(300);
      expect(bat.requests!).toBeLessThan(60);                                                      // antes 669; límite holgado contra una regresión a «una consulta por fila»
    }
  }, 300000);

  it("es idempotente y reanudable: repetirla no crea nada nuevo; con un plato y una categoría ya existentes los respeta y reutiliza", async () => {
    const before = await snapshot(B, uB);
    const again = await seedDemoMenu(B, uB);
    expect(again.created).toEqual([]); expect(again.existing.length).toBeGreaterThanOrEqual(5);
    expect(await snapshot(B, uB)).toEqual(before);
    // establecimiento con una categoría y un plato propios con el mismo nombre que uno de ejemplo
    const cat = await db.productCategory.create({ data: { tenantId: C, name: "Hamburguesas", sortOrder: 7 } });
    const own = await db.product.create({ data: { tenantId: C, name: "Hamburguesa armable", priceCents: 999, unit: "unidad", isActive: true } });
    const r = await seedDemoMenu(C, uC);
    expect(r.existing).toContain("Hamburguesa armable"); expect(r.created).not.toContain("Hamburguesa armable");
    expect(await db.productCategory.count({ where: { tenantId: C, name: "Hamburguesas" } })).toBe(1);                      // no se duplica
    expect((await db.productCategory.findFirstOrThrow({ where: { tenantId: C, name: "Hamburguesas" } })).id).toBe(cat.id);
    expect((await db.product.findFirstOrThrow({ where: { id: own.id } })).priceCents).toBe(999);                            // no se toca el plato existente
    const newCats = await db.productCategory.findMany({ where: { tenantId: C, id: { not: cat.id } }, orderBy: { sortOrder: "asc" } });
    expect(newCats[0]!.sortOrder).toBe(8);                                                                                  // continúa tras el máximo existente (7)
    expect(await db.menuProduct.count({ where: { tenantId: C, productId: own.id } })).toBe(0);                              // el plato propio no se convierte en armable
  }, 300000);

  it("aislamiento: lo creado para un establecimiento no aparece en otro", async () => {
    expect(await db.menuOption.count({ where: { tenantId: A } })).toBeGreaterThan(0);
    const names = new Set((await db.product.findMany({ where: { tenantId: A }, select: { id: true } })).map((p) => p.id));
    for (const p of await db.product.findMany({ where: { tenantId: B }, select: { id: true } })) expect(names.has(p.id)).toBe(false);
  }, 120000);
});
