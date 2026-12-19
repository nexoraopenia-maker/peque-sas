"use server";
import { revalidatePath } from "next/cache";
import { requireModule, requirePermission } from "@/lib/rbac";
import { BillingError } from "@/lib/billing/service";
import { done, doneOk } from "@/lib/utils/flow";
import { seedDemoMenu } from "@/lib/menu/demo";
import { addConflict, deleteGroup, deleteOption, removeConflict, saveGroup, saveMenuProduct, saveOption, saveSettings, setMenuVisible } from "@/lib/menu/service";

const text = (f: FormData, k: string, max = 300) => String(f.get(k) ?? "").trim().slice(0, max);
const id = (f: FormData, k: string) => text(f, k, 64).replace(/[^\w-]/g, "");
const MENU = "/menu";
const LOOK = `${MENU}?tab=apariencia`;
const one = (p: string) => `${MENU}/${p}`;
async function run<T>(back: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (e instanceof BillingError) done(back, e.message); throw e; }
}
async function guard() { await requireModule("MENU"); return requirePermission("menu:manage"); }

export async function saveMenuSettingsAction(form: FormData) {
  const { user, tenantId } = await guard();
  await run(LOOK, () => saveSettings(tenantId, user.id, { slug: form.get("slug"), enabled: form.get("enabled") === "on", title: form.get("title"), tagline: form.get("tagline"), primaryColor: form.get("primaryColor"), accentColor: form.get("accentColor"), orderingEnabled: form.get("orderingEnabled") === "on", takeawayEnabled: form.get("takeawayEnabled") === "on", contactPhone: form.get("contactPhone"), note: form.get("note") }));
  revalidatePath(MENU);
  doneOk(LOOK, "Ajustes de la carta guardados");
}

export async function seedDemoMenuAction() {
  const { user, tenantId } = await guard();
  const r = await run(LOOK, () => seedDemoMenu(tenantId, user.id));
  revalidatePath(MENU); revalidatePath("/products");
  const skipped = r.skipped.length ? `. No se crearon (falta la migración 0032): ${r.skipped.join(", ")}` : "";
  doneOk(MENU, r.created.length ? `Carta de ejemplo creada: ${r.created.join(", ")}${skipped}` : `La carta de ejemplo ya existía${skipped}`);
}

export async function saveMenuProductAction(form: FormData) {
  const { user, tenantId } = await guard();
  await run(MENU, () => saveMenuProduct(tenantId, user.id, id(form, "productId"), { visible: form.get("visible") === "on", featured: form.get("featured") === "on", template: text(form, "template", 20), allowHalves: form.get("allowHalves") === "on", promoLabel: form.get("promoLabel"), promoPrice: form.get("promoPrice") }));
  revalidatePath(MENU);
  doneOk(MENU, "Producto de la carta guardado");
}

/** Estado de las acciones de la lista de /menu: no redirigen, para que la tarjeta muestre «Guardando… / Guardado» o el error en su sitio. */
export type MenuRowState = { ok: true; message: string } | { ok: false; error: string } | undefined;
const fail = (e: unknown): MenuRowState => { if (e instanceof BillingError) return { ok: false, error: e.message }; throw e; };

export async function toggleMenuVisibleAction(productId: string, visible: boolean): Promise<MenuRowState> {
  const { user, tenantId } = await guard();
  try { await setMenuVisible(tenantId, user.id, String(productId).replace(/[^\w-]/g, "").slice(0, 64), visible === true); }
  catch (e) { return fail(e); }
  revalidatePath(MENU);
  return { ok: true, message: visible ? "Publicado" : "Oculto" };
}

export async function saveMenuProductPanelAction(_prev: MenuRowState, form: FormData): Promise<MenuRowState> {
  const { user, tenantId } = await guard();
  try {
    await saveMenuProduct(tenantId, user.id, id(form, "productId"), { visible: form.get("visible") === "on", featured: form.get("featured") === "on", template: text(form, "template", 20), allowHalves: form.get("allowHalves") === "on", promoLabel: form.get("promoLabel"), promoPrice: form.get("promoPrice") });
  } catch (e) { return fail(e); }
  revalidatePath(MENU);
  return { ok: true, message: "Cambios guardados" };
}

export async function saveGroupAction(form: FormData) {
  const { user, tenantId } = await guard();
  const pid = id(form, "productId"), back = one(pid);
  await run(back, () => saveGroup(tenantId, user.id, pid, id(form, "groupId") || null, { name: form.get("name"), minSelect: form.get("minSelect"), maxSelect: form.get("maxSelect"), allowHalves: form.get("allowHalves") === "on" }));
  revalidatePath(back);
  doneOk(back, "Grupo guardado");
}
export async function deleteGroupAction(form: FormData) {
  const { user, tenantId } = await guard();
  const pid = id(form, "productId"), back = one(pid);
  await run(back, () => deleteGroup(tenantId, user.id, id(form, "groupId")));
  revalidatePath(back);
  doneOk(back, "Grupo eliminado de la carta (los pedidos anteriores conservan lo que se eligió)");
}
export async function saveOptionAction(form: FormData) {
  const { user, tenantId } = await guard();
  const pid = id(form, "productId"), back = one(pid);
  await run(back, () => saveOption(tenantId, user.id, id(form, "groupId"), id(form, "optionId") || null, { name: form.get("name"), price: form.get("price"), includedQty: form.get("includedQty"), maxQty: form.get("maxQty"), isRequired: form.get("isRequired") === "on", isActive: form.get("isActive") === "on", presetKey: form.get("presetKey"), consumeProductId: form.get("consumeProductId"), consumeQty: form.get("consumeQty") }));
  revalidatePath(back);
  doneOk(back, "Opción guardada");
}
export async function deleteOptionAction(form: FormData) {
  const { user, tenantId } = await guard();
  const pid = id(form, "productId"), back = one(pid);
  await run(back, () => deleteOption(tenantId, user.id, id(form, "optionId")));
  revalidatePath(back);
  doneOk(back, "Opción eliminada");
}
export async function addConflictAction(form: FormData) {
  const { user, tenantId } = await guard();
  const pid = id(form, "productId"), back = one(pid);
  await run(back, () => addConflict(tenantId, user.id, id(form, "a"), id(form, "b")));
  revalidatePath(back);
  doneOk(back, "Incompatibilidad agregada");
}
export async function removeConflictAction(form: FormData) {
  const { user, tenantId } = await guard();
  const pid = id(form, "productId"), back = one(pid);
  await run(back, () => removeConflict(tenantId, user.id, id(form, "conflictId")));
  revalidatePath(back);
  doneOk(back, "Incompatibilidad quitada");
}
