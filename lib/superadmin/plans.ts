import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import { BillingError, retryBusy, type Tx } from "@/lib/billing/service";
import { audit, auditChange } from "@/lib/audit";
import { explainSet, moduleSet, sortModules, storedModules, type ModuleKey } from "@/lib/plans/modules";
import { syncSubscription } from "@/lib/subscriptions/service";
import { assertSuperAdmin } from "./service";
import { auditModuleChanges } from "./modules";
import { planSchema } from "./pure";
import { diffPlan, type PlanFields } from "./plan-diff";

/**
 * Edición de planes y de los datos clave de un establecimiento (SuperAdmin). Todo se vuelve a validar en el servidor, se hace en transacción y queda auditado.
 * Editar un plan afecta a TODOS los establecimientos que lo usan: sus módulos se sincronizan (auditados módulo por módulo) y, si cambia el precio, los cobros
 * pendientes con el importe anterior se anulan (el ciclo genera el nuevo). Nunca se borran datos históricos.
 */
const TX = { maxWait: 10_000, timeout: 60_000 } as const;
// Lo que llega del formulario es una lista EXPLÍCITA (V2-16): se normaliza con storedModules antes de compararla, para que no herede Cuentas/Carta/Cocina
const fieldsOf = (p: { name: string; priceCents: number; billingPeriodDays: number; maxUsers: number; storageMb: number; botMonthlyReplies: number; modules: unknown }): PlanFields =>
  ({ name: p.name, priceCents: p.priceCents, billingPeriodDays: p.billingPeriodDays, maxUsers: p.maxUsers, storageMb: p.storageMb, botMonthlyReplies: p.botMonthlyReplies, modules: sortModules(moduleSet(p.modules)) });

async function usersOver(q: Pick<Tx, "tenant" | "user">, planId: string, maxUsers: number) {
  const tenants = await q.tenant.findMany({ where: { planId }, select: { id: true, name: true } });
  const counts = await Promise.all(tenants.map(async (t) => ({ ...t, active: await q.user.count({ where: { tenantId: t.id, isActive: true } }) })));
  return { tenants: counts, over: counts.filter((t) => t.active > maxUsers) };
}

/** Vista previa de la edición: qué cambia, a qué establecimientos afecta y si algo lo impide. No escribe nada. */
export async function previewPlanUpdate(actorId: string, planId: string, raw: unknown) {
  await assertSuperAdmin(actorId);
  const plan = await db.plan.findFirst({ where: { id: planId } });
  if (!plan) throw new BillingError("Plan no encontrado");
  const p = planSchema.safeParse(raw);
  if (!p.success) throw new BillingError(p.error.issues[0]?.message ?? "Revisa los datos del plan");
  if (p.data.name !== plan.name && (await db.plan.findFirst({ where: { name: p.data.name }, select: { id: true } }))) throw new BillingError("Ya existe un plan con ese nombre");
  const diff = diffPlan(fieldsOf(plan), fieldsOf({ ...p.data, modules: storedModules(p.data.modules as ModuleKey[]) }));
  const { tenants, over } = await usersOver(db, planId, p.data.maxUsers);
  return { planName: plan.name, isDemo: plan.isDemo, fields: diff.fields, modulesAdded: diff.modulesAdded, modulesRemoved: diff.modulesRemoved, priceChanged: diff.priceChanged, empty: diff.empty,
    tenants: tenants.map((t) => ({ id: t.id, name: t.name, active: t.active })), blocked: over.map((t) => `${t.name} tiene ${t.active} usuarios activos (el plan quedaría en ${p.data.maxUsers})`) };
}

export async function updatePlan(actorId: string, planId: string, raw: unknown, now = new Date()) {
  await assertSuperAdmin(actorId);
  const p = planSchema.safeParse(raw);
  if (!p.success) throw new BillingError(p.error.issues[0]?.message ?? "Revisa los datos del plan");
  const errs = explainSet(p.data.modules as ModuleKey[]);
  if (errs.length) throw new BillingError(`Módulos inconsistentes: ${errs.join(" ")}`);
  const result = await retryBusy(() => db.$transaction(async (tx: Tx) => {
    const plan = await tx.plan.findFirst({ where: { id: planId } });
    if (!plan) throw new BillingError("Plan no encontrado");
    if (p.data.name !== plan.name && (await tx.plan.findFirst({ where: { name: p.data.name }, select: { id: true } }))) throw new BillingError("Ya existe un plan con ese nombre");
    const { tenants, over } = await usersOver(tx, planId, p.data.maxUsers);
    if (over.length) throw new BillingError(`No se puede bajar el máximo de usuarios: ${over.map((t) => `${t.name} tiene ${t.active} activos`).join("; ")}. Desactiva usuarios o cámbialos de plan antes`);
    const diff = diffPlan(fieldsOf(plan), fieldsOf({ ...p.data, modules: storedModules(p.data.modules as ModuleKey[]) }));
    if (diff.empty) return { changed: false, tenants: 0, diff: null };
    const updated = await tx.plan.update({ where: { id: planId }, data: { ...p.data, modules: storedModules(p.data.modules as ModuleKey[]), whatsappEnabled: p.data.modules.includes("WHATSAPP") } });
    // los establecimientos del plan reciben sus módulos (como al cambiar de plan) y su suscripción se ajusta al precio nuevo
    for (const t of await tx.tenant.findMany({ where: { planId }, select: { id: true, modules: true } })) {
      if (diff.modulesAdded.length || diff.modulesRemoved.length) {
        await tx.tenant.updateMany({ where: { id: t.id }, data: { modules: storedModules(p.data.modules as ModuleKey[]) as never } });
        await auditModuleChanges(tx, { tenantId: t.id, actorId, before: moduleSet(t.modules), after: new Set(p.data.modules as ModuleKey[]), source: "plan" });
      }
      if (diff.priceChanged) {
        await tx.saasInvoice.updateMany({ where: { tenantId: t.id, planId, status: "PENDING", amountCents: { not: updated.priceCents } }, data: { status: "VOID" } });
        await syncSubscription(tx, t.id, updated, now);
      }
    }
    return { changed: true, tenants: tenants.length, diff };
  }, TX));
  // el plan es global (sin establecimiento): el detalle antes → después va en los metadatos de la auditoría
  if (result.changed && "diff" in result && result.diff) {
    const d = result.diff;
    await audit({ tenantId: null, actorId, action: "superadmin.plan.update", entity: "Plan", entityId: planId, metadata: {
      cambios: d.fields.map((x) => `${x.label}: ${x.before} → ${x.after}`).join("; ").slice(0, 900) || "—",
      modulosAgregados: d.modulesAdded.join(",") || "—", modulosQuitados: d.modulesRemoved.join(",") || "—", establecimientos: result.tenants } });
  }
  return { changed: result.changed, tenants: result.tenants };
}

/** Plan REAL nuevo a partir de la configuración actual de una demo (módulos y límites), para poder convertirla aunque aún no existan planes reales. */
export const planFromTenantSchema = z.object({
  name: z.string().trim().min(2, "Escribe el nombre del plan").max(60),
  price: z.coerce.number().min(0).max(1_000_000),
  billingPeriodDays: z.coerce.number().int().min(1).max(366).default(30),
});
export async function createPlanFromTenant(actorId: string, tenantId: string, raw: unknown) {
  await assertSuperAdmin(actorId);
  const p = planFromTenantSchema.safeParse(raw);
  if (!p.success) throw new BillingError(p.error.issues[0]?.message ?? "Revisa los datos del plan");
  const t = await db.tenant.findFirst({ where: { id: tenantId }, include: { plan: true } });
  if (!t) throw new BillingError("Establecimiento no encontrado");
  if (await db.plan.findFirst({ where: { name: p.data.name }, select: { id: true } })) throw new BillingError("Ya existe un plan con ese nombre");
  const modules = sortModules(moduleSet(t.modules));
  const errs = explainSet(modules);
  if (errs.length) throw new BillingError(`Los módulos actuales de la demo son inconsistentes: ${errs.join(" ")}`);
  const plan = await retryBusy(() => db.plan.create({ data: { name: p.data.name, priceCents: Math.round(p.data.price * 100), billingPeriodDays: p.data.billingPeriodDays, modules: storedModules(modules), maxUsers: t.plan.maxUsers, storageMb: t.plan.storageMb, botMonthlyReplies: t.plan.botMonthlyReplies, whatsappEnabled: modules.includes("WHATSAPP"), automationsEnabled: modules.includes("AUTOMATIONS"), reportsEnabled: modules.includes("REPORTS"), isDemo: false } }));
  await audit({ tenantId: null, actorId, action: "superadmin.plan.create", entity: "Plan", entityId: plan.id, metadata: { name: plan.name, fromTenant: tenantId } });
  return plan.id;
}

/** Datos clave del establecimiento. Los límites solo se editan aquí si su plan es EXCLUSIVO (p. ej. el de una demo); si es compartido, se edita el plan. */
export const tenantProfileSchema = z.object({
  name: z.string().trim().min(3, "El nombre debe tener al menos 3 caracteres").max(80),
  legalName: z.string().trim().max(120).optional().transform((v) => v || null),
  ruc: z.string().trim().optional().transform((v) => v || null).refine((v) => v === null || /^(10|15|17|20)\d{9}$/.test(v), { message: "RUC inválido (11 dígitos)" }),
  address: z.string().trim().max(200).optional().transform((v) => v || null),
  phone: z.string().trim().optional().transform((v) => v || null).refine((v) => v === null || /^[0-9+\s()-]{6,20}$/.test(v), { message: "Teléfono inválido" }),
  maxUsers: z.coerce.number().int().min(1).max(500).optional(),
  storageMb: z.coerce.number().int().min(10).max(1_000_000).optional(),
  botMonthlyReplies: z.coerce.number().int().min(0).max(1_000_000).optional(),
});
export async function updateTenantProfile(actorId: string, tenantId: string, raw: unknown) {
  await assertSuperAdmin(actorId);
  const p = tenantProfileSchema.safeParse(raw);
  if (!p.success) throw new BillingError(p.error.issues[0]?.message ?? "Revisa los datos");
  const d = p.data;
  const out = await retryBusy(() => db.$transaction(async (tx: Tx) => {
    const t = await tx.tenant.findFirst({ where: { id: tenantId }, include: { plan: true } });
    if (!t) throw new BillingError("Establecimiento no encontrado");
    if (d.ruc && d.ruc !== t.ruc && (await tx.tenant.findFirst({ where: { ruc: d.ruc, id: { not: t.id } }, select: { id: true } }))) throw new BillingError("Ese RUC ya pertenece a otro establecimiento");
    const before = { name: t.name, legalName: t.legalName, ruc: t.ruc, address: t.address, phone: t.phone };
    await tx.tenant.updateMany({ where: { id: t.id }, data: { name: d.name, legalName: d.legalName, ruc: d.ruc, address: d.address, phone: d.phone } });
    const wantsLimits = d.maxUsers !== undefined || d.storageMb !== undefined || d.botMonthlyReplies !== undefined;
    let limits: { before: Record<string, number>; after: Record<string, number> } | null = null;
    if (wantsLimits) {
      const shared = await tx.tenant.count({ where: { planId: t.planId } });
      if (shared > 1) throw new BillingError(`Los límites vienen del plan «${t.plan.name}», que comparten ${shared} establecimientos: edítalo en Planes o cambia a este cliente de plan`);
      const next = { maxUsers: d.maxUsers ?? t.plan.maxUsers, storageMb: d.storageMb ?? t.plan.storageMb, botMonthlyReplies: d.botMonthlyReplies ?? t.plan.botMonthlyReplies };
      const active = await tx.user.count({ where: { tenantId: t.id, isActive: true } });
      if (next.maxUsers < active) throw new BillingError(`El establecimiento tiene ${active} usuarios activos: el máximo no puede ser menor`);
      await tx.plan.update({ where: { id: t.planId }, data: next });
      limits = { before: { maxUsers: t.plan.maxUsers, storageMb: t.plan.storageMb, botMonthlyReplies: t.plan.botMonthlyReplies }, after: next };
    }
    return { before, after: { name: d.name, legalName: d.legalName, ruc: d.ruc, address: d.address, phone: d.phone }, limits, planId: t.planId };
  }, TX));
  await auditChange({ tenantId, actorId, action: "superadmin.tenant.update", entity: "Tenant", entityId: tenantId, before: out.before, after: out.after, always: true });
  if (out.limits) await auditChange({ tenantId, actorId, action: "superadmin.tenant.limits", entity: "Plan", entityId: out.planId, before: out.limits.before, after: out.limits.after, always: true });
}
