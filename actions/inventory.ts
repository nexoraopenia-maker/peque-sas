"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { forbidIfImpersonating, requireModule, requirePermission } from "@/lib/rbac";
import { deleteProduct, purgeSampleCatalog } from "@/lib/inventory/delete";
import { forbidden } from "next/navigation";
import { db } from "@/lib/db";
import { audit, auditChange } from "@/lib/audit";
import { done, doneOk } from "@/lib/utils/flow";
import { BillingError } from "@/lib/billing/errors";
import { createCategory, createProduct, setImageKey, updateProduct } from "@/lib/inventory/catalog";
import { parseProductForm } from "@/lib/inventory/product-form";
import { deactivateRecipe, saveRecipe } from "@/lib/inventory/recipes";
import { registerManualMovement } from "@/lib/inventory/movements";
import { parseManualMovement } from "@/lib/inventory/movements-pure";
import { registerPurchase } from "@/lib/inventory/purchases";
import { parseSolesToMilli } from "@/lib/inventory/pricing";
import { inventoryReady } from "@/lib/inventory/ledger";
import { getStorage, STORAGE_HINT } from "@/lib/storage";
import { keyBelongsTo, productImageKey, validateImage } from "@/lib/storage/image";

const HOME = "/products";
const PENDING = "Falta aplicar la migración 0027 en la base de datos: esta función aún no está disponible";
const refresh = () => { for (const p of [HOME, `${HOME}/recipes`, `${HOME}/movements`, `${HOME}/purchases`, "/dashboard", "/playground/live", "/cash-register", "/playground/accounts"]) revalidatePath(p); };
const unique = (e: unknown) => /UNIQUE|constraint/i.test(e instanceof Error ? e.message : "");
const fail = (path: string, e: unknown): never => {
  if (e instanceof Error && e.message === "MIGRATION_PENDING") done(path, PENDING);
  if (e instanceof BillingError) done(path, e.message);
  throw e;
};

async function guard() {
  await requireModule("INVENTORY");
  return requirePermission("inventory:manage");
}

export async function createProductAction(form: FormData) {
  const { user, tenantId } = await guard();
  const p = parseProductForm(form);
  if (!p.ok) done(HOME, p.error);
  let id = "";
  try { id = await createProduct(tenantId, user.id, p.input); }
  catch (e) { if (unique(e)) done(HOME, "Ya existe un producto con ese SKU"); fail(HOME, e); }
  await audit({ tenantId, actorId: user.id, action: "product.create", entity: "Product", entityId: id, metadata: { priceCents: p.input.priceCents, kind: p.input.kind } });
  refresh();
  doneOk(HOME, "Producto creado");
}

export async function updateProductAction(form: FormData) {
  const { user, tenantId } = await guard();
  const id = String(form.get("id") ?? "");
  const p = parseProductForm(form);
  if (!p.ok) done(HOME, p.error);
  try {
    const before = await db.product.findFirst({ where: { id, tenantId } });
    const r = await updateProduct(tenantId, user.id, id, p.input);
    const after = await db.product.findFirst({ where: { id, tenantId } });
    // V2-8: queda el valor anterior y el nuevo de cada campo que cambió (precio, costo, mínimo, estado…)
    await auditChange({ tenantId, actorId: user.id, action: "product.update", entity: "Product", entityId: id, before, after, always: true, metadata: { priceChanged: r.priceChanged, costChanged: r.costChanged, priceCents: p.input.priceCents, availability: p.input.availability } });
  } catch (e) { if (unique(e)) done(HOME, "Ya existe un producto con ese SKU"); fail(HOME, e); }
  refresh();
  doneOk(HOME, "Producto actualizado");
}

export async function createCategoryAction(form: FormData) {
  const { user, tenantId } = await guard();
  try { const c = await createCategory(tenantId, String(form.get("name") ?? "")); await audit({ tenantId, actorId: user.id, action: "product.category.create", entity: "ProductCategory", entityId: c.id }); }
  catch (e) { if (unique(e)) done(HOME, "Ya existe una categoría con ese nombre"); fail(HOME, e); }
  refresh();
  doneOk(HOME, "Categoría creada");
}

export async function setCategoryActiveAction(form: FormData) {
  const { user, tenantId } = await guard();
  const id = String(form.get("id") ?? ""), active = form.get("active") === "1";
  const r = await db.productCategory.updateMany({ where: { id, tenantId }, data: { isActive: active } });
  if (r.count !== 1) done(HOME, "Categoría no encontrada");
  await audit({ tenantId, actorId: user.id, action: active ? "product.category.activate" : "product.category.deactivate", entity: "ProductCategory", entityId: id });
  refresh();
  doneOk(HOME, active ? "Categoría activada" : "Categoría desactivada");
}

/** Sube la foto de un producto al almacenamiento S3 compatible. Valida los BYTES (JPG, PNG o WebP, hasta 2 MB) y guarda bajo la carpeta del establecimiento. */
/** Las fotos también se cambian desde el panel de edición de la carta (/menu): solo se admite volver allí o a Inventario, nunca a una dirección arbitraria. */
const imageBack = (form: FormData) => (form.get("back") === "/menu" ? "/menu" : HOME);

export async function uploadProductImageAction(form: FormData) {
  const { user, tenantId } = await guard();
  const id = String(form.get("id") ?? ""), back = imageBack(form);
  const storage = getStorage();
  if (!storage) done(back, STORAGE_HINT);
  const file = form.get("image");
  if (!(file instanceof File) || file.size === 0) done(back, "Elige una imagen");
  const bytes = new Uint8Array(await (file as File).arrayBuffer());
  const v = validateImage(bytes);
  if (!v.ok) done(back, v.error);
  if (!(await db.product.findFirst({ where: { id, tenantId }, select: { id: true } }))) done(back, "Producto no encontrado");
  const key = productImageKey(tenantId, id, randomUUID(), v.kind.ext);
  try {
    await storage!.put(key, bytes, v.kind.mime);
    const prev = await setImageKey(tenantId, user.id, id, key);
    if (prev && keyBelongsTo(tenantId, prev) && prev !== key) await storage!.delete(prev).catch(() => undefined);
  } catch (e) { if (e instanceof Error && e.message === "MIGRATION_PENDING") done(back, PENDING); done(back, e instanceof Error ? e.message : "No se pudo guardar la imagen"); }
  await audit({ tenantId, actorId: user.id, action: "product.image.upload", entity: "Product", entityId: id, metadata: { bytes: bytes.length, mime: v.kind.mime } });
  refresh(); revalidatePath("/menu");
  doneOk(back, "Foto guardada");
}

export async function removeProductImageAction(form: FormData) {
  const { user, tenantId } = await guard();
  const id = String(form.get("id") ?? ""), back = imageBack(form);
  try {
    const prev = await setImageKey(tenantId, user.id, id, null);
    const storage = getStorage();
    if (prev && storage && keyBelongsTo(tenantId, prev)) await storage.delete(prev).catch(() => undefined);
  } catch (e) { fail(back, e); }
  await audit({ tenantId, actorId: user.id, action: "product.image.remove", entity: "Product", entityId: id });
  refresh(); revalidatePath("/menu");
  doneOk(back, "Foto quitada");
}

export async function registerMovementAction(form: FormData) {
  const { user, tenantId } = await guard();
  const M = `${HOME}/movements`;
  const m = parseManualMovement({ kind: form.get("kind"), quantity: form.get("quantity"), reason: form.get("reason") });
  if (!m.ok) done(M, m.error);
  const productId = String(form.get("productId") ?? "");
  try {
    const r = await registerManualMovement({ tenantId, userId: user.id, productId, kind: m.kind as "ENTRY", type: m.type, quantity: m.quantity, reason: m.reason });
    await audit({ tenantId, actorId: user.id, action: `inventory.${m.kind.toLowerCase()}`, entity: "StockMovement", entityId: r.movementId, metadata: { quantity: m.quantity, stockAfter: r.stockAfter } });
  } catch (e) { fail(M, e); }
  refresh();
  doneOk(M, "Movimiento registrado");
}

export async function saveRecipeAction(form: FormData) {
  const { user, tenantId } = await guard();
  const productId = String(form.get("productId") ?? "");
  const R = `${HOME}/recipes?p=${encodeURIComponent(productId)}`;
  const ids = form.getAll("ingredientId").map(String), qty = form.getAll("quantity").map(String);
  const clean = ids.map((ingredientId, i) => ({ ingredientId, quantity: Number(qty[i]) })).filter((l) => l.ingredientId !== "");
  try { await saveRecipe(tenantId, user.id, productId, clean, String(form.get("notes") ?? "").trim().slice(0, 1000) || null, form.get("deduct") === "on"); }
  catch (e) { fail(R, e); }
  await audit({ tenantId, actorId: user.id, action: "recipe.save", entity: "Recipe", entityId: productId, metadata: { lines: clean.length, deduct: form.get("deduct") === "on" } });
  refresh();
  doneOk(R, "Receta guardada");
}

export async function deactivateRecipeAction(form: FormData) {
  const { user, tenantId } = await guard();
  const productId = String(form.get("productId") ?? "");
  const R = `${HOME}/recipes?p=${encodeURIComponent(productId)}`;
  try { await deactivateRecipe(tenantId, user.id, productId); } catch (e) { fail(R, e); }
  await audit({ tenantId, actorId: user.id, action: "recipe.deactivate", entity: "Recipe", entityId: productId });
  refresh();
  doneOk(R, "Receta desactivada: el producto vuelve a usar su propio stock");
}

export async function createSupplierAction(form: FormData) {
  const { user, tenantId } = await guard();
  const P = `${HOME}/purchases`;
  const name = String(form.get("name") ?? "").trim();
  if (name.length < 1 || name.length > 80) done(P, "El nombre del proveedor debe tener de 1 a 80 caracteres");
  if (!(await inventoryReady())) done(P, PENDING);
  try { const s = await db.supplier.create({ data: { tenantId, name, phone: String(form.get("phone") ?? "").trim().slice(0, 30) || null, notes: String(form.get("notes") ?? "").trim().slice(0, 300) || null } }); await audit({ tenantId, actorId: user.id, action: "supplier.create", entity: "Supplier", entityId: s.id }); }
  catch (e) { if (unique(e)) done(P, "Ya existe un proveedor con ese nombre"); throw e; }
  refresh();
  doneOk(P, "Proveedor creado");
}

export async function registerPurchaseAction(form: FormData) {
  const { user, tenantId } = await guard();
  const P = `${HOME}/purchases`;
  const productIds = form.getAll("productId").map(String), qtys = form.getAll("quantity").map(String), costs = form.getAll("unitCost").map(String);
  const lines: { productId: string; quantity: number; unitCostMilli: number }[] = [];
  let result: Awaited<ReturnType<typeof registerPurchase>>;
  try {
    productIds.forEach((productId, i) => {
      if (!productId) return;
      const unitCostMilli = parseSolesToMilli(costs[i]);
      if (unitCostMilli === null) throw new BillingError("Cada línea necesita su costo por unidad");
      lines.push({ productId, quantity: Number(qtys[i]), unitCostMilli });
    });
    result = await registerPurchase({ tenantId, userId: user.id, supplierId: String(form.get("supplierId") ?? "") || null, reference: String(form.get("reference") ?? "").trim().slice(0, 60) || null, notes: String(form.get("notes") ?? "").trim().slice(0, 300) || null, lines, idempotencyKey: String(form.get("key") ?? "") || randomUUID() });
  } catch (e) { return fail(P, e); }
  await audit({ tenantId, actorId: user.id, action: "purchase.register", entity: "Purchase", entityId: result.purchaseId, metadata: { totalCents: result.totalCents, lines: lines.length, duplicate: result.duplicate } });
  refresh();
  doneOk(P, result.duplicate ? "Esa compra ya estaba registrada (no se duplicó)" : "Compra registrada: el inventario y los costos se actualizaron");
}

// ---------- V2-16: borrado definitivo (solo lo que no tiene historia) ----------
/** Borrar de verdad es del propietario o de administración, nunca durante una sesión de soporte; el resto del equipo desactiva. */
async function guardDelete() {
  const g = await guard();
  if (g.user.role !== "OWNER" && g.user.role !== "ADMIN") forbidden();
  await forbidIfImpersonating();
  return g;
}

export async function deleteProductAction(form: FormData) {
  const { user, tenantId } = await guardDelete();
  if (form.get("confirm") !== "on") done(HOME, "Confirma que quieres borrar el producto definitivamente");
  let name = "";
  try { ({ name } = await deleteProduct({ tenantId, actorId: user.id, productId: String(form.get("id") ?? "") })); }
  catch (e) { fail(HOME, e); }
  refresh(); revalidatePath("/menu");
  doneOk(HOME, `«${name}» se borró definitivamente`);
}

export async function purgeSampleCatalogAction(form: FormData) {
  const { user, tenantId } = await guardDelete();
  if (form.get("confirm") !== "on") done(HOME, "Confirma que quieres borrar el catálogo de ejemplo");
  let r = { deleted: 0, kept: 0 };
  try { r = await purgeSampleCatalog({ tenantId, actorId: user.id }); }
  catch (e) { fail(HOME, e); }
  refresh(); revalidatePath("/menu");
  doneOk(HOME, `Catálogo de ejemplo limpio: se borraron ${r.deleted} productos e insumos${r.kept ? ` (${r.kept} se conservan porque ya tienen ventas o recetas reales; puedes desactivarlos)` : ""}`);
}
