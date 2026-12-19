"use server";
import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "@/lib/rbac";
import { BillingError } from "@/lib/billing/service";
import { changeTenantPlan, createPlan, reactivateTenant, resetOwnerPassword, setDemoExpiry, suspendTenant } from "@/lib/superadmin/service";
import { confirmReportedPayment, registerPayment, rejectReportedPayment } from "@/lib/subscriptions/service";
import { createDemoTenant, type DemoResult } from "@/lib/superadmin/demo";
import { createClient, reissueOwnerInvite, type ClientResult } from "@/lib/superadmin/onboarding";
import { setTenantModules } from "@/lib/superadmin/modules";
import { convertDemoToReal } from "@/lib/superadmin/convert";
import { createPlanFromTenant, previewPlanUpdate, updatePlan, updateTenantProfile } from "@/lib/superadmin/plans";
import { moduleLabel } from "@/lib/plans/modules";
import { MODULE_KEYS } from "@/lib/superadmin/pure";
import { done, doneOk } from "@/lib/utils/flow";

// REGLA: toda acción empieza con requireSuperAdmin(). Las funciones del servicio vuelven a verificar el rol en la base de datos.
const DASH = "/superadmin/dashboard";
const text = (f: FormData, k: string) => String(f.get(k) ?? "");
const id = (f: FormData) => text(f, "tenantId").replace(/[^\w-]/g, "");
const detail = (tenantId: string) => `/superadmin/tenants/${tenantId}`;
async function guard<T>(path: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (e instanceof BillingError) done(path, e.message); throw e; }
}

export async function suspendTenantAction(form: FormData) {
  const admin = await requireSuperAdmin(); const t = id(form);
  await guard(detail(t), () => suspendTenant({ actorId: admin.id, tenantId: t, reason: text(form, "reason") }));
  revalidatePath(DASH); revalidatePath(detail(t)); doneOk(detail(t), "Establecimiento suspendido y sesiones cerradas");
}
export async function reactivateTenantAction(form: FormData) {
  const admin = await requireSuperAdmin(); const t = id(form);
  await guard(detail(t), () => reactivateTenant({ actorId: admin.id, tenantId: t }));
  revalidatePath(DASH); revalidatePath(detail(t)); doneOk(detail(t), "Establecimiento reactivado");
}
export async function changePlanAction(form: FormData) {
  const admin = await requireSuperAdmin(); const t = id(form);
  await guard(detail(t), () => changeTenantPlan({ actorId: admin.id, tenantId: t, planId: text(form, "planId").replace(/[^\w-]/g, "") }));
  revalidatePath(DASH); revalidatePath(detail(t)); doneOk(detail(t), "Plan actualizado (los datos históricos se conservan)");
}
export async function setDemoExpiryAction(form: FormData) {
  const admin = await requireSuperAdmin(); const t = id(form);
  await guard(detail(t), () => setDemoExpiry({ actorId: admin.id, tenantId: t, day: text(form, "day") }));
  revalidatePath(DASH); revalidatePath(detail(t)); doneOk(detail(t), "Vencimiento actualizado");
}
export async function createPlanAction(form: FormData) {
  const admin = await requireSuperAdmin();
  await guard(DASH, () => createPlan({ actorId: admin.id, raw: {
    name: text(form, "name"), modules: form.getAll("modules").map(String).filter((m) => (MODULE_KEYS as readonly string[]).includes(m)), maxUsers: text(form, "maxUsers"), storageMb: text(form, "storageMb"),
    botMonthlyReplies: text(form, "botMonthlyReplies"), price: text(form, "price") || "0", billingPeriodDays: text(form, "billingPeriodDays") || "30",
  } }));
  revalidatePath(DASH); doneOk(DASH, "Plan creado");
}

export async function confirmPaymentAction(form: FormData) {
  const admin = await requireSuperAdmin(); const t = id(form);
  await guard(detail(t), () => confirmReportedPayment({ actorId: admin.id, invoiceId: text(form, "invoiceId").replace(/[^\w-]/g, "") }));
  revalidatePath(DASH); revalidatePath(detail(t)); doneOk(detail(t), "Pago confirmado y suscripción extendida");
}
export async function rejectPaymentAction(form: FormData) {
  const admin = await requireSuperAdmin(); const t = id(form);
  await guard(detail(t), () => rejectReportedPayment({ actorId: admin.id, invoiceId: text(form, "invoiceId").replace(/[^\w-]/g, ""), reason: text(form, "reason") }));
  revalidatePath(DASH); revalidatePath(detail(t)); doneOk(detail(t), "Pago rechazado");
}
export async function registerPaymentAction(form: FormData) {
  const admin = await requireSuperAdmin(); const t = id(form);
  const method = text(form, "method");
  if (!["YAPE", "PLIN", "TRANSFER", "CARD", "OTHER"].includes(method)) done(detail(t), "Medio de pago inválido");
  await guard(detail(t), () => registerPayment({ actorId: admin.id, invoiceId: text(form, "invoiceId").replace(/[^\w-]/g, ""), method: method as "YAPE", ref: text(form, "ref") }));
  revalidatePath(DASH); revalidatePath(detail(t)); doneOk(detail(t), "Pago registrado y suscripción extendida");
}

type CredState = { error?: string; reset?: { email: string; tempPassword: string } } | undefined;
/** Restablecimiento seguro del propietario: la contraseña temporal se muestra una sola vez. */
export async function resetOwnerPasswordAction(_p: CredState, form: FormData): Promise<CredState> {
  const admin = await requireSuperAdmin();
  try { return { reset: await resetOwnerPassword({ actorId: admin.id, tenantId: id(form) }) }; }
  catch (e) { if (e instanceof BillingError) return { error: e.message }; throw e; }
}

type DemoState = { error?: string; created?: DemoResult } | undefined;
export async function createDemoAction(_p: DemoState, form: FormData): Promise<DemoState> {
  const admin = await requireSuperAdmin();
  try {
    const created = await createDemoTenant(admin.id, {
      name: text(form, "name"), businessType: text(form, "businessType"), adminEmail: text(form, "adminEmail"), adminName: text(form, "adminName"), password: text(form, "password"),
      modules: form.getAll("modules").map(String).filter((m) => (MODULE_KEYS as readonly string[]).includes(m)), expiresAt: text(form, "expiresAt"), maxUsers: text(form, "maxUsers"),
      storageMb: text(form, "storageMb"), botMonthlyReplies: text(form, "botMonthlyReplies"), extraRoles: form.getAll("extraRoles").map(String),
    });
    revalidatePath(DASH);
    return { created };
  } catch (e) {
    if (e instanceof BillingError) return { error: e.message };
    throw e;
  }
}

type ClientState = { error?: string; created?: ClientResult } | undefined;
/** Alta de un cliente real. El propietario recibe un enlace de activación (no se genera ninguna contraseña conocida). */
export async function createClientAction(_p: ClientState, form: FormData): Promise<ClientState> {
  const admin = await requireSuperAdmin();
  try {
    const created = await createClient(admin.id, {
      name: text(form, "name"), businessType: text(form, "businessType"), legalName: text(form, "legalName"), ruc: text(form, "ruc"), address: text(form, "address"), phone: text(form, "phone"),
      ownerName: text(form, "ownerName"), ownerEmail: text(form, "ownerEmail"), ownerPhone: text(form, "ownerPhone"), planId: text(form, "planId"),
      planMode: text(form, "planMode") === "CUSTOM" ? "CUSTOM" : "EXISTING", customPrice: text(form, "customPrice"), customPeriodDays: text(form, "customPeriodDays"), customMaxUsers: text(form, "customMaxUsers"),
      modules: form.getAll("modules").map(String).filter((m) => (MODULE_KEYS as readonly string[]).includes(m)), trialDays: text(form, "trialDays") || undefined, seedSample: form.get("seedSample") === "on",
    });
    revalidatePath(DASH);
    return { created };
  } catch (e) {
    if (e instanceof BillingError) return { error: e.message };
    throw e;
  }
}

type InviteState = { error?: string; invite?: Awaited<ReturnType<typeof reissueOwnerInvite>> } | undefined;
export async function reissueInviteAction(_p: InviteState, form: FormData): Promise<InviteState> {
  const admin = await requireSuperAdmin();
  try { return { invite: await reissueOwnerInvite(admin.id, id(form)) }; }
  catch (e) { if (e instanceof BillingError) return { error: e.message }; throw e; }
}

/** Guarda los módulos del cliente (conjunto final marcado en el panel). Las dependencias se validan en el servidor con mensajes claros. */
export async function setTenantModulesAction(form: FormData) {
  const admin = await requireSuperAdmin(); const t = id(form);
  const r = await guard(detail(t), () => setTenantModules({ actorId: admin.id, tenantId: t, modules: form.getAll("modules").map(String), source: "panel" }));
  revalidatePath(DASH); revalidatePath(detail(t));
  const parts = [r.enabled.length ? `Activados: ${r.enabled.map(moduleLabel).join(", ")}` : "", r.disabled.length ? `Desactivados: ${r.disabled.map(moduleLabel).join(", ")}` : ""].filter(Boolean);
  doneOk(detail(t), `Módulos actualizados. ${parts.join(". ")}.`);
}

/** Convierte una demo en cuenta real: conserva la configuración y borra solo los datos ficticios. Exige confirmación explícita. */
export async function convertDemoAction(form: FormData) {
  const admin = await requireSuperAdmin(); const t = id(form);
  if (form.get("confirm") !== "on") done(detail(t), "Confirma que entiendes que se borrarán los datos de ejemplo");
  const custom = text(form, "planMode") === "CUSTOM"
    ? { price: Number(text(form, "customPrice").replace(",", ".")), periodDays: Number(text(form, "customPeriodDays") || "30"), maxUsers: Number(text(form, "customMaxUsers")) }
    : undefined;
  const r = await guard(detail(t), () => convertDemoToReal({ actorId: admin.id, tenantId: t, planId: custom ? undefined : text(form, "planId").replace(/[^\w-]/g, ""), custom, purgeSample: form.get("purgeSample") === "on" }));
  revalidatePath(DASH); revalidatePath(detail(t)); revalidatePath("/superadmin/clients");
  doneOk(detail(t), `Demo convertida en cuenta real (plan ${r.planName}). Se borraron ${r.families} familias de ejemplo, ${r.children} menores, ${r.products} productos de ejemplo, ${r.sampleDeleted} platos e insumos del catálogo de ejemplo y ${r.staff} usuarios de ejemplo${r.deactivatedStaff ? ` (${r.deactivatedStaff} se desactivaron por tener actividad real)` : ""}.`);
}

// ---------- Edición de planes y de establecimientos (V2-13) ----------
const planRaw = (form: FormData) => ({
  name: text(form, "name"), modules: form.getAll("modules").map(String).filter((m) => (MODULE_KEYS as readonly string[]).includes(m)), maxUsers: text(form, "maxUsers"), storageMb: text(form, "storageMb"),
  botMonthlyReplies: text(form, "botMonthlyReplies"), price: text(form, "price") || "0", billingPeriodDays: text(form, "billingPeriodDays") || "30",
});
const planPath = (planId: string) => `/superadmin/plans/${planId}`;
export type PlanPreviewState = { error?: string; preview?: Awaited<ReturnType<typeof previewPlanUpdate>> } | undefined;

/** Paso 1 de «Editar plan»: vista previa del impacto (no escribe nada). */
export async function previewPlanUpdateAction(_p: PlanPreviewState, form: FormData): Promise<PlanPreviewState> {
  const admin = await requireSuperAdmin();
  try { return { preview: await previewPlanUpdate(admin.id, text(form, "planId").replace(/[^\w-]/g, ""), planRaw(form)) }; }
  catch (e) { if (e instanceof BillingError) return { error: e.message }; throw e; }
}

/** Paso 2: guardar (el servidor vuelve a validar todo; si algo cambió desde la vista previa, lo rechaza con el motivo). */
export async function updatePlanAction(form: FormData) {
  const admin = await requireSuperAdmin();
  const planId = text(form, "planId").replace(/[^\w-]/g, "");
  if (form.get("confirm") !== "on") done(planPath(planId), "Confirma que revisaste el impacto antes de guardar");
  const r = await guard(planPath(planId), () => updatePlan(admin.id, planId, planRaw(form)));
  revalidatePath(DASH);
  doneOk(planPath(planId), r.changed ? `Plan actualizado${r.tenants ? ` (afecta a ${r.tenants} establecimiento${r.tenants === 1 ? "" : "s"})` : ""}` : "Sin cambios");
}

/** Crea un plan REAL con los módulos y límites actuales de la demo (para poder convertirla aunque no haya planes reales). */
export async function createPlanFromTenantAction(form: FormData) {
  const admin = await requireSuperAdmin(); const t = id(form);
  await guard(`${detail(t)}#convertir`, () => createPlanFromTenant(admin.id, t, { name: text(form, "name"), price: text(form, "price") || "0", billingPeriodDays: text(form, "billingPeriodDays") || "30" }));
  revalidatePath(DASH); revalidatePath(detail(t)); doneOk(detail(t), "Plan real creado con la configuración de esta demo: ya puedes elegirlo para convertirla");
}

export async function updateTenantProfileAction(form: FormData) {
  const admin = await requireSuperAdmin(); const t = id(form);
  const limit = (k: string) => (form.has(k) ? text(form, k) : undefined);
  await guard(detail(t), () => updateTenantProfile(admin.id, t, { name: text(form, "name"), legalName: text(form, "legalName"), ruc: text(form, "ruc"), address: text(form, "address"), phone: text(form, "phone"),
    maxUsers: limit("maxUsers"), storageMb: limit("storageMb"), botMonthlyReplies: limit("botMonthlyReplies") }));
  revalidatePath(DASH); revalidatePath(detail(t)); doneOk(detail(t), "Datos del establecimiento actualizados");
}
