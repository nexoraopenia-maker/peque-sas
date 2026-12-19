import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { BillingError, retryBusy, type Tx } from "@/lib/billing/service";
import { hashPassword } from "@/lib/auth/password";
import { INVITE_TTL_HOURS, issueInvite } from "@/lib/auth/invite";
import { audit } from "@/lib/audit";
import { sendEmail, inviteEmail, type EmailResult } from "@/lib/email/resend";
import { syncSubscription } from "@/lib/subscriptions/service";
import { addDays } from "@/lib/subscriptions/pure";
import { assertSuperAdmin } from "./service";
import { auditModuleChanges } from "./modules";
import { explainSet, isModuleKey, moduleSet, sortModules, storedModules } from "@/lib/plans/modules";
import { clientSchema, waDigits, waLink } from "./client-pure";
import { DEMO_PACKAGES, DEMO_RATES, DEMO_SPACES } from "./pure";

const TX = { maxWait: 10_000, timeout: 60_000 } as const;
export type EmailStatus = "SENT" | "NOT_CONFIGURED" | "FAILED";
export type SampleCounts = { rates: number; packages: number; spaces: number };
export type ClientResult = { sample: SampleCounts | null; tenantId: string; tenantName: string; ownerEmail: string; inviteUrl: string; expiresAt: string; emailStatus: EmailStatus; emailDetail?: string; whatsappUrl: string | null; trialEndsAt: string | null };

/** Configuración típica de ejemplo (editable después): tarifas y cuponeras de ludoteca, y espacios para reservas. Solo de los módulos activos; nunca familias. */
export async function seedExampleConfig(tx: Tx, tenantId: string, modules: string[]): Promise<SampleCounts> {
  const out = { rates: 0, packages: 0, spaces: 0 };
  if (modules.includes("PLAYGROUND")) {
    await tx.playgroundRate.createMany({ data: DEMO_RATES.map((r) => ({ tenantId, ...r })) }); out.rates = DEMO_RATES.length;
    await tx.prepaidPackage.createMany({ data: DEMO_PACKAGES.map((x) => ({ tenantId, ...x })) }); out.packages = DEMO_PACKAGES.length;
  }
  if (modules.includes("RESERVATIONS")) { await tx.reservationSpace.createMany({ data: DEMO_SPACES.map((s) => ({ tenantId, ...s })) }); out.spaces = DEMO_SPACES.length; }
  return out;
}

const appUrl = () => {
  const u = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (!u) throw new BillingError("Falta configurar APP_URL: no se puede generar el enlace de activación");
  return u;
};
const status = (r: EmailResult): { s: EmailStatus; d?: string } => (r.ok ? { s: "SENT" } : { s: r.reason, d: r.reason === "FAILED" ? r.detail : undefined });

async function deliver(i: { to: string; ownerName: string; tenantName: string; link: string; key: string }) {
  const m = inviteEmail({ ownerName: i.ownerName, tenantName: i.tenantName, link: i.link, hours: INVITE_TTL_HOURS });
  return status(await sendEmail({ to: i.to, ...m, idempotencyKey: i.key }));
}
const waMessage = (name: string, tenant: string, link: string) => `Hola ${name}, creamos tu cuenta de ${tenant} en PequesSaaS. Actívala y elige tu contraseña aquí (un solo uso, vence en ${INVITE_TTL_HOURS} h): ${link}`;

/**
 * Alta de un establecimiento REAL. En UNA transacción: establecimiento (ACTIVE), propietario sin contraseña utilizable, suscripción según el plan
 * (con prueba si el plan es de pago) e invitación de activación. Nadie conoce una contraseña: el propietario la elige al abrir el enlace.
 * El correo es opcional (si Resend no está configurado o falla, el enlace sigue siendo copiable); nunca bloquea el alta.
 */
export async function createClient(actorId: string, raw: unknown, now = new Date()): Promise<ClientResult> {
  await assertSuperAdmin(actorId);
  try { return await createClientChecked(actorId, raw, now); }
  catch (e) {
    // V2-16: también queda auditado el alta RECHAZADA (solo el motivo, sin datos personales), para saber por qué no se pudo dar de alta a un cliente
    if (e instanceof BillingError) await audit({ tenantId: null, actorId, action: "superadmin.client.create_rejected", entity: "Tenant", metadata: { reason: e.message.slice(0, 200), planMode: (raw as { planMode?: string } | null)?.planMode === "CUSTOM" ? "CUSTOM" : "EXISTING" } });
    throw e;
  }
}

async function createClientChecked(actorId: string, raw: unknown, now: Date): Promise<ClientResult> {
  const p = clientSchema.safeParse(raw);
  if (!p.success) throw new BillingError(p.error.issues[0]?.message ?? "Revisa los datos del formulario");
  const d = p.data;
  const base = appUrl();

  // Plan existente (comercial) o plan A MEDIDA con exactamente los módulos marcados (se crea dentro de la transacción del alta)
  let plan: { id: string; name: string; priceCents: number; isDemo: boolean };
  let modules: string[];
  let customPlan: Parameters<Tx["plan"]["create"]>[0]["data"] | null = null;
  if (d.planMode === "CUSTOM") {
    modules = sortModules(d.modules);
    const depErr = explainSet(d.modules);
    if (depErr.length) throw new BillingError(depErr.join(" "));
    const id = randomUUID();
    plan = { id, name: `A medida · ${d.name} · ${id.slice(0, 6)}`, priceCents: Math.round((d.customPrice ?? 0) * 100), isDemo: false };
    customPlan = { id, name: plan.name, priceCents: plan.priceCents, billingPeriodDays: d.customPeriodDays, maxUsers: d.customMaxUsers, modules: storedModules(d.modules),
      whatsappEnabled: d.modules.includes("WHATSAPP"), automationsEnabled: d.modules.includes("AUTOMATIONS"), reportsEnabled: d.modules.includes("REPORTS") };
  } else {
    const found = await db.plan.findUnique({ where: { id: d.planId! } });
    if (!found || found.isDemo) throw new BillingError("Elige un plan comercial (los planes demo son solo para demostraciones) o crea uno a medida");
    plan = found;
    const planModules = [...moduleSet(found.modules)] as string[];
    modules = d.modules.length ? d.modules : planModules;
    const depErr = explainSet(modules.filter(isModuleKey));
    if (depErr.length) throw new BillingError(depErr.join(" "));
    const outside = modules.filter((m) => !planModules.includes(m));
    if (outside.length) throw new BillingError("Algunos módulos elegidos no están incluidos en el plan: elige otro plan o crea uno a medida");
    if (!modules.length) throw new BillingError("El plan no incluye módulos: configúralo antes de crear el cliente");
  }
  if (await db.user.findFirst({ where: { email: d.ownerEmail }, select: { id: true } })) throw new BillingError("Ese correo ya está registrado");
  if (d.ruc && await db.tenant.findFirst({ where: { ruc: d.ruc }, select: { id: true } })) throw new BillingError("Ya existe un establecimiento con ese RUC");

  const tenantId = randomUUID(), userId = randomUUID();
  // Contraseña aleatoria que nadie conoce: la cuenta solo se abre con la invitación
  const unusable = await hashPassword(randomBytes(32).toString("base64url"));
  let token = "", expiresAt = now;
  let sample: SampleCounts | null = null;
  try {
    await retryBusy(() => db.$transaction(async (tx: Tx) => {
      if (customPlan) await tx.plan.create({ data: customPlan });
      await tx.tenant.create({ data: { id: tenantId, name: d.name, businessType: d.businessType, status: "ACTIVE", planId: plan.id, modules: storedModules(modules.filter(isModuleKey)), legalName: d.legalName, ruc: d.ruc, address: d.address, phone: d.phone, provisionedById: actorId } });
      await auditModuleChanges(tx, { tenantId, actorId, before: [], after: modules.filter(isModuleKey), source: "alta" });
      if (d.seedSample) sample = await seedExampleConfig(tx, tenantId, modules);
      await tx.user.create({ data: { id: userId, tenantId, email: d.ownerEmail, name: d.ownerName, role: "OWNER", passwordHash: unusable, mustChangePassword: true } });
      await syncSubscription(tx, tenantId, { id: plan.id, priceCents: plan.priceCents, isDemo: plan.isDemo }, now);
      // Prueba personalizada (el valor por defecto de la suscripción es el de la Fase 17)
      if (plan.priceCents > 0) await tx.subscription.updateMany({ where: { tenantId }, data: { currentPeriodEnd: addDays(now, d.trialDays) } });
      ({ token, expiresAt } = await issueInvite(tx, { tenantId, userId, createdById: actorId, now }));
    }, TX));
  } catch (e) {
    if (/UNIQUE|constraint/i.test(e instanceof Error ? e.message : "")) throw new BillingError("Ese correo o RUC ya está registrado");
    throw e;
  }
  if (customPlan) await audit({ tenantId: null, actorId, action: "superadmin.plan.create", entity: "Plan", entityId: plan.id, metadata: { name: plan.name, custom: true, forTenant: tenantId } });
  await audit({ tenantId, actorId, action: "superadmin.client.create", entity: "Tenant", entityId: tenantId, metadata: { plan: plan.name, planMode: d.planMode, modules: modules.join(","), trialDays: plan.priceCents > 0 ? d.trialDays : 0 } });

  const link = `${base}/activate/${token}`;
  const mail = await deliver({ to: d.ownerEmail, ownerName: d.ownerName, tenantName: d.name, link, key: `invite-${tenantId}` });
  const wa = waDigits(d.ownerPhone);
  return {
    sample, tenantId, tenantName: d.name, ownerEmail: d.ownerEmail, inviteUrl: link, expiresAt: expiresAt.toISOString(),
    emailStatus: mail.s, emailDetail: mail.d, whatsappUrl: wa ? waLink(wa, waMessage(d.ownerName, d.name, link)) : null,
    trialEndsAt: plan.priceCents > 0 ? addDays(now, d.trialDays).toISOString() : null,
  };
}

/** Nueva invitación para el propietario que aún no activó su cuenta (la anterior queda revocada). */
export async function reissueOwnerInvite(actorId: string, tenantId: string, now = new Date()): Promise<{ inviteUrl: string; expiresAt: string; emailStatus: EmailStatus; emailDetail?: string; ownerEmail: string }> {
  await assertSuperAdmin(actorId);
  const base = appUrl();
  const owner = await db.user.findFirst({ where: { tenantId, role: "OWNER" }, orderBy: { createdAt: "asc" }, include: { tenant: { select: { name: true, status: true } } } });
  if (!owner || !owner.tenant) throw new BillingError("Establecimiento no encontrado");
  if (!owner.mustChangePassword) throw new BillingError("El propietario ya activó su cuenta. Si olvidó su contraseña, usa «Restablecer contraseña».");
  if (owner.tenant.status === "SUSPENDED") throw new BillingError("El establecimiento está suspendido");
  const { token, expiresAt } = await retryBusy(() => db.$transaction((tx: Tx) => issueInvite(tx, { tenantId, userId: owner.id, createdById: actorId, now }), TX));
  await audit({ tenantId, actorId, action: "superadmin.client.reinvite", entity: "User", entityId: owner.id });
  const link = `${base}/activate/${token}`;
  const mail = await deliver({ to: owner.email, ownerName: owner.name, tenantName: owner.tenant.name, link, key: `invite-${owner.id}-${now.getTime()}` });
  return { inviteUrl: link, expiresAt: expiresAt.toISOString(), emailStatus: mail.s, emailDetail: mail.d, ownerEmail: owner.email };
}
