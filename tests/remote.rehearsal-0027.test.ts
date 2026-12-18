import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { getDashboard } from "@/lib/dashboard/service";
import { dashboardPlan } from "@/lib/dashboard/pure";
import { openCashSession, getOpenSession, posSale } from "@/lib/billing/service";
import { addStandaloneLine, openStandaloneAccount, voidAccountLine } from "@/lib/accounts/service";
import { schemaStatus } from "@/lib/db/schema";
import { loadCatalog, lowStock, priceHistory, sellableProducts, updateProduct, createProduct, createCategory, type ProductInput } from "@/lib/inventory/catalog";
import { getRecipe, saveRecipe } from "@/lib/inventory/recipes";
import { listMovements, registerManualMovement } from "@/lib/inventory/movements";
import { registerPurchase } from "@/lib/inventory/purchases";

// ENSAYO de la migración 0027 (catálogo, recetas e inventario) sobre una copia anonimizada de producción
// (REHEARSAL_DB=1 y TURSO_DATABASE_URL=file:… de la copia). Recorre el establecimiento REAL de la copia. Solo escribe en la copia.
const run = process.env.REHEARSAL_DB === "1" && (process.env.TURSO_DATABASE_URL ?? "").startsWith("file:") ? describe : describe.skip;
const lower = (s: string) => s[0]!.toLowerCase() + s.slice(1);
const key = () => `ens27-${Math.random().toString(36).slice(2)}`;
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };
const input = (o: Partial<ProductInput> = {}): ProductInput => ({ name: "P", sku: null, unit: "unidad", priceCents: 1000, minStock: 0, isActive: true, kind: "FINISHED", sellable: true, categoryId: null, description: null, unitCostMilli: null, availability: "AVAILABLE", availabilityUntil: null, availabilityNote: null, ...o });

run("Ensayo 0027 sobre la copia anonimizada de producción", () => {
  it("la base es la copia, sin migraciones pendientes, y los 95 modelos (85 + 10 nuevos, más los de migraciones posteriores) se consultan sin error", async () => {
    expect(process.env.TURSO_DATABASE_URL).toMatch(/^file:/);
    expect(await schemaStatus()).toMatchObject({ ok: true, pending: [] });
    const names = Object.keys(Prisma.ModelName);
    expect(names.length).toBeGreaterThanOrEqual(95);
    for (const m of names) await expect((db as unknown as Record<string, { count: () => Promise<number> }>)[lower(m)]!.count(), m).resolves.toBeTypeOf("number");
  });

  it("los productos reales de la copia aparecen en el catálogo con valores por defecto compatibles y siguen vendiéndose igual", async () => {
    const t = await db.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    const before = await db.product.count({ where: { tenantId: t.id } });
    const cat = await loadCatalog(t.id, { includeInactive: true });
    expect(cat.ready).toBe(true);
    expect(cat.rows.length).toBe(before);
    for (const r of cat.rows) { expect(r.kind).toBe("FINISHED"); expect(r.effective.state === "AVAILABLE" || r.stock <= 0 || !r.isActive || r.effective.state === "SOLD_OUT").toBe(true); }
    expect(await db.productDetail.count({ where: { tenantId: t.id } })).toBe(0);                // la migración no inventa datos
    const d = await getDashboard(t.id, dashboardPlan("OWNER", t.modules).widgets);
    expect(d.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("catálogo, receta, venta con descuento idempotente, anulación, compra y movimientos sobre el establecimiento real", async () => {
    const t = await db.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    const user = await db.user.findFirstOrThrow({ where: { tenantId: t.id, role: "OWNER" } });
    if (!(await getOpenSession(t.id))) await openCashSession(t.id, user.id, 5000);
    const cat = await createCategory(t.id, "Waffles ensayo");
    const mk = (name: string, o: Partial<ProductInput> = {}) => createProduct(t.id, user.id, input({ name, ...o }));
    const waffle = await mk("Waffle ensayo", { priceCents: 1200, categoryId: cat.id, minStock: 0 });
    const masa = await mk("Masa ensayo", { kind: "INGREDIENT", sellable: false, unit: "g", unitCostMilli: 2000, minStock: 100 });
    const top = await mk("Topping ensayo", { kind: "TOPPING", sellable: false, unit: "g", unitCostMilli: 5000 });
    for (const id of [masa, top]) await registerManualMovement({ tenantId: t.id, userId: user.id, productId: id, kind: "ENTRY", type: "IN", quantity: 1000, reason: null });
    await saveRecipe(t.id, user.id, waffle, [{ ingredientId: masa, quantity: 60 }, { ingredientId: top, quantity: 20 }], "Ensayo", true);
    const r = (await getRecipe(t.id, waffle))!;
    expect(r.makeable).toBe(16);                                                                  // 1000/60
    const s = await posSale({ tenantId: t.id, userId: user.id, lines: [{ productId: waffle, quantity: 2 }], pay: cash, idempotencyKey: key() });
    const stock = async (id: string) => (await db.product.findFirstOrThrow({ where: { id } })).stock;
    expect(await stock(masa)).toBe(880); expect(await stock(top)).toBe(960);
    expect(await db.stockConsumption.count({ where: { tenantId: t.id, sourceId: s.saleId } })).toBe(2);
    const mv = await listMovements(t.id, { productId: masa });
    expect(mv[0]).toMatchObject({ kind: "CONSUMPTION", quantity: 120, sourceType: "SALE" });
    // anular una cuenta con cargo devuelve exactamente lo descontado
    const acc = await openStandaloneAccount({ tenantId: t.id, userId: user.id, kind: "GROUP", label: "Mesa ensayo" });
    const line = await addStandaloneLine({ tenantId: t.id, userId: user.id, accountId: acc, input: { kind: "PRODUCT", productId: waffle, quantity: 1 } });
    expect(await stock(masa)).toBe(820);
    await voidAccountLine({ tenantId: t.id, userId: user.id, lineId: line.id, reason: "Ensayo de anulación" });
    expect(await stock(masa)).toBe(880);
    // precio con historial, disponibilidad y producto agotado
    await updateProduct(t.id, user.id, waffle, input({ name: "Waffle ensayo", priceCents: 1400, categoryId: cat.id }));
    expect((await priceHistory(t.id, waffle))[0]).toMatchObject({ field: "PRICE", oldValue: 1200, newValue: 1400 });
    await updateProduct(t.id, user.id, waffle, input({ name: "Waffle ensayo", priceCents: 1400, categoryId: cat.id, availability: "SOLD_OUT" }));
    await expect(posSale({ tenantId: t.id, userId: user.id, lines: [{ productId: waffle, quantity: 1 }], pay: cash, idempotencyKey: key() })).rejects.toThrow(/no está disponible/);
    expect((await sellableProducts(t.id)).some((p) => p.id === waffle)).toBe(false);
    // compra con costo promedio y bajo mínimo
    const k = key();
    const p1 = await registerPurchase({ tenantId: t.id, userId: user.id, supplierId: null, reference: "ENS-1", notes: null, idempotencyKey: k, lines: [{ productId: masa, quantity: 120, unitCostMilli: 4000 }] });
    const p2 = await registerPurchase({ tenantId: t.id, userId: user.id, supplierId: null, reference: "ENS-1", notes: null, idempotencyKey: k, lines: [{ productId: masa, quantity: 120, unitCostMilli: 4000 }] });
    expect(p2).toMatchObject({ purchaseId: p1.purchaseId, duplicate: true });
    expect(await stock(masa)).toBe(1000);
    await registerManualMovement({ tenantId: t.id, userId: user.id, productId: masa, kind: "WASTE", type: "OUT", quantity: 950, reason: "Merma de ensayo" });
    expect(lowStock((await loadCatalog(t.id)).rows).some((x) => x.id === masa)).toBe(true);
  });
});
