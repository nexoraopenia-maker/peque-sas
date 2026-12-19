"use server";
import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/rbac";
import { BillingError } from "@/lib/billing/errors";
import { done, doneOk } from "@/lib/utils/flow";
import { removeLogo, resetBrandColors, saveBrandColors, saveLogoBytes, saveLogoUrl, MAX_LOGO_BYTES } from "@/lib/branding/service";

/** Marca blanca (V2-12): solo quien gestiona la configuración del establecimiento. El tenant sale SIEMPRE de la sesión. */
const BACK = "/settings/branding";
async function run(fn: () => Promise<unknown>) { try { await fn(); } catch (e) { if (e instanceof BillingError) done(BACK, e.message); throw e; } }
const refresh = () => { revalidatePath("/", "layout"); };

export async function saveBrandColorsAction(form: FormData) {
  const { user, tenantId } = await requirePermission("settings:manage");
  await run(() => saveBrandColors(tenantId, user.id, form.get("primaryColor"), form.get("accentColor")));
  refresh(); doneOk(BACK, "Colores guardados: ya se ven en todo el sistema");
}

export async function resetBrandColorsAction() {
  const { user, tenantId } = await requirePermission("settings:manage");
  await run(() => resetBrandColors(tenantId, user.id));
  refresh(); doneOk(BACK, "Se restauraron los colores de PequesSaaS");
}

export async function uploadLogoAction(form: FormData) {
  const { user, tenantId } = await requirePermission("settings:manage");
  const file = form.get("logo");
  if (!(file instanceof Blob) || file.size === 0) done(BACK, "Elige una imagen");
  if ((file as Blob).size > MAX_LOGO_BYTES * 4) done(BACK, "La imagen es demasiado grande");      // corte previo: ni se lee
  await run(async () => saveLogoBytes(tenantId, user.id, new Uint8Array(await (file as Blob).arrayBuffer())));
  refresh(); doneOk(BACK, "Logo guardado");
}

export async function setLogoUrlAction(form: FormData) {
  const { user, tenantId } = await requirePermission("settings:manage");
  await run(() => saveLogoUrl(tenantId, user.id, form.get("logoUrl")));
  refresh(); doneOk(BACK, "Logo guardado (desde la dirección indicada)");
}

export async function removeLogoAction() {
  const { user, tenantId } = await requirePermission("settings:manage");
  await run(() => removeLogo(tenantId, user.id));
  refresh(); doneOk(BACK, "Logo quitado");
}
