import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { BillingError, transact, type Tx } from "@/lib/billing/service";
import { inventoryReady } from "@/lib/inventory/ledger";
import { MENU_HINT, menuReady } from "./service";
import { nameKey, type CleanRow, type ExistingIndex } from "./import-pure";

/**
 * Importación masiva de la carta: guarda lo revisado en la vista previa. Todo por establecimiento (tenantId SIEMPRE de la sesión) y todo o nada.
 *  - «Agregar a la carta actual»: crea los productos nuevos y ACTUALIZA los que ya existen con el mismo nombre (sin tildes ni mayúsculas):
 *    precio (queda en el historial de precios), categoría, descripción (si viene) y disponibilidad; nunca duplica.
 *  - «Reemplazar carta completa»: además, los platos publicados en la carta que NO vienen en la lista se ocultan de la carta y se desactivan.
 *    NO se borra nada: ventas, recetas e historial se conservan y se pueden reactivar desde Inventario.
 * Nunca toca insumos ni productos que no son de la carta (si un nombre choca con uno de ellos, se rechaza y se pide cambiarlo).
 */
export const IMPORT_HINT = "Falta aplicar la migración 0027 en la base de datos: el catálogo ampliado aún no está disponible";
type Q = Tx | typeof db;
type Detail = { productId: string; kind: string; sellable: boolean; categoryId: string | null; description: string | null; availability: string; availabilityUntil: Date | null };
const isCartaKind = (d: Detail | undefined) => (d?.kind ?? "FINISHED") === "FINISHED" && (d?.sellable ?? true);
const chunk = <T>(a: T[], n = 300) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function snapshot(q: Q, tenantId: string) {
  const c = q as typeof db;
  const [products, details, menus, cats] = await Promise.all([
    c.product.findMany({ where: { tenantId }, select: { id: true, name: true, priceCents: true, isActive: true } }),
    c.productDetail.findMany({ where: { tenantId }, select: { productId: true, kind: true, sellable: true, categoryId: true, description: true, availability: true, availabilityUntil: true } }),
    c.menuProduct.findMany({ where: { tenantId }, select: { productId: true, visible: true } }),
    c.productCategory.findMany({ where: { tenantId }, select: { id: true, name: true, isActive: true, sortOrder: true } }),
  ]);
  const detail = new Map(details.map((d) => [d.productId, d as Detail]));
  const menu = new Map(menus.map((m) => [m.productId, m.visible]));
  const byKey = new Map<string, typeof products>();
  for (const p of products) { const k = nameKey(p.name); byKey.set(k, [...(byKey.get(k) ?? []), p]); }
  /** Producto de la carta con ese nombre (el activo primero); `other` si el nombre solo lo usa un insumo u otro tipo. */
  const match = (k: string) => {
    const all = byKey.get(k) ?? [];
    const carta = all.filter((p) => isCartaKind(detail.get(p.id))).sort((a, b) => Number(b.isActive) - Number(a.isActive));
    return carta[0] ? { kind: "carta" as const, product: carta[0] } : all.length ? { kind: "other" as const, product: all[0]! } : null;
  };
  /** Platos publicados ahora mismo en la carta (activos, de la carta y visibles). */
  const published = products.filter((p) => p.isActive && isCartaKind(detail.get(p.id)) && menu.get(p.id) === true);
  return { products, detail, menu, cats, byKey, match, published };
}

/** Lo que la vista previa necesita saber del establecimiento: qué nombres ya existen y cuáles están publicados (solo nombres plegados). */
export async function importIndex(tenantId: string): Promise<{ ready: boolean; existing: [string, "carta" | "other"][]; published: { key: string; name: string }[] }> {
  if (!(await menuReady()) || !(await inventoryReady())) return { ready: false, existing: [], published: [] };
  const s = await snapshot(db, tenantId);
  const existing: ExistingIndex = new Map();
  for (const k of s.byKey.keys()) existing.set(k, s.match(k)!.kind);
  return { ready: true, existing: [...existing], published: s.published.map((p) => ({ key: nameKey(p.name), name: p.name })) };
}

export type ApplyResult = { created: number; updated: number; unchanged: number; retired: number; categoriesCreated: number; retiredIds: string[] };

export async function applyMenuImport(tenantId: string, userId: string, rows: CleanRow[], opts: { mode: "merge" | "replace"; expectRetire?: number }): Promise<ApplyResult> {
  if (!(await menuReady())) throw new BillingError(MENU_HINT);
  if (!(await inventoryReady())) throw new BillingError(IMPORT_HINT);
  if (new Set(rows.map((r) => r.key)).size !== rows.length) throw new BillingError("Hay productos repetidos en la lista");
  return transact(async (tx) => {
    const s = await snapshot(tx, tenantId);
    // ---- categorías (por nombre sin tildes ni mayúsculas; se reactivan si estaban desactivadas)
    const catByKey = new Map(s.cats.map((c) => [nameKey(c.name), c]));
    let sort = Math.max(0, ...s.cats.map((c) => c.sortOrder));
    const newCats: { id: string; tenantId: string; name: string; sortOrder: number }[] = [], reactivate = new Set<string>();
    const catId = (name: string | null): string | null => {
      if (!name) return null;
      const k = nameKey(name), c = catByKey.get(k);
      if (c) { if (!c.isActive) reactivate.add(c.id); return c.id; }
      const id = randomUUID(); newCats.push({ id, tenantId, name, sortOrder: ++sort }); catByKey.set(k, { id, name, isActive: true, sortOrder: sort });
      return id;
    };

    const products: { id: string; tenantId: string; name: string; sku: null; unit: string; priceCents: number; minStock: number; isActive: boolean }[] = [];
    const details: { id: string; tenantId: string; productId: string; kind: string; sellable: boolean; categoryId: string | null; description: string | null; availability: string; updatedById: string }[] = [];
    const prices: { tenantId: string; productId: string; field: string; oldValue: number | null; newValue: number; reason: string; changedById: string }[] = [];
    const menus: { tenantId: string; productId: string; visible: boolean; template: string }[] = [];
    const productUpdates: { id: string; data: { priceCents?: number; isActive?: boolean } }[] = [];
    const detailUpdates: { productId: string; data: Partial<Detail> & { updatedById: string; availabilityUntil?: null; availabilityNote?: null } }[] = [];
    const show: string[] = [];
    const touched = new Set<string>();
    let created = 0, updated = 0, unchanged = 0;

    for (const r of rows) {
      const m = s.match(r.key);
      const availability = r.available ? "AVAILABLE" : "SOLD_OUT";
      const categoryId = catId(r.category);
      if (m?.kind === "other") throw new BillingError(`«${r.name}» ya existe como insumo u otro producto que no es de la carta: cambia el nombre`);
      if (!m) {
        const id = randomUUID();
        products.push({ id, tenantId, name: r.name, sku: null, unit: "unidad", priceCents: r.priceCents, minStock: 0, isActive: true });
        details.push({ id: randomUUID(), tenantId, productId: id, kind: "FINISHED", sellable: true, categoryId, description: r.description, availability, updatedById: userId });
        prices.push({ tenantId, productId: id, field: "PRICE", oldValue: null, newValue: r.priceCents, reason: "Alta por importación de la carta", changedById: userId });
        menus.push({ tenantId, productId: id, visible: true, template: "GENERIC" });
        created++;
        continue;
      }
      const p = m.product, d = s.detail.get(p.id);
      if (touched.has(p.id)) throw new BillingError(`«${r.name}» aparece dos veces en la lista`);
      touched.add(p.id);
      let changed = false;
      const pu: { priceCents?: number; isActive?: boolean } = {};
      if (p.priceCents !== r.priceCents) { pu.priceCents = r.priceCents; prices.push({ tenantId, productId: p.id, field: "PRICE", oldValue: p.priceCents, newValue: r.priceCents, reason: "Importación de la carta", changedById: userId }); }
      if (!p.isActive) pu.isActive = true;
      if (Object.keys(pu).length) { productUpdates.push({ id: p.id, data: pu }); changed = true; }
      if (!d) {
        details.push({ id: randomUUID(), tenantId, productId: p.id, kind: "FINISHED", sellable: true, categoryId, description: r.description, availability, updatedById: userId });
        changed = true;
      } else {
        const du: Partial<Detail> & { updatedById: string; availabilityUntil?: null; availabilityNote?: null } = { updatedById: userId };
        if (categoryId && d.categoryId !== categoryId) du.categoryId = categoryId;
        if (r.description && d.description !== r.description) du.description = r.description;
        if (d.availability !== availability) { du.availability = availability; du.availabilityUntil = null; du.availabilityNote = null; }
        if (Object.keys(du).length > 1) { detailUpdates.push({ productId: p.id, data: du }); changed = true; }
      }
      const vis = s.menu.get(p.id);
      if (vis === undefined) { menus.push({ tenantId, productId: p.id, visible: true, template: "GENERIC" }); changed = true; }
      else if (!vis) { show.push(p.id); changed = true; }
      if (changed) updated++; else unchanged++;
    }

    const retire = opts.mode === "replace" ? s.published.filter((p) => !touched.has(p.id)).map((p) => p.id) : [];
    if (opts.mode === "replace" && opts.expectRetire !== retire.length) throw new BillingError("La carta cambió mientras revisabas la vista previa: vuelve a cargar la página y revisa otra vez qué se retirará");

    // ---- escritura: una sentencia por tabla para lo nuevo; las actualizaciones, solo de lo que cambió
    if (newCats.length) await tx.productCategory.createMany({ data: newCats });
    for (const part of chunk([...reactivate])) await tx.productCategory.updateMany({ where: { tenantId, id: { in: part } }, data: { isActive: true } });
    if (products.length) await tx.product.createMany({ data: products });
    if (details.length) await tx.productDetail.createMany({ data: details });
    for (const u of productUpdates) await tx.product.updateMany({ where: { tenantId, id: u.id }, data: u.data });
    for (const u of detailUpdates) await tx.productDetail.updateMany({ where: { tenantId, productId: u.productId }, data: u.data });
    if (prices.length) await tx.productPriceChange.createMany({ data: prices });
    if (menus.length) await tx.menuProduct.createMany({ data: menus });
    for (const part of chunk(show)) await tx.menuProduct.updateMany({ where: { tenantId, productId: { in: part } }, data: { visible: true } });
    for (const part of chunk(retire)) {
      await tx.menuProduct.updateMany({ where: { tenantId, productId: { in: part } }, data: { visible: false } });
      await tx.product.updateMany({ where: { tenantId, id: { in: part } }, data: { isActive: false } });
    }
    return { created, updated, unchanged, retired: retire.length, categoriesCreated: newCats.length, retiredIds: retire };
  });
}

// ---------- Límite de uso de la lectura por foto (IA) ----------
const int = (v: string | undefined, d: number) => { const n = Number(v); return Number.isInteger(n) && n >= 0 ? n : d; };
export const photoLimits = () => ({ perHour: int(process.env.MENU_IMPORT_AI_PER_HOUR, 10), perDay: int(process.env.MENU_IMPORT_AI_PER_DAY, 30) });
export const PHOTO_ACTION = "menu.import.photo";
/** Lecturas por foto del establecimiento en la última hora y en las últimas 24 h (cada intento cuenta, salga bien o no). */
export async function photoUsage(tenantId: string, now = new Date()) {
  const [hour, day] = await Promise.all([
    db.auditLog.count({ where: { tenantId, action: PHOTO_ACTION, createdAt: { gt: new Date(now.getTime() - 3600_000) } } }),
    db.auditLog.count({ where: { tenantId, action: PHOTO_ACTION, createdAt: { gt: new Date(now.getTime() - 86_400_000) } } }),
  ]);
  return { hour, day, ...photoLimits() };
}
