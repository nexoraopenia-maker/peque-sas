import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectDbRejection } from "./support/db-errors";
import { db } from "@/lib/db";
import { openCashSession, posSale } from "@/lib/billing/service";
import { addStandaloneLine, openStandaloneAccount, voidAccountLine } from "@/lib/accounts/service";
import { loadCatalog, lowStock, priceHistory, sellableProducts, updateProduct, createProduct, createCategory, type ProductInput } from "@/lib/inventory/catalog";
import { getRecipe, saveRecipe, deactivateRecipe } from "@/lib/inventory/recipes";
import { registerManualMovement, listMovements } from "@/lib/inventory/movements";
import { registerPurchase } from "@/lib/inventory/purchases";
import { takeStock } from "@/lib/inventory/take";
import { transact } from "@/lib/billing/service";

// V2-2: catálogo, recetas e inventario (descuento por receta idempotente, disponibilidad, precios, compras, movimientos), contra la base de pruebas.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__inv_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "";
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };
const key = () => `${tag}-${Math.random().toString(36).slice(2)}`;
const stock = async (id: string) => (await db.product.findFirstOrThrow({ where: { id } })).stock;
const mk = (t: string, name: string, o: { stock?: number; price?: number; unit?: string; min?: number } = {}) => db.product.create({ data: { tenantId: t, name, stock: o.stock ?? 0, priceCents: o.price ?? 0, unit: o.unit ?? "unidad", minStock: o.min ?? 0 } });
const input = (o: Partial<ProductInput> = {}): ProductInput => ({ name: `P-${Math.random().toString(36).slice(2, 6)}`, sku: null, unit: "unidad", priceCents: 1000, minStock: 0, isActive: true, kind: "FINISHED", sellable: true, categoryId: null, description: null, unitCostMilli: null, availability: "AVAILABLE", availabilityUntil: null, availabilityNote: null, ...o });
const sale = (t: string, u: string, productId: string, quantity = 1) => posSale({ tenantId: t, userId: u, lines: [{ productId, quantity }], pay: cash, idempotencyKey: key() });

/** Waffle = 1 base + 60 g de masa + 20 g de topping + 1 envase; se vende a S/ 12. */
async function mkWaffle(t: string, u: string, stocks = { base: 100, masa: 6000, topping: 2000, envase: 100 }) {
  const waffle = await mk(t, "Waffle", { price: 1200 });
  const base = await mk(t, "Base de waffle", { stock: stocks.base }), masa = await mk(t, "Masa", { stock: stocks.masa, unit: "g" }), top = await mk(t, "Topping chocolate", { stock: stocks.topping, unit: "g" }), env = await mk(t, "Envase", { stock: stocks.envase });
  await saveRecipe(t, u, waffle.id, [{ ingredientId: base.id, quantity: 1 }, { ingredientId: masa.id, quantity: 60 }, { ingredientId: top.id, quantity: 20 }, { ingredientId: env.id, quantity: 1 }], "Ficha técnica de prueba", true);
  return { waffle, base, masa, top, env, all: [base, masa, top, env] };
}

run("V2-2: catálogo, recetas e inventario (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["PLAYGROUND", "INVENTORY", "RESERVATIONS"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["PLAYGROUND", "INVENTORY"] } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Ana Inventario", role: "ADMIN", tenantId: A, passwordHash: "x" } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "b", role: "ADMIN", tenantId: B, passwordHash: "x" } })).id;
    await openCashSession(A, uA, 5000); await openCashSession(B, uB, 5000);
  }, 120000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["stockConsumption", "stockMovementDetail", "purchaseItem", "purchase", "supplier", "recipeItem", "recipe", "productPriceChange", "productDetail", "productCategory", "accountLine", "account", "saleRefund", "cashMovement", "salePayment", "saleArea", "saleItem", "sale", "stockMovement", "product", "cashRegisterSession", "auditLog"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.user.deleteMany({ where: { tenantId: { in: [A, B] } } });
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("una venta descuenta los ingredientes de la receta (no el stock propio) y deja movimientos de consumo con su origen", async () => {
    const w = await mkWaffle(A, uA);
    const s = await sale(A, uA, w.waffle.id, 3);
    expect(await stock(w.base.id)).toBe(97); expect(await stock(w.masa.id)).toBe(6000 - 180); expect(await stock(w.top.id)).toBe(2000 - 60); expect(await stock(w.env.id)).toBe(97);
    expect(await stock(w.waffle.id)).toBe(0);                                                            // el producto vendido no tiene stock propio
    const mv = await listMovements(A, { productId: w.masa.id });
    expect(mv[0]).toMatchObject({ kind: "CONSUMPTION", type: "OUT", quantity: 180, stockAfter: 5820, by: "Ana Inventario", sourceType: "SALE" });
    expect(await db.stockConsumption.count({ where: { tenantId: A, sourceId: s.saleId } })).toBe(4);
    expect((await getRecipe(A, w.waffle.id))!.makeable).toBe(Math.min(97, 97, Math.floor(5820 / 60), Math.floor(1940 / 20), 97));   // 97
  }, 120000);

  it("el mismo origen NUNCA descuenta dos veces: repetir el descuento (reintento) no cambia nada", async () => {
    const w = await mkWaffle(A, uA);
    await transact((tx) => takeStock(tx, A, uA, w.waffle.id, 2, "Venta X", { type: "SALE", id: "venta-1" }));
    const after = await Promise.all(w.all.map((p) => stock(p.id)));
    await transact((tx) => takeStock(tx, A, uA, w.waffle.id, 2, "Venta X (reintento)", { type: "SALE", id: "venta-1" }));
    await Promise.all([1, 2, 3].map(() => transact((tx) => takeStock(tx, A, uA, w.waffle.id, 2, "Venta X (carrera)", { type: "SALE", id: "venta-1" })).catch(() => undefined)));
    expect(await Promise.all(w.all.map((p) => stock(p.id)))).toEqual(after);
    expect(await db.stockConsumption.count({ where: { tenantId: A, sourceId: "venta-1" } })).toBe(4);
    // otra venta distinta sí descuenta
    await transact((tx) => takeStock(tx, A, uA, w.waffle.id, 1, "Venta Y", { type: "SALE", id: "venta-2" }));
    expect(await stock(w.masa.id)).toBe(6000 - 120 - 60);
    // sin origen no se puede descontar por receta (no habría forma de garantizar una sola vez ni de devolver)
    await expect(transact((tx) => takeStock(tx, A, uA, w.waffle.id, 1, "sin origen"))).rejects.toThrow(/necesita su origen/);
  }, 120000);

  it("todo o nada: si falta UN ingrediente la venta falla, nombra cuál y ningún otro se descuenta", async () => {
    const w = await mkWaffle(A, uA, { base: 100, masa: 6000, topping: 50, envase: 100 });                // el topping alcanza para 2 waffles
    await expect(sale(A, uA, w.waffle.id, 3)).rejects.toThrow(/No alcanza «Topping chocolate» para «Waffle» \(hay 50 g, se necesitan 60\)/);
    expect(await Promise.all(w.all.map((p) => stock(p.id)))).toEqual([100, 6000, 50, 100]);
    expect(await db.sale.count({ where: { tenantId: A, items: { some: { productId: w.waffle.id } } } })).toBe(0);
    expect(await db.stockConsumption.count({ where: { tenantId: A, productId: w.waffle.id } })).toBe(0);
    await sale(A, uA, w.waffle.id, 2);
    expect(await stock(w.top.id)).toBe(10);
  }, 120000);

  it("ventas simultáneas con insumos para exactamente 5 porciones: se venden 5 y ningún stock queda negativo", async () => {
    const w = await mkWaffle(A, uA, { base: 100, masa: 300, topping: 2000, envase: 100 });                // 300 g de masa = 5 waffles
    const rs = await Promise.allSettled(Array.from({ length: 10 }, () => sale(A, uA, w.waffle.id, 1)));
    expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    expect(await stock(w.masa.id)).toBe(0);
    expect(await Promise.all(w.all.map(async (p) => (await stock(p.id)) >= 0))).toEqual([true, true, true, true]);
    expect(await db.stockConsumption.count({ where: { tenantId: A, productId: w.waffle.id, ingredientId: w.masa.id } })).toBe(5);
  }, 120000);

  it("anular un cargo devuelve exactamente lo descontado (aunque la receta haya cambiado) y solo una vez", async () => {
    const w = await mkWaffle(A, uA);
    const acc = await openStandaloneAccount({ tenantId: A, userId: uA, kind: "GROUP", label: "Mesa recetas" });
    const line = await addStandaloneLine({ tenantId: A, userId: uA, accountId: acc, input: { kind: "PRODUCT", productId: w.waffle.id, quantity: 2 } });
    expect(await stock(w.masa.id)).toBe(6000 - 120);
    // la receta cambia DESPUÉS de la venta: la devolución usa lo que realmente se descontó
    await saveRecipe(A, uA, w.waffle.id, [{ ingredientId: w.masa.id, quantity: 100 }], null, true);
    await voidAccountLine({ tenantId: A, userId: uA, lineId: line.id, reason: "El cliente cambió de idea" });
    expect(await Promise.all(w.all.map((p) => stock(p.id)))).toEqual([100, 6000, 2000, 100]);
    const mv = await listMovements(A, { productId: w.masa.id });
    expect(mv[0]).toMatchObject({ kind: "RETURN", type: "IN", quantity: 120 });
    await expect(voidAccountLine({ tenantId: A, userId: uA, lineId: line.id, reason: "otra vez" })).rejects.toThrow(/ya estaba anulado/);
    expect(await stock(w.masa.id)).toBe(6000);
    expect(await db.stockConsumption.count({ where: { tenantId: A, productId: w.waffle.id, reversedAt: { not: null } } })).toBe(4);
  }, 120000);

  it("disponibilidad: agotado, oculto y próximamente impiden vender; vencida la fecha «hasta» se vende; un insumo no se vende", async () => {
    const p = await mk(A, "Helado vainilla", { stock: 50, price: 800 });
    const set = (o: Partial<ProductInput>) => updateProduct(A, uA, p.id, input({ name: "Helado vainilla", priceCents: 800, ...o }));
    await set({ availability: "SOLD_OUT" });
    await expect(sale(A, uA, p.id)).rejects.toThrow(/no está disponible \(agotado\)/);
    await set({ availability: "HIDDEN", availabilityUntil: new Date(Date.now() + 86400000) });
    await expect(sale(A, uA, p.id)).rejects.toThrow(/oculto temporalmente/);
    await set({ availability: "COMING_SOON" });
    await expect(sale(A, uA, p.id)).rejects.toThrow(/próximamente/);
    expect((await sellableProducts(A)).some((x) => x.id === p.id)).toBe(false);
    await set({ availability: "SOLD_OUT", availabilityUntil: new Date(Date.now() - 1000) });             // la restricción temporal ya venció
    await sale(A, uA, p.id);
    expect((await sellableProducts(A)).some((x) => x.id === p.id)).toBe(true);
    expect(await stock(p.id)).toBe(49);
    const ing = await mk(A, "Harina", { stock: 100 });
    await updateProduct(A, uA, ing.id, input({ name: "Harina", kind: "INGREDIENT", sellable: false }));
    await expect(sale(A, uA, ing.id)).rejects.toThrow(/es un insumo y no se vende/);
    // el historial del producto sigue intacto: nunca se borra, solo cambia su estado
    expect(await db.product.count({ where: { id: p.id } })).toBe(1);
  }, 120000);

  it("agotado automático: un producto por receta sin insumos suficientes aparece como agotado y vuelve al reponer", async () => {
    const w = await mkWaffle(A, uA, { base: 100, masa: 50, topping: 2000, envase: 100 });                // 50 g < 60 g por waffle
    let row = (await loadCatalog(A)).rows.find((r) => r.id === w.waffle.id)!;
    expect(row.effective).toMatchObject({ state: "SOLD_OUT", auto: true }); expect(row.makeable).toBe(0);
    expect((await sellableProducts(A)).some((x) => x.id === w.waffle.id)).toBe(false);
    await registerManualMovement({ tenantId: A, userId: uA, productId: w.masa.id, kind: "ENTRY", type: "IN", quantity: 600, reason: null });
    row = (await loadCatalog(A)).rows.find((r) => r.id === w.waffle.id)!;
    expect(row.effective.state).toBe("AVAILABLE"); expect(row.makeable).toBe(10);
    expect(row.stockMode).toBe("RECIPE"); expect(row.hasRecipe).toBe(true);
  }, 120000);

  it("precios y costos: el cambio queda en un historial inmutable con quién y por qué, y rige desde ya", async () => {
    const id = await createProduct(A, uA, input({ name: "Café americano", priceCents: 700, unitCostMilli: 150000 }));
    const r = await updateProduct(A, uA, id, input({ name: "Café americano", priceCents: 850, unitCostMilli: 160000, reason: "Subió el costo del grano" }));
    expect(r).toEqual({ priceChanged: true, costChanged: true });
    expect((await db.product.findFirstOrThrow({ where: { id } })).priceCents).toBe(850);
    const h = await priceHistory(A, id);
    expect(h.map((x) => [x.field, x.oldValue, x.newValue, x.by, x.reason])).toEqual(expect.arrayContaining([["PRICE", 700, 850, "Ana Inventario", "Subió el costo del grano"], ["COST", 150000, 160000, "Ana Inventario", "Subió el costo del grano"], ["PRICE", null, 700, "Ana Inventario", "Alta del producto"]]));
    const row = (await loadCatalog(A)).rows.find((x) => x.id === id)!;
    expect(row).toMatchObject({ priceCents: 850, unitCostMilli: 160000, costCents: 160 }); expect(row.margin).toEqual({ marginCents: 690, marginPercent: 81.2 });
    expect((await updateProduct(A, uA, id, input({ name: "Café americano", priceCents: 850, unitCostMilli: 160000 })))).toEqual({ priceChanged: false, costChanged: false });
    await expectDbRejection(db.$executeRaw`UPDATE "ProductPriceChange" SET "newValue" = 1 WHERE "productId" = ${id}`, /no se edita/);
    // la venta usa el precio nuevo; lo ya vendido conserva el suyo
    await db.product.update({ where: { id }, data: { stock: 5 } });
    const s = await sale(A, uA, id);
    expect(s.totalCents).toBe(850);
  }, 120000);

  it("el costo de un producto por receta sale de sus ingredientes (milésimas de céntimo) y se recalcula al cambiar un costo", async () => {
    const w = await mkWaffle(A, uA);
    await updateProduct(A, uA, w.base.id, input({ name: "Base de waffle", unitCostMilli: 80000, kind: "INGREDIENT", sellable: false }));
    await updateProduct(A, uA, w.masa.id, input({ name: "Masa", unit: "g", unitCostMilli: 500, kind: "INGREDIENT", sellable: false }));
    await updateProduct(A, uA, w.top.id, input({ name: "Topping chocolate", unit: "g", unitCostMilli: 3000, kind: "INGREDIENT", sellable: false }));
    let row = (await loadCatalog(A)).rows.find((r) => r.id === w.waffle.id)!;
    expect(row.costFromRecipe).toBe(false); expect(row.costCents).toBeNull();                          // al envase le falta el costo: el total sería parcial y no se presenta como completo
    await updateProduct(A, uA, w.env.id, input({ name: "Envase", unitCostMilli: 10000, kind: "PACKAGING", sellable: false }));
    row = (await loadCatalog(A)).rows.find((r) => r.id === w.waffle.id)!;
    expect(row).toMatchObject({ costFromRecipe: true, unitCostMilli: 80000 + 60 * 500 + 20 * 3000 + 10000, costCents: 180 });
    expect(row.margin).toEqual({ marginCents: 1020, marginPercent: 85 });
    const rec = await getRecipe(A, w.waffle.id);
    expect(rec).toMatchObject({ costCents: 180, complete: true }); expect(rec!.lines.find((l) => l.name === "Masa")!.lineCostCents).toBe(30);
  }, 120000);

  it("compras: entran al stock con tipo «Compra», actualizan el costo promedio ponderado y no se duplican", async () => {
    const sup = await db.supplier.create({ data: { tenantId: A, name: "Distribuidora Sur" } });
    const p = await mk(A, "Leche", { stock: 10, unit: "L" });
    await updateProduct(A, uA, p.id, input({ name: "Leche", unit: "L", unitCostMilli: 100000, kind: "INGREDIENT", sellable: false }));
    const k = key();
    const r1 = await registerPurchase({ tenantId: A, userId: uA, supplierId: sup.id, reference: "F001-123", notes: null, idempotencyKey: k, lines: [{ productId: p.id, quantity: 30, unitCostMilli: 200000 }] });
    expect(r1).toMatchObject({ duplicate: false, totalCents: 6000 });
    expect(await stock(p.id)).toBe(40);
    expect((await db.productDetail.findFirstOrThrow({ where: { productId: p.id } })).unitCostMilli).toBe(175000);          // (10·1,00 + 30·2,00) / 40 = 1,75
    const mv = (await listMovements(A, { productId: p.id, kind: "PURCHASE" }))[0]!;
    expect(mv).toMatchObject({ kind: "PURCHASE", type: "IN", quantity: 30, stockAfter: 40 });
    // el mismo envío (doble clic o reintento, incluso simultáneo) no vuelve a entrar
    const rs = await Promise.all([1, 2, 3].map(() => registerPurchase({ tenantId: A, userId: uA, supplierId: sup.id, reference: "F001-123", notes: null, idempotencyKey: k, lines: [{ productId: p.id, quantity: 30, unitCostMilli: 200000 }] })));
    expect(rs.every((r) => r.duplicate && r.purchaseId === r1.purchaseId)).toBe(true);
    expect(await stock(p.id)).toBe(40);
    // todo o nada: un producto de otro establecimiento anula la compra completa
    const foreign = await mk(B, "Ajeno", { stock: 1 });
    await expect(registerPurchase({ tenantId: A, userId: uA, supplierId: null, reference: null, notes: null, idempotencyKey: key(), lines: [{ productId: p.id, quantity: 5, unitCostMilli: 1000 }, { productId: foreign.id, quantity: 5, unitCostMilli: 1000 }] })).rejects.toThrow(/no existe en este establecimiento/);
    expect(await stock(p.id)).toBe(40);
    await expect(registerPurchase({ tenantId: A, userId: uA, supplierId: sup.id, reference: null, notes: null, idempotencyKey: key(), lines: [{ productId: p.id, quantity: 0, unitCostMilli: 1 }] })).rejects.toThrow(/no válidos/);
    await expectDbRejection(db.$executeRaw`UPDATE "Purchase" SET "totalCents" = 1 WHERE "tenantId" = ${A}`, /no se edita/);
    await expectDbRejection(db.$executeRaw`UPDATE "PurchaseItem" SET "quantity" = 1 WHERE "tenantId" = ${A}`, /no se edita/);
  }, 120000);

  it("movimientos manuales con tipo: merma, ajuste, entrada y devolución, sin saldos negativos y con filtros", async () => {
    const p = await mk(A, "Vasos", { stock: 10 });
    await registerManualMovement({ tenantId: A, userId: uA, productId: p.id, kind: "WASTE", type: "OUT", quantity: 3, reason: "Se cayeron" });
    await expect(registerManualMovement({ tenantId: A, userId: uA, productId: p.id, kind: "WASTE", type: "OUT", quantity: 50, reason: "demasiado" })).rejects.toThrow(/Stock insuficiente/);
    await registerManualMovement({ tenantId: A, userId: uA, productId: p.id, kind: "ADJUSTMENT", type: "ADJUST", quantity: 12, reason: "Conteo físico" });
    await registerManualMovement({ tenantId: A, userId: uA, productId: p.id, kind: "ENTRY", type: "IN", quantity: 8, reason: null });
    expect(await stock(p.id)).toBe(20);
    const all = await listMovements(A, { productId: p.id });
    expect(all.map((m) => m.kind)).toEqual(["ENTRY", "ADJUSTMENT", "WASTE"]);
    expect((await listMovements(A, { productId: p.id, kind: "WASTE" })).map((m) => [m.quantity, m.reason, m.by])).toEqual([[3, "Se cayeron", "Ana Inventario"]]);
    await expectDbRejection(db.$executeRaw`UPDATE "StockMovementDetail" SET "kind" = 'SALE' WHERE "tenantId" = ${A}`, /no se edita/);
  }, 120000);

  it("alertas de stock mínimo: aparecen los insumos y productos en el mínimo o por debajo, ordenados por urgencia", async () => {
    const a = await mk(A, "Zumo", { stock: 2, min: 5 }), b = await mk(A, "Sirope", { stock: 5, min: 5 }), c = await mk(A, "Canela", { stock: 50, min: 5 });
    const low = lowStock((await loadCatalog(A)).rows).filter((r) => [a.id, b.id, c.id].includes(r.id));
    expect(low.map((r) => r.name)).toEqual(["Zumo", "Sirope"]);
    await registerManualMovement({ tenantId: A, userId: uA, productId: a.id, kind: "ENTRY", type: "IN", quantity: 20, reason: null });
    expect(lowStock((await loadCatalog(A)).rows).some((r) => r.id === a.id)).toBe(false);
  }, 120000);

  it("categorías y aislamiento entre establecimientos", async () => {
    const cat = await createCategory(A, "Waffles"); await expect(createCategory(A, "Waffles")).rejects.toThrow();
    const id = await createProduct(A, uA, input({ name: "Waffle clásico", categoryId: cat.id }));
    expect((await loadCatalog(A)).rows.find((r) => r.id === id)!.categoryName).toBe("Waffles");
    // una categoría de otro establecimiento no se puede usar
    const catB = await createCategory(B, "Ajena");
    await expect(createProduct(A, uA, input({ categoryId: catB.id }))).rejects.toThrow(/categoría no existe/);
    expect((await loadCatalog(B)).rows.some((r) => r.id === id)).toBe(false);
    // una receta no puede usar ingredientes de otro establecimiento, ni la base lo permite
    const mine = await mk(A, "Mi plato"), foreign = await mk(B, "Ingrediente ajeno", { stock: 5 });
    await expect(saveRecipe(A, uA, mine.id, [{ ingredientId: foreign.id, quantity: 1 }], null, false)).rejects.toThrow(/no existe en este establecimiento/);
    const rec = await db.recipe.create({ data: { tenantId: A, productId: mine.id } });
    await expectDbRejection(db.$executeRaw`INSERT INTO "RecipeItem" ("id","tenantId","recipeId","ingredientId","quantity") VALUES ('ri-x', ${A}, ${rec.id}, ${foreign.id}, 1)`, /FOREIGN KEY/i);
    await expectDbRejection(db.$executeRaw`INSERT INTO "RecipeItem" ("id","tenantId","recipeId","ingredientId","quantity") VALUES ('ri-y', ${A}, ${rec.id}, ${mine.id}, 1)`, /de sí mismo/);
    await expectDbRejection(db.$executeRaw`INSERT INTO "RecipeItem" ("id","tenantId","recipeId","ingredientId","quantity") VALUES ('ri-z', ${A}, ${rec.id}, ${id}, 0)`, /CHECK/i);
  }, 120000);

  it("las recetas no se anidan y se pueden desactivar sin perder el historial de consumos", async () => {
    const w = await mkWaffle(A, uA);
    const outer = await mk(A, "Combo waffle");
    await expect(saveRecipe(A, uA, outer.id, [{ ingredientId: w.waffle.id, quantity: 1 }], null, true)).rejects.toThrow(/no se anidan/);
    await expect(saveRecipe(A, uA, w.waffle.id, [{ ingredientId: w.waffle.id, quantity: 1 }], null, true)).rejects.toThrow(/de sí mismo/);
    const s = await sale(A, uA, w.waffle.id);
    await deactivateRecipe(A, uA, w.waffle.id);
    expect(await db.stockConsumption.count({ where: { tenantId: A, sourceId: s.saleId } })).toBe(4);       // el historial queda
    expect((await getRecipe(A, w.waffle.id))).toMatchObject({ isActive: false, stockMode: "OWN" });
    await expectDbRejection(db.$executeRaw`UPDATE "StockConsumption" SET "quantity" = 1 WHERE "sourceId" = ${s.saleId}`, /no se edita/);
  }, 120000);
});
