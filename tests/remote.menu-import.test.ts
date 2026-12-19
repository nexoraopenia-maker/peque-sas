import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { applyMenuImport, importIndex } from "@/lib/menu/import-service";
import { finalize, type DraftRow } from "@/lib/menu/import-pure";
import { BillingError } from "@/lib/billing/service";

// Importación masiva de la carta contra la base de PRUEBAS (local o de desarrollo; guard-db lo exige). Aislamiento por establecimiento,
// agregar sin duplicar, reemplazar sin borrar, historial de precios y choque con insumos.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__mimp_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "";
const draft = (name: string, price: string, extra: Partial<DraftRow> = {}): DraftRow => ({ key: `${name}-${Math.random()}`, name, category: "Bebidas", price, description: "", available: true, ...extra });
async function rowsFor(tenantId: string, d: DraftRow[]) {
  const idx = await importIndex(tenantId);
  const f = finalize(d, new Map(idx.existing));
  if (!f.ok) throw new Error(f.error);
  return f.rows;
}
const carta = async (tenantId: string) => {
  const ps = await db.product.findMany({ where: { tenantId }, orderBy: { name: "asc" } });
  const mp = new Map((await db.menuProduct.findMany({ where: { tenantId } })).map((m) => [m.productId, m.visible]));
  const det = new Map((await db.productDetail.findMany({ where: { tenantId } })).map((d) => [d.productId, d]));
  const cats = new Map((await db.productCategory.findMany({ where: { tenantId } })).map((c) => [c.id, c.name]));
  return ps.map((p) => ({ name: p.name, price: p.priceCents, active: p.isActive, visible: mp.get(p.id) ?? null, cat: det.get(p.id)?.categoryId ? cats.get(det.get(p.id)!.categoryId!) : null, availability: det.get(p.id)?.availability ?? null, kind: det.get(p.id)?.kind ?? null }));
};

run("Importación masiva de la carta (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    const mk = async (s: string) => { const t = await db.tenant.create({ data: { name: `${tag}-${s}`, businessType: "t", planId, modules: ["INVENTORY", "POS"] } }); const u = await db.user.create({ data: { email: `${tag}-${s}@example.test`, name: s, role: "OWNER", tenantId: t.id, passwordHash: "x" } }); return [t.id, u.id] as const; };
    [A, uA] = await mk("A"); [B, uB] = await mk("B");
    // B ya tiene un plato con el mismo nombre que A importará: no debe tocarse
    const p = await db.product.create({ data: { tenantId: B, name: "Chicha morada", priceCents: 999 } });
    await db.productDetail.create({ data: { tenantId: B, productId: p.id, kind: "FINISHED", sellable: true, updatedById: uB } });
    await db.menuProduct.create({ data: { tenantId: B, productId: p.id, visible: true } });
    // A tiene un insumo «Leche» (no es de la carta)
    const l = await db.product.create({ data: { tenantId: A, name: "Leche", priceCents: 0 } });
    await db.productDetail.create({ data: { tenantId: A, productId: l.id, kind: "INGREDIENT", sellable: false, updatedById: uA } });
  }, 120000);
  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["menuProduct", "productPriceChange", "productDetail", "productCategory", "product", "auditLog"] as const) await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    await db.user.deleteMany({ where: { tenantId: { in: [A, B] } } });
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } });
    await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("agregar: crea productos, categorías y los publica", async () => {
    const r = await applyMenuImport(A, uA, await rowsFor(A, [draft("Chicha morada", "5"), draft("Café pasado", "6.50", { category: "Cafés", description: "Taza de 8 oz" }), draft("Flan", "8", { category: "Postres", available: false })]), { mode: "merge" });
    expect(r).toMatchObject({ created: 3, updated: 0, unchanged: 0, retired: 0, categoriesCreated: 3 });
    expect(await carta(A)).toEqual(expect.arrayContaining([
      { name: "Café pasado", price: 650, active: true, visible: true, cat: "Cafés", availability: "AVAILABLE", kind: "FINISHED" },
      { name: "Flan", price: 800, active: true, visible: true, cat: "Postres", availability: "SOLD_OUT", kind: "FINISHED" },
    ]));
    expect(await db.productPriceChange.count({ where: { tenantId: A, field: "PRICE" } })).toBe(3);
  });

  it("aislamiento: el plato homónimo de otro establecimiento no se toca ni se ve", async () => {
    expect(await carta(B)).toEqual([{ name: "Chicha morada", price: 999, active: true, visible: true, cat: null, availability: "AVAILABLE", kind: "FINISHED" }]);
    const idx = await importIndex(A);
    expect(idx.existing.map(([k]) => k).sort()).toEqual(["cafe pasado", "chicha morada", "flan", "leche"]);
  });

  it("agregar otra vez: actualiza sin duplicar (sin tildes ni mayúsculas) y registra el cambio de precio", async () => {
    const r = await applyMenuImport(A, uA, await rowsFor(A, [draft("CAFE PASADO", "7", { category: "cafes" }), draft("Flan", "8", { category: "Postres", available: false }), draft("Pie de limón", "9", { category: "Postres" })]), { mode: "merge" });
    expect(r).toMatchObject({ created: 1, updated: 1, unchanged: 1, categoriesCreated: 0 });
    expect(await db.product.count({ where: { tenantId: A } })).toBe(5);
    const cafe = await db.product.findFirstOrThrow({ where: { tenantId: A, name: "Café pasado" } });
    expect(cafe.priceCents).toBe(700);
    expect(await db.productPriceChange.findFirst({ where: { tenantId: A, productId: cafe.id, oldValue: 650, newValue: 700 } })).not.toBeNull();
  });

  it("choque con un insumo: se rechaza en la vista previa y en el servidor", async () => {
    const idx = await importIndex(A);
    expect(finalize([draft("leche", "3")], new Map(idx.existing))).toMatchObject({ ok: false });
    await expect(applyMenuImport(A, uA, [{ name: "Leche", key: "leche", category: null, priceCents: 300, description: null, available: true }], { mode: "merge" })).rejects.toBeInstanceOf(BillingError);
    expect((await db.product.findFirstOrThrow({ where: { tenantId: A, name: "Leche" } })).priceCents).toBe(0);
  });

  it("reemplazar: exige el conteo esperado, retira (oculta y desactiva) sin borrar y deja intacto al otro establecimiento", async () => {
    const rows = await rowsFor(A, [draft("Flan", "8.50", { category: "Postres" }), draft("Mazamorra morada", "6", { category: "Postres" })]);
    await expect(applyMenuImport(A, uA, rows, { mode: "replace", expectRetire: 1 })).rejects.toThrow(/cambió/);
    const before = await db.product.count({ where: { tenantId: A } });
    const r = await applyMenuImport(A, uA, rows, { mode: "replace", expectRetire: 3 });
    expect(r).toMatchObject({ created: 1, updated: 1, retired: 3 });
    expect(await db.product.count({ where: { tenantId: A } })).toBe(before + 1);
    const c = await carta(A);
    for (const n of ["Chicha morada", "Café pasado", "Pie de limón"]) expect(c.find((x) => x.name === n)).toMatchObject({ active: false, visible: false });
    expect(c.find((x) => x.name === "Flan")).toMatchObject({ active: true, visible: true, price: 850, availability: "AVAILABLE" });
    expect(c.find((x) => x.name === "Leche")).toMatchObject({ active: true, kind: "INGREDIENT" });
    expect(await carta(B)).toEqual([{ name: "Chicha morada", price: 999, active: true, visible: true, cat: null, availability: "AVAILABLE", kind: "FINISHED" }]);
    expect((await importIndex(A)).published.map((p) => p.name).sort()).toEqual(["Flan", "Mazamorra morada"]);
  });

  it("volver a importar un plato retirado lo reactiva y lo publica (sin duplicarlo)", async () => {
    const r = await applyMenuImport(A, uA, await rowsFor(A, [draft("chicha morada", "5")]), { mode: "merge" });
    expect(r).toMatchObject({ created: 0, updated: 1 });
    expect((await carta(A)).filter((x) => x.name === "Chicha morada")).toEqual([expect.objectContaining({ active: true, visible: true })]);
  });
});
