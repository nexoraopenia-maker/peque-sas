import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { migrationApplied, tableExists } from "@/lib/db/schema";
import { audit } from "@/lib/audit";
import { BillingError, transact } from "@/lib/billing/service";
import { loadCatalog } from "@/lib/inventory/catalog";
import { tenantHasModule } from "@/lib/plans/modules";
import { insertOrder } from "@/lib/pos/orders";
import { openTabTx } from "@/lib/pos/tabs";
import { posReady } from "@/lib/pos/payments";
import { consumptionOf, defaultSelection, evaluate, openingSelection, summarize, type EngineConfig, type EngineGroup, type Selection } from "./engine";
import { TEMPLATES_0032, isTemplate, presetOf, type Template } from "./presets";
import { composeItemNote, orderOptionRows, type ConfiguredItem } from "./order-rows";
import { showcaseSelection, visualChoices, type VisualChoice } from "./composition";
import { illustrationFor, illustrationUrl } from "./illustrations";
import { getStorage } from "@/lib/storage";

/** Carta digital y configuradores (migración 0031). Sin ella la carta no existe y el resto del sistema sigue igual. */
export const menuReady = (q?: unknown) => tableExists("MenuSettings", q as never);
export const MENU_HINT = "Falta aplicar la migración 0031 en la base de datos: la carta digital aún no está disponible";
async function need() { if (!(await menuReady())) throw new BillingError(MENU_HINT); }
/** Malteadas, postres y bebidas necesitan la migración 0032 (amplía el CHECK de plantillas); sin ella siguen funcionando las cinco plantillas anteriores. */
export const templatesReady = () => migrationApplied("0032_menu_templates");
export const TEMPLATES_HINT = "Falta aplicar la migración 0032 en la base de datos: las plantillas de malteada, postre y bebida aún no están disponibles";
const isUnique = (e: unknown) => /UNIQUE|constraint/i.test(e instanceof Error ? e.message : "");

// ---------- Ajustes ----------
const RESERVED = new Set(["admin", "api", "app", "carta", "login", "pos", "settings", "superadmin", "www", "demo", "kitchen", "workshops", "memberships", "parent-portal", "register", "marketing", "dashboard", "billing"]);
export function validateSlug(raw: unknown): { ok: true; slug: string } | { ok: false; error: string } {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) || s.length < 3 || s.length > 40) return { ok: false, error: "La dirección debe tener de 3 a 40 letras minúsculas, números o guiones (sin espacios ni guiones al inicio o al final)" };
  if (RESERVED.has(s)) return { ok: false, error: "Esa dirección está reservada: elige otra" };
  return { ok: true, slug: s };
}
export const slugify = (name: string) => name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "mi-carta";
const HEX = /^#[0-9a-fA-F]{6}$/;

export async function getSettings(tenantId: string) { return (await menuReady()) ? db.menuSettings.findFirst({ where: { tenantId } }) : null; }

export type SettingsInput = { slug: unknown; enabled: boolean; title: unknown; tagline: unknown; primaryColor: unknown; accentColor: unknown; orderingEnabled: boolean; takeawayEnabled: boolean; contactPhone: unknown; note: unknown };
export async function saveSettings(tenantId: string, userId: string, i: SettingsInput) {
  await need();
  const v = validateSlug(i.slug);
  if (!v.ok) throw new BillingError(v.error);
  const primary = String(i.primaryColor ?? "").trim(), accent = String(i.accentColor ?? "").trim();
  if (!HEX.test(primary) || !HEX.test(accent)) throw new BillingError("Los colores deben tener el formato #RRGGBB");
  const text = (x: unknown, max: number) => String(x ?? "").trim().replace(/\s+/g, " ").slice(0, max) || null;
  const phone = text(i.contactPhone, 20);
  if (phone && !/^[0-9+\s()-]{6,20}$/.test(phone)) throw new BillingError("Teléfono de contacto inválido");
  const data = { slug: v.slug, enabled: i.enabled, title: text(i.title, 60), tagline: text(i.tagline, 120), primaryColor: primary, accentColor: accent, orderingEnabled: i.orderingEnabled, takeawayEnabled: i.takeawayEnabled, contactPhone: phone, note: text(i.note, 300), updatedById: userId };
  if (i.orderingEnabled && !(await posReady())) throw new BillingError("Los pedidos por QR necesitan las mesas y comandas (migración 0028)");
  try { await db.menuSettings.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data }); }
  catch (e) { throw isUnique(e) ? new BillingError("Esa dirección ya la usa otro establecimiento: elige otra") : e; }
  await audit({ tenantId, actorId: userId, action: "menu.settings", entity: "MenuSettings", entityId: tenantId, metadata: { slug: v.slug, enabled: i.enabled, ordering: i.orderingEnabled } });
}

/** Dirección pública sugerida y libre para un establecimiento nuevo. */
export async function suggestSlug(tenantName: string) {
  const base = slugify(tenantName);
  for (let n = 0; n < 50; n++) { const s = n === 0 ? base : `${base}-${n + 1}`; if (s.length >= 3 && !RESERVED.has(s) && !(await db.menuSettings.findFirst({ where: { slug: s }, select: { id: true } }))) return s; }
  return `carta-${randomUUID().slice(0, 6)}`;
}

// ---------- Productos publicados ----------
export async function listMenuProducts(tenantId: string) {
  if (!(await menuReady())) return [];
  const [{ rows }, cfg, groups] = await Promise.all([loadCatalog(tenantId), db.menuProduct.findMany({ where: { tenantId } }), db.menuGroup.groupBy({ by: ["productId"], where: { tenantId }, _count: { _all: true } })]);
  return rows.filter((r) => r.kind === "FINISHED" && r.sellable).map((r) => { const c = cfg.find((x) => x.productId === r.id); return { ...r, menu: c ?? null, groups: groups.find((g) => g.productId === r.id)?._count._all ?? 0 }; });
}

export type MenuProductInput = { visible: boolean; featured: boolean; template: string; allowHalves: boolean; promoLabel: unknown; promoPrice: unknown };
export async function saveMenuProduct(tenantId: string, userId: string, productId: string, i: MenuProductInput) {
  await need();
  if (!isTemplate(i.template)) throw new BillingError("Plantilla no válida");
  if (TEMPLATES_0032.includes(i.template) && !(await templatesReady())) throw new BillingError(TEMPLATES_HINT);
  if (!(await db.product.findFirst({ where: { id: productId, tenantId }, select: { id: true } }))) throw new BillingError("Producto no encontrado");
  const label = String(i.promoLabel ?? "").trim().slice(0, 40) || null;
  const promoRaw = String(i.promoPrice ?? "").trim().replace(",", ".");
  let promo: number | null = null;
  if (promoRaw) { if (!/^\d{1,7}(\.\d{1,2})?$/.test(promoRaw)) throw new BillingError("Precio promocional inválido (máx. 2 decimales)"); promo = Math.round(Number(promoRaw) * 100); }
  const data = { visible: i.visible, featured: i.featured, template: i.template, allowHalves: i.allowHalves && i.template === "PIZZA", promoLabel: label, promoPriceCents: promo };
  await db.menuProduct.upsert({ where: { tenantId_productId: { tenantId, productId } }, create: { tenantId, productId, ...data }, update: data });
  await audit({ tenantId, actorId: userId, action: "menu.product", entity: "Product", entityId: productId, metadata: { visible: i.visible, template: i.template } });
}

/** Interruptor rápido «Publicado» de la lista: cambia solo la visibilidad y conserva plantilla, destacado y oferta (si el producto aún no estaba en la carta, entra con los valores por defecto). */
export async function setMenuVisible(tenantId: string, userId: string, productId: string, visible: boolean) {
  await need();
  const p = (await loadCatalog(tenantId)).rows.find((r) => r.id === productId);
  if (!p || p.kind !== "FINISHED" || !p.sellable) throw new BillingError("Producto no encontrado");
  await db.menuProduct.upsert({ where: { tenantId_productId: { tenantId, productId } }, create: { tenantId, productId, visible }, update: { visible } });
  await audit({ tenantId, actorId: userId, action: "menu.product.visible", entity: "Product", entityId: productId, metadata: { visible } });
}

// ---------- Grupos, opciones e incompatibilidades ----------
const name = (v: unknown, max: number, label: string) => { const s = String(v ?? "").trim().replace(/\s+/g, " "); if (s.length < 1 || s.length > max) throw new BillingError(`${label}: de 1 a ${max} caracteres`); return s; };
const int = (v: unknown, min: number, max: number, label: string) => { const n = Number(String(v ?? "").trim()); if (!Number.isInteger(n) || n < min || n > max) throw new BillingError(`${label}: un entero de ${min} a ${max}`); return n; };

export async function saveGroup(tenantId: string, _userId: string, productId: string, groupId: string | null, i: { name: unknown; minSelect: unknown; maxSelect: unknown; allowHalves: boolean }) {
  await need();
  if (!(await db.product.findFirst({ where: { id: productId, tenantId }, select: { id: true } }))) throw new BillingError("Producto no encontrado");
  const data = { name: name(i.name, 40, "Nombre del grupo"), minSelect: int(i.minSelect, 0, 20, "Mínimo"), maxSelect: int(i.maxSelect, 1, 20, "Máximo"), allowHalves: i.allowHalves };
  if (data.minSelect > data.maxSelect) throw new BillingError("El mínimo no puede superar al máximo");
  try {
    if (groupId) { const r = await db.menuGroup.updateMany({ where: { id: groupId, tenantId, productId }, data }); if (r.count !== 1) throw new BillingError("Grupo no encontrado"); return groupId; }
    const max = await db.menuGroup.aggregate({ where: { tenantId, productId }, _max: { sortOrder: true } });
    return (await db.menuGroup.create({ data: { tenantId, productId, ...data, sortOrder: (max._max.sortOrder ?? 0) + 1 } })).id;
  } catch (e) { throw isUnique(e) ? new BillingError("Ya hay un grupo con ese nombre en este producto") : e; }
}

export async function deleteGroup(tenantId: string, userId: string, groupId: string) {
  await need();
  await transact(async (tx) => {
    const g = await tx.menuGroup.findFirst({ where: { id: groupId, tenantId } });
    if (!g) throw new BillingError("Grupo no encontrado");
    const ids = (await tx.menuOption.findMany({ where: { tenantId, groupId }, select: { id: true } })).map((o) => o.id);
    await tx.menuConflict.deleteMany({ where: { tenantId, OR: [{ optionAId: { in: ids } }, { optionBId: { in: ids } }] } });
    await tx.menuOption.deleteMany({ where: { tenantId, groupId } });
    await tx.menuGroup.deleteMany({ where: { id: groupId, tenantId } });
  });
  await audit({ tenantId, actorId: userId, action: "menu.group.delete", entity: "MenuGroup", entityId: groupId });
}

export type OptionInput = { name: unknown; price: unknown; includedQty: unknown; maxQty: unknown; isRequired: boolean; isActive: boolean; presetKey: unknown; consumeProductId: unknown; consumeQty: unknown };
export async function saveOption(tenantId: string, userId: string, groupId: string, optionId: string | null, i: OptionInput) {
  await need();
  const g = await db.menuGroup.findFirst({ where: { id: groupId, tenantId } });
  if (!g) throw new BillingError("Grupo no encontrado");
  const priceRaw = String(i.price ?? "0").trim().replace(",", ".") || "0";
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(priceRaw)) throw new BillingError("Precio extra inválido (máx. 2 decimales)");
  const included = int(i.includedQty ?? 0, 0, 20, "Cantidad incluida"), max = int(i.maxQty ?? 1, 1, 20, "Cantidad máxima");
  if (included > max) throw new BillingError("Lo incluido no puede superar al máximo");
  if (i.isRequired && included < 1) throw new BillingError("Una opción obligatoria debe venir incluida");
  const preset = String(i.presetKey ?? "").trim() || null;
  if (preset && !presetOf(preset)) throw new BillingError("Dibujo no válido");
  const cid = String(i.consumeProductId ?? "").trim() || null;
  if (cid && !(await db.product.findFirst({ where: { id: cid, tenantId }, select: { id: true } }))) throw new BillingError("El insumo no existe en este establecimiento");
  const data = { name: name(i.name, 40, "Nombre de la opción"), priceCents: Math.round(Number(priceRaw) * 100), includedQty: included, maxQty: max, isRequired: i.isRequired, isActive: i.isActive, presetKey: preset, consumeProductId: cid, consumeQty: cid ? int(i.consumeQty ?? 1, 1, 100000, "Cantidad que descuenta") : 1 };
  try {
    if (optionId) { const r = await db.menuOption.updateMany({ where: { id: optionId, tenantId, groupId }, data }); if (r.count !== 1) throw new BillingError("Opción no encontrada"); return optionId; }
    const mx = await db.menuOption.aggregate({ where: { tenantId, groupId }, _max: { sortOrder: true } });
    const id = (await db.menuOption.create({ data: { tenantId, groupId, ...data, sortOrder: (mx._max.sortOrder ?? 0) + 1 } })).id;
    await audit({ tenantId, actorId: userId, action: "menu.option.create", entity: "MenuOption", entityId: id });
    return id;
  } catch (e) { throw isUnique(e) ? new BillingError("Ya hay una opción con ese nombre en este grupo") : e; }
}

export async function deleteOption(tenantId: string, userId: string, optionId: string) {
  await need();
  await transact(async (tx) => {
    if (!(await tx.menuOption.findFirst({ where: { id: optionId, tenantId }, select: { id: true } }))) throw new BillingError("Opción no encontrada");
    await tx.menuConflict.deleteMany({ where: { tenantId, OR: [{ optionAId: optionId }, { optionBId: optionId }] } });
    await tx.menuOption.deleteMany({ where: { id: optionId, tenantId } });
  });
  await audit({ tenantId, actorId: userId, action: "menu.option.delete", entity: "MenuOption", entityId: optionId });
}

export async function addConflict(tenantId: string, userId: string, a: string, b: string) {
  await need();
  if (a === b) throw new BillingError("Elige dos opciones distintas");
  const [x, y] = a < b ? [a, b] : [b, a];
  const found = await db.menuOption.findMany({ where: { tenantId, id: { in: [x, y] } }, include: undefined });
  if (found.length !== 2) throw new BillingError("Opción no encontrada");
  const groups = await db.menuGroup.findMany({ where: { tenantId, id: { in: found.map((o) => o.groupId) } }, select: { id: true, productId: true } });
  if (new Set(groups.map((g) => g.productId)).size !== 1) throw new BillingError("Las dos opciones deben ser del mismo producto");
  try { await db.menuConflict.create({ data: { tenantId, optionAId: x, optionBId: y } }); }
  catch (e) { throw isUnique(e) ? new BillingError("Esa incompatibilidad ya existe") : e; }
  await audit({ tenantId, actorId: userId, action: "menu.conflict.add", entity: "MenuConflict", entityId: `${x}:${y}` });
}
export async function removeConflict(tenantId: string, userId: string, id: string) {
  await need();
  const r = await db.menuConflict.deleteMany({ where: { id, tenantId } });
  if (r.count !== 1) throw new BillingError("Incompatibilidad no encontrada");
  await audit({ tenantId, actorId: userId, action: "menu.conflict.remove", entity: "MenuConflict", entityId: id });
}

// ---------- Lectura del producto configurable ----------
export type LoadedProduct = {
  product: { id: string; name: string; description: string | null; basePriceCents: number; listPriceCents: number; promoLabel: string | null; available: boolean; reason: string | null; imageKey: string | null };
  template: Template; allowHalves: boolean;
  groups: (Omit<EngineGroup, "options"> & { options: (EngineGroup["options"][number] & { presetKey: string | null; consumeProductId: string | null; consumeQty: number })[] })[];
  config: EngineConfig; consume: Map<string, { productId: string; qty: number }>; groupOrder: { options: { id: string; presetKey: string | null }[] }[];
};

/** Producto de la carta con sus opciones y si cada una está disponible AHORA (activa y con insumo suficiente). Siempre sale de la base de datos. */
export async function loadProduct(tenantId: string, productId: string, opts: { requireVisible?: boolean; catalog?: Awaited<ReturnType<typeof loadCatalog>>["rows"] } = {}): Promise<LoadedProduct | null> {
  if (!(await menuReady())) return null;
  const mp = await db.menuProduct.findFirst({ where: { tenantId, productId } });
  if (opts.requireVisible && (!mp || !mp.visible)) return null;
  const rows = opts.catalog ?? (await loadCatalog(tenantId)).rows;
  const p = rows.find((r) => r.id === productId);
  if (!p || p.kind !== "FINISHED" || !p.sellable) return null;
  const [groups, options, conflicts] = await Promise.all([
    db.menuGroup.findMany({ where: { tenantId, productId }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    db.menuOption.findMany({ where: { tenantId, groupId: { in: (await db.menuGroup.findMany({ where: { tenantId, productId }, select: { id: true } })).map((g) => g.id) } }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    db.menuConflict.findMany({ where: { tenantId } }),
  ]);
  const stock = new Map((await db.product.findMany({ where: { tenantId, id: { in: [...new Set(options.map((o) => o.consumeProductId).filter((x): x is string => !!x))] } }, select: { id: true, stock: true, isActive: true } })).map((s) => [s.id, s.isActive ? s.stock : 0]));
  const ids = new Set(options.map((o) => o.id));
  const consume = new Map(options.filter((o) => o.consumeProductId).map((o) => [o.id, { productId: o.consumeProductId!, qty: o.consumeQty }]));
  const eg = groups.map((g) => ({ id: g.id, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, allowHalves: g.allowHalves && !!mp?.allowHalves,
    options: options.filter((o) => o.groupId === g.id).map((o) => ({ id: o.id, name: o.name, priceCents: o.priceCents, includedQuantity: o.includedQty, maxQuantity: o.maxQty, isRequired: o.isRequired, isAvailable: o.isActive && (!o.consumeProductId || (stock.get(o.consumeProductId) ?? 0) >= o.consumeQty), presetKey: o.presetKey, consumeProductId: o.consumeProductId, consumeQty: o.consumeQty })) }));
  const base = mp?.promoPriceCents ?? p.priceCents;
  return {
    product: { id: p.id, name: p.name, description: p.description, basePriceCents: base, listPriceCents: p.priceCents, promoLabel: mp?.promoPriceCents != null ? (mp.promoLabel ?? "Oferta") : mp?.promoLabel ?? null, available: p.effective.state === "AVAILABLE", reason: p.effective.state === "AVAILABLE" ? null : p.effective.state === "SOLD_OUT" ? "Agotado" : p.effective.state === "COMING_SOON" ? "Próximamente" : "No disponible", imageKey: p.imageKey },
    template: (mp && isTemplate(mp.template) ? mp.template : "GENERIC") as Template, allowHalves: !!mp?.allowHalves, groups: eg,
    config: { basePriceCents: base, halfFactor: 0.5, groups: eg.map(({ options: o, ...g }) => ({ ...g, options: o.map(({ presetKey, consumeProductId, consumeQty, ...rest }) => { void presetKey; void consumeProductId; void consumeQty; return rest; }) })), conflicts: conflicts.filter((c) => ids.has(c.optionAId) && ids.has(c.optionBId)).map((c) => [c.optionAId, c.optionBId] as [string, string]) },
    consume, groupOrder: eg.map((g) => ({ options: g.options.map((o) => ({ id: o.id, presetKey: o.presetKey })) })),
  };
}

/** Precio, filas y consumo de una elección, calculados en el servidor con las reglas de la base. */
export function priceSelection(lp: LoadedProduct, selections: readonly Selection[]) {
  const ev = evaluate(lp.config, selections, lp.product.name);
  return { ...ev, summary: summarize(ev.rows), consumption: consumptionOf(ev.rows, lp.consume) };
}

// ---------- Carta pública ----------
export async function publicMenu(slug: string) {
  const v = validateSlug(slug);
  if (!v.ok || !(await menuReady())) return null;
  const s = await db.menuSettings.findFirst({ where: { slug: v.slug, enabled: true } });
  if (!s) return null;
  const tenant = await db.tenant.findFirst({ where: { id: s.tenantId }, select: { id: true, name: true, status: true, modules: true } });
  if (!tenant || tenant.status === "SUSPENDED" || !tenantHasModule(tenant.modules, "MENU")) return null;       // sin el módulo «Carta digital (QR)» (que requiere Cafetería) la carta no existe
  const [{ rows }, cfg, cats] = await Promise.all([loadCatalog(s.tenantId), db.menuProduct.findMany({ where: { tenantId: s.tenantId, visible: true }, orderBy: [{ featured: "desc" }, { sortOrder: "asc" }] }), db.productCategory.findMany({ where: { tenantId: s.tenantId, isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] })]);
  const items = cfg.flatMap((c) => { const r = rows.find((x) => x.id === c.productId); return r && r.kind === "FINISHED" && r.sellable && r.effective.state !== "HIDDEN" ? [{ id: r.id, name: r.name, description: r.description, priceCents: c.promoPriceCents ?? r.priceCents, listPriceCents: r.priceCents, promoLabel: c.promoPriceCents != null ? (c.promoLabel ?? "Oferta") : c.promoLabel, featured: c.featured, template: (isTemplate(c.template) ? c.template : "GENERIC") as Template, categoryId: r.categoryId, categoryName: r.categoryName, available: r.effective.state === "AVAILABLE" && (r.stockMode === "RECIPE" ? (r.makeable ?? 0) > 0 : r.stock > 0), configurable: false }] : []; });
  const withOptions = new Set((await db.menuGroup.groupBy({ by: ["productId"], where: { tenantId: s.tenantId } })).map((g) => g.productId));
  for (const it of items) it.configurable = withOptions.has(it.id);
  const visuals = await defaultVisuals(s.tenantId, items.filter((i) => i.configurable && i.template !== "GENERIC").map((i) => i.id));
  const photos = !!getStorage();
  const withArt = items.map((i) => ({ ...i, hasPhoto: photos && !!rows.find((r) => r.id === i.id)?.imageKey, illustration: illustrationUrl(illustrationFor(i)), visual: visuals.get(i.id) ?? null }));
  return { settings: s, tenantName: tenant.name, items: withArt, categories: cats.map((c) => ({ id: c.id, name: c.name })) };
}

/**
 * Dibujo de cada plato configurable con su composición de muestra, para la tarjeta de la carta y la lista de /menu: así el helado, la hamburguesa o el waffle se ven
 * «armados» desde la lista. Dos consultas para todos los productos; las opciones desactivadas no se dibujan.
 */
export async function defaultVisuals(tenantId: string, productIds: readonly string[]): Promise<Map<string, VisualChoice[]>> {
  const out = new Map<string, VisualChoice[]>();
  if (productIds.length === 0) return out;
  const groups = await db.menuGroup.findMany({ where: { tenantId, productId: { in: [...productIds] } }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
  const options = await db.menuOption.findMany({ where: { tenantId, groupId: { in: groups.map((g) => g.id) } }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
  for (const pid of productIds) {
    const eg = groups.filter((g) => g.productId === pid).map((g) => ({ id: g.id, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, allowHalves: false,
      options: options.filter((o) => o.groupId === g.id).map((o) => ({ id: o.id, name: o.name, priceCents: o.priceCents, includedQuantity: o.includedQty, maxQuantity: o.maxQty, isRequired: o.isRequired, isAvailable: o.isActive, presetKey: o.presetKey })) }));
    const choices = visualChoices(eg, showcaseSelection(eg));
    if (choices.length) out.set(pid, choices);
  }
  return out;
}

// ---------- Pedido por QR (público) ----------
export type QrItem = { productId: string; quantity: number; selections: Selection[] };
export type QrOrderInput = { slug: string; items: QrItem[]; tableId?: string | null; customerName: unknown; phone: unknown; notes: unknown; idempotencyKey: string; honeypot?: unknown };
const MAX_ITEMS = 20, WINDOW_MIN = 10, MAX_PER_WINDOW = 30, MAX_PENDING = 40, MAX_PER_PHONE = 3;

/**
 * Pedido de un cliente por la carta pública. NADA del precio viene del navegador: se vuelve a leer producto, opciones y reglas, se calcula el precio y se rechaza lo que no cumpla.
 * Queda RECIBIDO (sin descontar inventario) hasta que el personal lo confirme. Con límite por teléfono y por establecimiento y una clave que evita duplicados.
 */
export async function placeQrOrder(i: QrOrderInput): Promise<{ number: number; orderId: string; duplicate: boolean; totalCents: number }> {
  if (String(i.honeypot ?? "").trim() !== "") throw new BillingError("No se pudo registrar el pedido");
  const sl = validateSlug(i.slug);
  if (!sl.ok || !(await menuReady()) || !(await posReady())) throw new BillingError("La carta no está disponible");
  const s = await db.menuSettings.findFirst({ where: { slug: sl.slug, enabled: true } });
  if (!s || !s.orderingEnabled) throw new BillingError("Esta carta no recibe pedidos por el momento");
  const owner = await db.tenant.findFirst({ where: { id: s.tenantId }, select: { status: true, modules: true } });
  if (!owner || owner.status === "SUSPENDED" || !tenantHasModule(owner.modules, "MENU")) throw new BillingError("La carta no está disponible");
  const tenantId = s.tenantId;
  const key = String(i.idempotencyKey ?? "").trim();
  if (key.length < 8 || key.length > 80) throw new BillingError("Pedido inválido: vuelve a intentarlo");
  const dup = await db.posOrder.findFirst({ where: { tenantId, idempotencyKey: `qr:${key}` } });
  if (dup) { const it = await db.posOrderItem.findMany({ where: { tenantId, orderId: dup.id } }); return { number: dup.number, orderId: dup.id, duplicate: true, totalCents: it.reduce((n, x) => n + x.unitPriceCents * x.quantity, 0) }; }
  if (!Array.isArray(i.items) || i.items.length === 0) throw new BillingError("Tu pedido está vacío");
  if (i.items.length > MAX_ITEMS) throw new BillingError(`Máximo ${MAX_ITEMS} platos por pedido`);
  const customer = String(i.customerName ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (customer.length < 2) throw new BillingError("Escribe tu nombre");
  const phone = String(i.phone ?? "").replace(/\D/g, "");
  if (phone.length < 7 || phone.length > 15) throw new BillingError("Escribe un teléfono válido para avisarte");
  const notes = String(i.notes ?? "").trim().replace(/\s+/g, " ").slice(0, 150);
  const since = new Date(Date.now() - WINDOW_MIN * 60_000);
  if ((await db.posOrder.count({ where: { tenantId, source: "QR", createdAt: { gte: since } } })) >= MAX_PER_WINDOW || (await db.posOrder.count({ where: { tenantId, source: "QR", status: "RECEIVED" } })) >= MAX_PENDING) throw new BillingError("Estamos recibiendo muchos pedidos: inténtalo de nuevo en unos minutos");
  if ((await db.posOrder.count({ where: { tenantId, source: "QR", createdAt: { gte: since }, notes: { contains: phone } } })) >= MAX_PER_PHONE) throw new BillingError("Ya enviaste varios pedidos: espera unos minutos o pide en caja");

  // validar y precificar cada plato en el servidor
  type Priced = { lp: LoadedProduct; quantity: number; unit: number; summary: string; rows: ReturnType<typeof priceSelection>["rows"]; consumption: ReturnType<typeof priceSelection>["consumption"] };
  const priced: Priced[] = [];
  for (const it of i.items) {
    const q = Number(it.quantity);
    if (!Number.isInteger(q) || q < 1 || q > 20) throw new BillingError("Cantidad inválida (1 a 20 por plato)");
    const lp = await loadProduct(tenantId, String(it.productId ?? ""), { requireVisible: true });
    if (!lp) throw new BillingError("Un plato de tu pedido ya no está en la carta");
    if (!lp.product.available) throw new BillingError(`«${lp.product.name}» no está disponible`);
    const sel = (Array.isArray(it.selections) ? it.selections : []).slice(0, 60).map((x) => ({ id: String(x?.id ?? ""), quantity: Number(x?.quantity), ...(x?.placement === "LEFT" || x?.placement === "RIGHT" ? { placement: x.placement } : {}) })) as Selection[];
    const ev = priceSelection(lp, lp.groups.length ? sel : []);
    if (ev.errors.length) throw new BillingError(ev.errors[0]!.message);
    priced.push({ lp, quantity: q, unit: ev.unitPriceCents, summary: ev.summary, rows: ev.rows, consumption: ev.consumption });
  }
  let table: { id: string } | null = null;
  if (i.tableId) { table = await db.diningTable.findFirst({ where: { id: String(i.tableId).replace(/[^\w-]/g, ""), tenantId, isActive: true }, select: { id: true } }); if (!table) throw new BillingError("La mesa del código QR no es válida"); }
  if (!table && !s.takeawayEnabled) throw new BillingError("Esta carta solo recibe pedidos desde la mesa");

  const result = await transact(async (tx) => {
    const tab = await openTabTx(tx, table ? { tenantId, userId: "qr", kind: "TABLE", tableId: table.id, customerName: customer } : { tenantId, userId: "qr", kind: "QR", customerName: customer });
    const order = await insertOrder(tx, { id: randomUUID(), tenantId, accountId: tab.accountId, source: "QR", notes: `Pedido por QR · ${customer} · ${phone}${notes ? ` · ${notes}` : ""}`.slice(0, 200), key: `qr:${key}`, userId: null });
    await tx.posOrderEvent.create({ data: { tenantId, orderId: order.id, fromStatus: null, toStatus: "RECEIVED", userId: null, note: "Pedido por QR" } });
    for (const p of priced) {
      const itemId = randomUUID();
      await tx.posOrderItem.create({ data: { id: itemId, tenantId, orderId: order.id, productId: p.lp.product.id, description: p.lp.product.name.slice(0, 160), quantity: p.quantity, unitPriceCents: p.unit, notes: composeItemNote(p.summary, null) } });
      if (p.rows.length) await tx.posOrderItemOption.createMany({ data: orderOptionRows(p.rows, p.lp.consume).map((o) => ({ tenantId, itemId, ...o })) });
    }
    return { number: order.number, orderId: order.id };
  });
  return { ...result, duplicate: false, totalCents: priced.reduce((n, p) => n + p.unit * p.quantity, 0) };
}

/** Elección inicial (lo de serie) de un producto cargado; útil para la miniatura. */
export const openingFor = (lp: LoadedProduct) => defaultSelection(lp.config);

/** Pedidos por QR recibidos y sin confirmar, con lo que eligió el cliente (para que el personal los confirme o rechace). */
export async function pendingQrOrders(tenantId: string) {
  if (!(await menuReady()) || !(await posReady())) return [];
  const orders = await db.posOrder.findMany({ where: { tenantId, source: "QR", status: "RECEIVED" }, orderBy: { createdAt: "asc" }, take: 50 });
  if (orders.length === 0) return [];
  const items = await db.posOrderItem.findMany({ where: { tenantId, orderId: { in: orders.map((o) => o.id) } }, orderBy: { createdAt: "asc" } });
  const opts = items.length ? await db.posOrderItemOption.findMany({ where: { tenantId, itemId: { in: items.map((x) => x.id) } } }) : [];
  const infos = await db.tabInfo.findMany({ where: { tenantId, accountId: { in: [...new Set(orders.map((o) => o.accountId))] } } });
  const tables = infos.some((x) => x.tableId) ? await db.diningTable.findMany({ where: { tenantId, id: { in: infos.map((x) => x.tableId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }) : [];
  return orders.map((o) => { const info = infos.find((x) => x.accountId === o.accountId); const t = tables.find((x) => x.id === info?.tableId); return { ...o, place: t ? `Mesa ${t.name}` : "Para llevar", items: items.filter((x) => x.orderId === o.id).map((x) => ({ ...x, options: opts.filter((p) => p.itemId === x.id) })), totalCents: items.filter((x) => x.orderId === o.id).reduce((n, x) => n + x.unitPriceCents * x.quantity, 0) }; });
}

// ---------- Platos armables para el personal (POS) ----------
/** Lo que el armador del POS necesita de un plato: plantilla, reglas y opciones (todo serializable). */
export type Dish = { productId: string; name: string; template: Template; config: EngineConfig; groups: { id: string; name: string; minSelect: number; maxSelect: number; allowHalves: boolean; options: { id: string; name: string; priceCents: number; includedQuantity: number; maxQuantity: number; isRequired: boolean; isAvailable: boolean; presetKey: string | null }[] }[] };
export const toDish = (lp: LoadedProduct): Dish => ({ productId: lp.product.id, name: lp.product.name, template: lp.template, config: lp.config, groups: lp.groups.map((g) => ({ id: g.id, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, allowHalves: g.allowHalves, options: g.options.map((o) => ({ id: o.id, name: o.name, priceCents: o.priceCents, includedQuantity: o.includedQuantity, maxQuantity: o.maxQuantity, isRequired: o.isRequired, isAvailable: o.isAvailable, presetKey: o.presetKey })) })) });

/** Platos con opciones del establecimiento (publicados o no: el personal puede armar cualquiera que tenga grupos). Una sola lectura del catálogo para todos. */
export async function staffDishes(tenantId: string): Promise<Dish[]> {
  if (!(await menuReady())) return [];
  const ids = (await db.menuGroup.groupBy({ by: ["productId"], where: { tenantId } })).map((g) => g.productId);
  if (ids.length === 0) return [];
  const { rows } = await loadCatalog(tenantId);
  const out: Dish[] = [];
  for (const id of ids) { const lp = await loadProduct(tenantId, id, { catalog: rows }); if (lp && lp.product.available) out.push(toDish(lp)); }
  return out;
}

export type StaffItemInput = { productId: string; quantity: number; notes?: string | null; selections?: unknown };
const cleanSelections = (raw: unknown): Selection[] => (Array.isArray(raw) ? raw : []).slice(0, 60).map((x: { id?: unknown; quantity?: unknown; placement?: unknown }) => ({ id: String(x?.id ?? ""), quantity: Number(x?.quantity), ...(x?.placement === "LEFT" || x?.placement === "RIGHT" ? { placement: x.placement } : {}) })) as Selection[];

/**
 * Valoriza en el SERVIDOR los platos que arma el personal: con las mismas reglas y la misma función que el pedido por QR. Un producto sin grupos pasa tal cual;
 * uno con grupos se valida (obligatorios, máximos, incompatibilidades, stock de insumos) y lleva su precio, resumen y consumo. Nada del precio viene del navegador.
 */
export async function priceStaffItems<T extends StaffItemInput>(tenantId: string, items: readonly T[]): Promise<(Omit<T, "selections"> & { configured?: ConfiguredItem })[]> {
  if (!(await menuReady())) return items.map(({ selections, ...rest }) => { void selections; return rest; });
  const withGroups = new Set((await db.menuGroup.groupBy({ by: ["productId"], where: { tenantId, productId: { in: [...new Set(items.map((i) => i.productId))] } } })).map((g) => g.productId));
  const catalog = withGroups.size ? (await loadCatalog(tenantId)).rows : undefined;
  const out: (Omit<T, "selections"> & { configured?: ConfiguredItem })[] = [];
  for (const { selections, ...it } of items) {
    if (!withGroups.has(it.productId)) { out.push(it); continue; }
    const lp = await loadProduct(tenantId, it.productId, { catalog });
    if (!lp) throw new BillingError("Un plato de la comanda ya no está disponible");
    if (!lp.product.available) throw new BillingError(`«${lp.product.name}» no está disponible`);
    const ev = priceSelection(lp, selections === undefined ? openingSelection(lp.config) : cleanSelections(selections));
    if (ev.errors.length) throw new BillingError(ev.errors[0]!.message);
    out.push({ ...it, configured: { unitPriceCents: ev.unitPriceCents, summary: ev.summary, options: orderOptionRows(ev.rows, lp.consume) } });
  }
  return out;
}
