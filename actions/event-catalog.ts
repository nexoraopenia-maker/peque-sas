"use server";
import { revalidatePath } from "next/cache";
import { requireModule, requirePermission } from "@/lib/rbac";
import { BillingError } from "@/lib/billing/service";
import { parseSoles } from "@/lib/billing/money";
import { savePackage, saveExtra, setCatalogActive } from "@/lib/reservations/events";
import { done, doneOk } from "@/lib/utils/flow";
import { audit } from "@/lib/audit";

const BACK = "/reservations/catalog";
const text = (f: FormData, k: string, max = 300) => String(f.get(k) ?? "").trim().slice(0, max);

async function run<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (e instanceof BillingError) done(BACK, e.message); throw e; }
}

/** Catálogo de paquetes y extras: lo administra el propietario o el administrador (settings:limited), como los espacios de reserva. */
export async function savePackageAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("settings:limited");
  const price = parseSoles(text(form, "price") || "0");
  if (price === null) done(BACK, "Precio inválido (máx. 2 decimales)");
  const pct = Number(text(form, "advancePercent") || "0");
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) done(BACK, "El adelanto sugerido debe estar entre 0 y 100 %");
  const id = await run(() => savePackage(tenantId, {
    id: text(form, "id", 64) || undefined, name: text(form, "name", 80), serviceType: text(form, "serviceType", 20), basePriceCents: price,
    durationMinutes: Number(form.get("duration") || 120), includedGuests: Number(form.get("guests") || 0), advanceBp: Math.round(pct * 100),
    checklist: text(form, "checklist", 2000).split(/\r?\n/),
  }));
  await audit({ tenantId, actorId: user.id, action: "reservation.package.save", entity: "EventPackage", entityId: id });
  revalidatePath(BACK);
  doneOk(BACK, "Paquete guardado.");
}

export async function saveExtraAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("settings:limited");
  const price = parseSoles(text(form, "price") || "0");
  if (price === null) done(BACK, "Precio inválido (máx. 2 decimales)");
  const kit = [1, 2, 3, 4].flatMap((n) => { const productId = text(form, `kitProduct${n}`, 64), quantity = Number(form.get(`kitQty${n}`) || 0); return productId && quantity > 0 ? [{ productId, quantity }] : []; });
  const id = await run(() => saveExtra(tenantId, { id: text(form, "id", 64) || undefined, name: text(form, "name", 80), priceCents: price, unit: text(form, "unit", 12), kit }));
  await audit({ tenantId, actorId: user.id, action: "reservation.extra.save", entity: "EventExtra", entityId: id, metadata: { kitItems: kit.length } });
  revalidatePath(BACK);
  doneOk(BACK, "Extra guardado.");
}

export async function setCatalogActiveAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("settings:limited");
  const kind = text(form, "kind", 10) === "PACKAGE" ? "PACKAGE" : "EXTRA", id = text(form, "id", 64), active = form.get("active") === "1";
  await run(() => setCatalogActive(tenantId, kind, id, active));
  await audit({ tenantId, actorId: user.id, action: active ? "reservation.catalog.enable" : "reservation.catalog.disable", entity: kind === "PACKAGE" ? "EventPackage" : "EventExtra", entityId: id });
  revalidatePath(BACK);
  doneOk(BACK, active ? "Activado." : "Desactivado: ya no se ofrece en reservas nuevas (las existentes no cambian).");
}
