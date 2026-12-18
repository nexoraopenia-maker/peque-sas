import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { audit } from "@/lib/audit";
import { BillingError, createSaleInTx, grantPrepaidMinutes, transact, type Payment, type Tx } from "@/lib/billing/service";
import { limaDate } from "@/lib/utils/date";
import { spendPoints } from "@/lib/marketing/loyalty";
import {
  addDays, bestFrequencyRule, endDate, membershipState, pickMembership, usableToday, validatePlan, validateReward, validateRule,
  type MembershipLike, type MembershipState, type PlanInput, type RewardKind,
} from "./pure";

/** Membresías, paquetes, recompensas y beneficios por frecuencia (migración 0029). Sin ella nada de esto se usa y el cobro de ludoteca sigue como siempre. */
export const membershipsReady = (q?: unknown) => tableExists("Membership", q as never);
export const MEMBERSHIPS_HINT = "Falta aplicar la migración 0029 en la base de datos: las membresías aún no están disponibles";
async function need() { if (!(await membershipsReady())) throw new BillingError(MEMBERSHIPS_HINT); }
/** Texto del error de la base: según el motor está en el mensaje o solo en el error del adaptador (SQLite local). */
const dbText = (e: unknown) => { const x = e as { message?: string; meta?: { driverAdapterError?: { cause?: { originalMessage?: string } } } }; return `${x?.message ?? ""}\n${x?.meta?.driverAdapterError?.cause?.originalMessage ?? ""}`; };
const isUnique = (e: unknown) => /UNIQUE|constraint/i.test(e instanceof Error ? e.message : "");
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));

// ---------- Planes ----------
export async function listPlans(tenantId: string, includeInactive = false) {
  if (!(await membershipsReady())) return [];
  return db.membershipPlan.findMany({ where: { tenantId, ...(includeInactive ? {} : { isActive: true }) }, orderBy: [{ isActive: "desc" }, { sortOrder: "asc" }, { name: "asc" }] });
}

export async function savePlan(tenantId: string, userId: string, planId: string | null, input: PlanInput): Promise<string> {
  await need();
  const v = validatePlan(input);
  if (!v.ok) throw new BillingError(v.error);
  const clash = await db.membershipPlan.findFirst({ where: { tenantId, name: v.data.name, ...(planId ? { id: { not: planId } } : {}) }, select: { id: true } });
  if (clash) throw new BillingError(`Ya existe un plan llamado «${v.data.name}»`);
  let id: string;
  if (planId) {
    const r = await db.membershipPlan.updateMany({ where: { id: planId, tenantId }, data: v.data });
    if (r.count !== 1) throw new BillingError("Plan no encontrado");
    id = planId;
  } else {
    const max = await db.membershipPlan.aggregate({ where: { tenantId }, _max: { sortOrder: true } });
    id = (await db.membershipPlan.create({ data: { tenantId, ...v.data, sortOrder: (max._max.sortOrder ?? 0) + 1 } })).id;
  }
  await audit({ tenantId, actorId: userId, action: planId ? "membership.plan.update" : "membership.plan.create", entity: "MembershipPlan", entityId: id, metadata: { name: v.data.name, priceCents: v.data.priceCents } });
  return id;
}

export async function setPlanActive(tenantId: string, userId: string, planId: string, active: boolean) {
  await need();
  const r = await db.membershipPlan.updateMany({ where: { id: planId, tenantId }, data: { isActive: active } });
  if (r.count !== 1) throw new BillingError("Plan no encontrado");
  await audit({ tenantId, actorId: userId, action: active ? "membership.plan.activate" : "membership.plan.deactivate", entity: "MembershipPlan", entityId: planId });
}

// ---------- Venta, cobro pendiente y renovación ----------
type LedgerData = { membershipId: string; type: "PURCHASE" | "RENEWAL" | "USE" | "ADJUST" | "CANCEL"; visitsDelta?: number; minutesDelta?: number; creditDelta?: number; childId?: string | null; sessionId?: string | null; saleId?: string | null; note?: string | null };
async function ledger(tx: Tx, tenantId: string, userId: string, d: LedgerData) {
  const m = await tx.membership.findFirstOrThrow({ where: { id: d.membershipId, tenantId } });
  await tx.membershipLedger.create({ data: { tenantId, membershipId: d.membershipId, type: d.type, visitsDelta: d.visitsDelta ?? 0, minutesDelta: d.minutesDelta ?? 0, creditDelta: d.creditDelta ?? 0, visitsAfter: m.visitsLeft, minutesAfter: m.minutesLeft, creditAfter: m.creditLeftCents, childId: d.childId ?? null, playgroundSessionId: d.sessionId ?? null, saleId: d.saleId ?? null, note: d.note?.slice(0, 200) ?? null, createdById: userId } });
}

async function chargeTx(tx: Tx, p: { tenantId: string; userId: string; name: string; priceCents: number; childId: string | null; pay: Payment; idempotencyKey: string }) {
  return createSaleInTx(tx, { tenantId: p.tenantId, userId: p.userId, kind: "PREPAID_PACKAGE", pay: p.pay, childId: p.childId ?? undefined, idempotencyKey: p.idempotencyKey,
    items: [{ kind: "PREPAID_PACKAGE", description: `Membresía ${p.name}`.slice(0, 160), quantity: 1, unitPriceCents: p.priceCents, totalCents: p.priceCents }] });
}

export type SellInput = { tenantId: string; userId: string; planId: string; guardianId?: string | null; childIds: string[]; startsOn?: string; pay: Payment | null; idempotencyKey: string; autoRenew?: boolean };

/**
 * Vende una membresía o paquete: copia las condiciones del plan, deja a los niños cubiertos y, si se cobra ahora, registra la venta en caja (área Membresías) en la misma
 * transacción. Con `pay: null` queda con pago pendiente (no se puede usar hasta cobrarla). Idempotente por clave: un doble envío no vende dos veces.
 */
export async function sellMembership(i: SellInput): Promise<{ membershipId: string; saleId: string | null; duplicate: boolean }> {
  await need();
  const dupSale = i.pay ? await db.sale.findFirst({ where: { tenantId: i.tenantId, idempotencyKey: `mem:${i.idempotencyKey}` }, select: { id: true } }) : null;
  if (dupSale) { const m = await db.membership.findFirst({ where: { tenantId: i.tenantId, saleId: dupSale.id }, select: { id: true } }); if (m) return { membershipId: m.id, saleId: dupSale.id, duplicate: true }; }
  const today = limaDate();
  const startsOn = i.startsOn || today;
  if (!isDate(startsOn) || startsOn < addDays(today, -7)) throw new BillingError("La fecha de inicio es inválida (no puede ser de hace más de 7 días)");
  const childIds = [...new Set(i.childIds)];
  if (childIds.length === 0) throw new BillingError("Elige al menos un niño para la membresía");
  return transact(async (tx) => {
    const plan = await tx.membershipPlan.findFirst({ where: { id: i.planId, tenantId: i.tenantId, isActive: true } });
    if (!plan) throw new BillingError("Plan no válido o desactivado");
    if (childIds.length > plan.maxChildren) throw new BillingError(`El plan admite hasta ${plan.maxChildren} niño(s)`);
    const kids = await tx.child.findMany({ where: { tenantId: i.tenantId, id: { in: childIds } }, select: { id: true } });
    if (kids.length !== childIds.length) throw new BillingError("Algún niño no pertenece al establecimiento");
    if (i.guardianId && !(await tx.guardian.findFirst({ where: { id: i.guardianId, tenantId: i.tenantId }, select: { id: true } }))) throw new BillingError("Apoderado no válido");
    if (!i.pay) {                                   // pago pendiente: evita duplicar con un doble clic (misma venta pendiente en los últimos 2 minutos)
      const recent = await tx.membership.findFirst({ where: { tenantId: i.tenantId, planId: plan.id, status: "PENDING", guardianId: i.guardianId ?? null, startsOn, createdAt: { gte: new Date(Date.now() - 120_000) } }, select: { id: true } });
      if (recent) return { membershipId: recent.id, saleId: null, duplicate: true };
    }
    const id = randomUUID();
    await tx.membership.create({ data: { id, tenantId: i.tenantId, planId: plan.id, planName: plan.name, planKind: plan.kind, guardianId: i.guardianId ?? null, status: i.pay ? "ACTIVE" : "PENDING", startsOn, endsOn: endDate(startsOn, plan.durationDays),
      visitsLeft: plan.visitsIncluded, minutesLeft: plan.minutesIncluded, creditLeftCents: plan.productCreditCents, minutesPerVisit: plan.minutesPerVisit, discountPercent: plan.discountPercent, weekdays: plan.weekdays, shareable: plan.shareable, maxChildren: plan.maxChildren, priceCents: plan.priceCents, autoRenew: i.autoRenew === true && plan.renewable, createdById: i.userId } });
    await tx.membershipChild.createMany({ data: childIds.map((childId) => ({ tenantId: i.tenantId, membershipId: id, childId })) });
    let saleId: string | null = null;
    if (i.pay) {
      saleId = (await chargeTx(tx, { tenantId: i.tenantId, userId: i.userId, name: plan.name, priceCents: plan.priceCents, childId: childIds[0]!, pay: i.pay, idempotencyKey: `mem:${i.idempotencyKey}` })).saleId;
      await tx.membership.updateMany({ where: { id, tenantId: i.tenantId }, data: { saleId } });
    }
    await ledger(tx, i.tenantId, i.userId, { membershipId: id, type: "PURCHASE", saleId, note: i.pay ? `Venta de «${plan.name}»` : `«${plan.name}» con pago pendiente` });
    return { membershipId: id, saleId, duplicate: false };
  }).then(async (r) => { if (!r.duplicate) await audit({ tenantId: i.tenantId, actorId: i.userId, action: "membership.sell", entity: "Membership", entityId: r.membershipId, metadata: { planId: i.planId, paid: !!i.pay } }); return r; });
}

/** Cobra una membresía con pago pendiente y la activa (una sola vez). */
export async function payMembership(i: { tenantId: string; userId: string; membershipId: string; pay: Payment; idempotencyKey: string }) {
  await need();
  return transact(async (tx) => {
    const m = await tx.membership.findFirst({ where: { id: i.membershipId, tenantId: i.tenantId } });
    if (!m) throw new BillingError("Membresía no encontrada");
    if (m.status !== "PENDING") throw new BillingError("Esta membresía no tiene un pago pendiente");
    const kid = await tx.membershipChild.findFirst({ where: { tenantId: i.tenantId, membershipId: m.id }, select: { childId: true } });
    const { saleId } = await chargeTx(tx, { tenantId: i.tenantId, userId: i.userId, name: m.planName, priceCents: m.priceCents, childId: kid?.childId ?? null, pay: i.pay, idempotencyKey: `mem:${i.idempotencyKey}` });
    const r = await tx.membership.updateMany({ where: { id: m.id, tenantId: i.tenantId, status: "PENDING" }, data: { status: "ACTIVE", saleId } });
    if (r.count !== 1) throw new BillingError("La membresía ya fue cobrada");
    await ledger(tx, i.tenantId, i.userId, { membershipId: m.id, type: "ADJUST", saleId, note: "Pago registrado: membresía activada" });
    return { saleId };
  });
}

/**
 * Renueva: crea una membresía nueva con el mismo plan (precio y condiciones de HOY), que empieza al día siguiente del vencimiento (o hoy si ya venció) y cubre a los mismos niños.
 * La anterior queda en el historial. Solo planes activos y renovables.
 */
export async function renewMembership(i: { tenantId: string; userId: string; membershipId: string; pay: Payment | null; idempotencyKey: string }) {
  await need();
  const old = await db.membership.findFirst({ where: { id: i.membershipId, tenantId: i.tenantId } });
  if (!old) throw new BillingError("Membresía no encontrada");
  if (old.status === "CANCELLED") throw new BillingError("Una membresía cancelada no se renueva: véndela de nuevo");
  if (old.status === "PENDING") throw new BillingError("Cobra primero la membresía pendiente");
  const plan = await db.membershipPlan.findFirst({ where: { id: old.planId, tenantId: i.tenantId } });
  if (!plan || !plan.isActive || !plan.renewable) throw new BillingError("El plan ya no está disponible para renovar: elige otro plan");
  if (await db.membership.findFirst({ where: { tenantId: i.tenantId, renewedFromId: old.id, status: { not: "CANCELLED" } }, select: { id: true } })) throw new BillingError("Esta membresía ya fue renovada");
  const today = limaDate();
  const startsOn = old.endsOn && old.endsOn >= today ? addDays(old.endsOn, 1) : today;
  const kids = (await db.membershipChild.findMany({ where: { tenantId: i.tenantId, membershipId: old.id }, select: { childId: true } })).map((k) => k.childId);
  const r = await sellMembership({ tenantId: i.tenantId, userId: i.userId, planId: plan.id, guardianId: old.guardianId, childIds: kids.slice(0, plan.maxChildren), startsOn, pay: i.pay, idempotencyKey: i.idempotencyKey, autoRenew: old.autoRenew });
  if (!r.duplicate) {
    await db.membership.updateMany({ where: { id: r.membershipId, tenantId: i.tenantId }, data: { renewedFromId: old.id } });
    await transact((tx) => ledger(tx, i.tenantId, i.userId, { membershipId: r.membershipId, type: "RENEWAL", note: `Renovación de la membresía del ${old.startsOn}` }));
  }
  return r;
}

export async function cancelMembership(tenantId: string, userId: string, membershipId: string, reason: string) {
  await need();
  const why = reason.trim().replace(/\s+/g, " ");
  if (why.length < 3 || why.length > 120) throw new BillingError("Indica el motivo (3 a 120 caracteres)");
  await transact(async (tx) => {
    const r = await tx.membership.updateMany({ where: { id: membershipId, tenantId, status: { not: "CANCELLED" } }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: why } });
    if (r.count !== 1) throw new BillingError("La membresía no existe o ya estaba cancelada");
    await ledger(tx, tenantId, userId, { membershipId, type: "CANCEL", note: why });
  });
  await audit({ tenantId, actorId: userId, action: "membership.cancel", entity: "Membership", entityId: membershipId, metadata: { reason: why } });
}

/** Ajuste manual de saldos (con motivo). Solo sobre conceptos con límite; nunca deja un saldo negativo. */
export async function adjustMembership(i: { tenantId: string; userId: string; membershipId: string; visits: number; minutes: number; creditCents: number; reason: string }) {
  await need();
  const why = i.reason.trim().replace(/\s+/g, " ");
  if (why.length < 3 || why.length > 120) throw new BillingError("Indica el motivo (3 a 120 caracteres)");
  for (const n of [i.visits, i.minutes, i.creditCents]) if (!Number.isSafeInteger(n)) throw new BillingError("Cantidad inválida");
  if (i.visits === 0 && i.minutes === 0 && i.creditCents === 0) throw new BillingError("Indica cuánto ajustar");
  await transact(async (tx) => {
    const now = new Date().toISOString();
    const n = await tx.$executeRaw`UPDATE "Membership" SET
        "visitsLeft" = CASE WHEN "visitsLeft" IS NULL THEN NULL ELSE "visitsLeft" + ${i.visits} END,
        "minutesLeft" = CASE WHEN "minutesLeft" IS NULL THEN NULL ELSE "minutesLeft" + ${i.minutes} END,
        "creditLeftCents" = CASE WHEN "creditLeftCents" IS NULL THEN NULL ELSE "creditLeftCents" + ${i.creditCents} END, "updatedAt" = ${now}
      WHERE "id" = ${i.membershipId} AND "tenantId" = ${i.tenantId} AND "status" <> 'CANCELLED'
        AND (${i.visits} = 0 OR ("visitsLeft" IS NOT NULL AND "visitsLeft" + ${i.visits} >= 0))
        AND (${i.minutes} = 0 OR ("minutesLeft" IS NOT NULL AND "minutesLeft" + ${i.minutes} >= 0))
        AND (${i.creditCents} = 0 OR ("creditLeftCents" IS NOT NULL AND "creditLeftCents" + ${i.creditCents} >= 0))`;
    if (n !== 1) throw new BillingError("No se puede ajustar: la membresía no existe, está cancelada, ese concepto no tiene límite o el saldo quedaría negativo");
    await ledger(tx, i.tenantId, i.userId, { membershipId: i.membershipId, type: "ADJUST", visitsDelta: i.visits, minutesDelta: i.minutes, creditDelta: i.creditCents, note: why });
  });
  await audit({ tenantId: i.tenantId, actorId: i.userId, action: "membership.adjust", entity: "Membership", entityId: i.membershipId, metadata: { visits: i.visits, minutes: i.minutes, creditCents: i.creditCents } });
}

/** Agrega un niño a una membresía compartible (familiar o con varios niños), dentro del tope del plan. */
export async function addMembershipChild(tenantId: string, userId: string, membershipId: string, childId: string) {
  await need();
  await transact(async (tx) => {
    const m = await tx.membership.findFirst({ where: { id: membershipId, tenantId } });
    if (!m || m.status === "CANCELLED") throw new BillingError("Membresía no encontrada o cancelada");
    if (!m.shareable && m.maxChildren <= 1) throw new BillingError("Este plan no se comparte entre niños");
    if (!(await tx.child.findFirst({ where: { id: childId, tenantId }, select: { id: true } }))) throw new BillingError("Niño no válido");
    try { await tx.membershipChild.create({ data: { tenantId, membershipId, childId } }); }
    catch (e) {
      const text = dbText(e);
      if (/no admite más/i.test(text)) throw new BillingError(`La membresía no admite más de ${m.maxChildren} niño(s)`);
      if (isUnique(e)) throw new BillingError("Ese niño ya está en la membresía");
      throw e;
    }
  });
  await audit({ tenantId, actorId: userId, action: "membership.child.add", entity: "Membership", entityId: membershipId });
}

export async function removeMembershipChild(tenantId: string, userId: string, membershipId: string, childId: string) {
  await need();
  const left = await db.membershipChild.count({ where: { tenantId, membershipId } });
  if (left <= 1) throw new BillingError("La membresía debe cubrir al menos a un niño");
  const r = await db.membershipChild.deleteMany({ where: { tenantId, membershipId, childId } });
  if (r.count !== 1) throw new BillingError("Ese niño no está en la membresía");
  await audit({ tenantId, actorId: userId, action: "membership.child.remove", entity: "Membership", entityId: membershipId });
}

// ---------- Uso en el cobro de ludoteca ----------
/** La membresía que se aplica hoy a un niño (la que vence antes), o null. Solo lee. */
export async function applicableMembership(tx: Pick<Tx, "membership" | "membershipChild">, tenantId: string, childId: string, today: string) {
  const links = await tx.membershipChild.findMany({ where: { tenantId, childId }, select: { membershipId: true } });
  if (links.length === 0) return null;
  const rows = await tx.membership.findMany({ where: { tenantId, id: { in: links.map((l) => l.membershipId) }, status: "ACTIVE", startsOn: { lte: today } } });
  return pickMembership(rows.filter((m) => usableToday(m, today)));
}

/** Descuenta de la membresía lo usado en una sesión, UNA sola vez por sesión (índice único) y sin saldos negativos. Corre dentro de la transacción del cobro. */
export async function consumeMembershipTx(tx: Tx, p: { tenantId: string; userId: string; membershipId: string; childId: string; sessionId: string; saleId: string; visits: number; minutes: number; creditCents: number; note: string }) {
  const now = new Date().toISOString();
  const n = await tx.$executeRaw`UPDATE "Membership" SET
      "visitsLeft" = CASE WHEN "visitsLeft" IS NULL THEN NULL ELSE "visitsLeft" - ${p.visits} END,
      "minutesLeft" = CASE WHEN "minutesLeft" IS NULL THEN NULL ELSE "minutesLeft" - ${p.minutes} END,
      "creditLeftCents" = CASE WHEN "creditLeftCents" IS NULL THEN NULL ELSE "creditLeftCents" - ${p.creditCents} END, "updatedAt" = ${now}
    WHERE "id" = ${p.membershipId} AND "tenantId" = ${p.tenantId} AND "status" = 'ACTIVE'
      AND ("visitsLeft" IS NULL OR "visitsLeft" >= ${p.visits}) AND ("minutesLeft" IS NULL OR "minutesLeft" >= ${p.minutes}) AND ("creditLeftCents" IS NULL OR "creditLeftCents" >= ${p.creditCents})`;
  if (n !== 1) throw new BillingError("La membresía cambió mientras se cobraba (saldo o estado): revisa el cobro y vuelve a intentarlo");
  try {
    await ledger(tx, p.tenantId, p.userId, { membershipId: p.membershipId, type: "USE", visitsDelta: -p.visits, minutesDelta: -p.minutes, creditDelta: -p.creditCents, childId: p.childId, sessionId: p.sessionId, saleId: p.saleId, note: p.note });
  } catch (e) {
    throw isUnique(e) ? new BillingError("Esta sesión ya descontó su membresía") : e;
  }
}

/** Mejor beneficio por frecuencia del niño (visitas cerradas en la ventana de cada regla), o null. Solo lee. */
export async function frequencyBenefit(tx: Pick<Tx, "frequencyRule" | "playgroundSession">, tenantId: string, childId: string, now: Date) {
  const rules = await tx.frequencyRule.findMany({ where: { tenantId, isActive: true } });
  if (rules.length === 0) return null;
  const counts = new Map<number, number>();
  for (const w of new Set(rules.map((r) => r.windowDays))) counts.set(w, await tx.playgroundSession.count({ where: { tenantId, childId, status: "CLOSED", checkInAt: { gte: new Date(now.getTime() - w * 86_400_000) } } }));
  return bestFrequencyRule(rules, (w) => counts.get(w) ?? 0);
}

// ---------- Lecturas ----------
export type MembershipRow = Awaited<ReturnType<typeof listMemberships>>["rows"][number];
export async function listMemberships(tenantId: string, opts: { filter?: "ALL" | "ACTIVE" | "EXPIRING" | "EXPIRED" | "PENDING"; q?: string; today?: string } = {}) {
  const today = opts.today ?? limaDate();
  if (!(await membershipsReady())) return { ready: false, rows: [] as never[], summary: { active: 0, expiring: 0, expired: 0, pending: 0, visits: 0, minutes: 0 } };
  const all = await db.membership.findMany({ where: { tenantId }, orderBy: [{ createdAt: "desc" }], take: 1000 });
  const kids = all.length ? await db.membershipChild.findMany({ where: { tenantId, membershipId: { in: all.map((m) => m.id) } } }) : [];
  const names = new Map((kids.length ? await db.child.findMany({ where: { tenantId, id: { in: [...new Set(kids.map((k) => k.childId))] } }, select: { id: true, fullName: true } }) : []).map((c) => [c.id, c.fullName]));
  const holders = new Map((await db.guardian.findMany({ where: { tenantId, id: { in: [...new Set(all.map((m) => m.guardianId).filter((x): x is string => !!x))] } }, select: { id: true, fullName: true } })).map((g) => [g.id, g.fullName]));
  const rows = all.map((m) => ({ ...m, state: membershipState(m, today) as MembershipState, childNames: kids.filter((k) => k.membershipId === m.id).map((k) => names.get(k.childId) ?? "—"), holderName: m.guardianId ? holders.get(m.guardianId) ?? null : null }));
  const live = rows.filter((r) => r.state === "ACTIVE" || r.state === "EXPIRING");
  const summary = { active: live.length, expiring: rows.filter((r) => r.state === "EXPIRING").length, expired: rows.filter((r) => r.state === "EXPIRED" || r.state === "USED_UP").length, pending: rows.filter((r) => r.state === "PENDING").length,
    visits: live.reduce((n, r) => n + (r.visitsLeft ?? 0), 0), minutes: live.reduce((n, r) => n + (r.minutesLeft ?? 0), 0) };
  const f = opts.filter ?? "ALL", q = (opts.q ?? "").trim().toLowerCase();
  const sel = rows.filter((r) => (f === "ALL" ? true : f === "ACTIVE" ? r.state === "ACTIVE" || r.state === "EXPIRING" || r.state === "NOT_STARTED" : f === "EXPIRING" ? r.state === "EXPIRING" : f === "EXPIRED" ? r.state === "EXPIRED" || r.state === "USED_UP" : r.state === "PENDING")
    && (!q || r.planName.toLowerCase().includes(q) || r.childNames.some((n) => n.toLowerCase().includes(q)) || (r.holderName ?? "").toLowerCase().includes(q)));
  return { ready: true, rows: sel, summary };
}

export async function membershipDetail(tenantId: string, membershipId: string) {
  if (!(await membershipsReady())) return null;
  const m = await db.membership.findFirst({ where: { id: membershipId, tenantId } });
  if (!m) return null;
  const [kids, entries, holder, renewal] = await Promise.all([
    db.membershipChild.findMany({ where: { tenantId, membershipId } }),
    db.membershipLedger.findMany({ where: { tenantId, membershipId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 200 }),
    m.guardianId ? db.guardian.findFirst({ where: { id: m.guardianId, tenantId }, select: { id: true, fullName: true } }) : null,
    db.membership.findFirst({ where: { tenantId, renewedFromId: m.id, status: { not: "CANCELLED" } }, select: { id: true } }),
  ]);
  const children = kids.length ? await db.child.findMany({ where: { tenantId, id: { in: kids.map((k) => k.childId) } }, select: { id: true, fullName: true } }) : [];
  const users = entries.length ? new Map((await db.user.findMany({ where: { tenantId, id: { in: [...new Set(entries.map((e) => e.createdById))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name])) : new Map<string, string>();
  return { membership: m, state: membershipState(m, limaDate()), children, holder, entries: entries.map((e) => ({ ...e, by: users.get(e.createdById) ?? "—" })), renewedById: renewal?.id ?? null };
}

/** Membresía vigente de cada niño (para mostrarla en la pantalla en vivo y en el ingreso). */
export async function activeMembershipsFor(tenantId: string, childIds: string[], today = limaDate()) {
  const out = new Map<string, { id: string; name: string; visitsLeft: number | null; minutesLeft: number | null; endsOn: string | null; state: MembershipState }>();
  if (childIds.length === 0 || !(await membershipsReady())) return out;
  const links = await db.membershipChild.findMany({ where: { tenantId, childId: { in: childIds } } });
  if (links.length === 0) return out;
  const ms = await db.membership.findMany({ where: { tenantId, id: { in: [...new Set(links.map((l) => l.membershipId))] }, status: "ACTIVE" } });
  for (const childId of childIds) {
    const mine = ms.filter((m) => links.some((l) => l.childId === childId && l.membershipId === m.id) && usableToday(m, today));
    const m = pickMembership(mine);
    if (m) out.set(childId, { id: m.id, name: m.planName, visitsLeft: m.visitsLeft, minutesLeft: m.minutesLeft, endsOn: m.endsOn, state: membershipState(m, today) });
  }
  return out;
}

/** Clientes frecuentes: visitas cerradas por niño en los últimos N días y lo cobrado a su nombre. */
export async function frequentCustomers(tenantId: string, days = 90, limit = 30) {
  const since = new Date(Date.now() - days * 86_400_000);
  const sessions = await db.playgroundSession.groupBy({ by: ["childId"], where: { tenantId, status: "CLOSED", checkInAt: { gte: since } }, _count: { _all: true }, _sum: { amountCents: true }, orderBy: { _count: { childId: "desc" } }, take: limit });
  if (sessions.length === 0) return [];
  const kids = await db.child.findMany({ where: { tenantId, id: { in: sessions.map((s) => s.childId) } }, select: { id: true, fullName: true } });
  const links = await db.childGuardian.findMany({ where: { tenantId, childId: { in: kids.map((k) => k.id) } }, select: { childId: true, guardianId: true } });
  const guardians = links.length ? await db.guardian.findMany({ where: { tenantId, id: { in: [...new Set(links.map((l) => l.guardianId))] } }, select: { id: true, fullName: true, loyaltyPoints: true } }) : [];
  return sessions.map((s) => {
    const g = guardians.find((x) => links.some((l) => l.childId === s.childId && l.guardianId === x.id));
    return { childId: s.childId, child: kids.find((k) => k.id === s.childId)?.fullName ?? "—", visits: s._count._all, spentCents: s._sum.amountCents ?? 0, guardianId: g?.id ?? null, guardian: g?.fullName ?? null, points: g?.loyaltyPoints ?? 0 };
  });
}

// ---------- Recompensas y reglas por frecuencia ----------
export async function listRewards(tenantId: string, includeInactive = false) {
  if (!(await membershipsReady())) return [];
  return db.loyaltyReward.findMany({ where: { tenantId, ...(includeInactive ? {} : { isActive: true }) }, orderBy: [{ isActive: "desc" }, { pointsCost: "asc" }] });
}
export async function saveReward(tenantId: string, userId: string, rewardId: string | null, input: Parameters<typeof validateReward>[0]) {
  await need();
  const v = validateReward(input);
  if (!v.ok) throw new BillingError(v.error);
  const { ok, ...data } = v; void ok;
  const clash = await db.loyaltyReward.findFirst({ where: { tenantId, name: data.name, ...(rewardId ? { id: { not: rewardId } } : {}) }, select: { id: true } });
  if (clash) throw new BillingError(`Ya existe una recompensa llamada «${data.name}»`);
  let id: string;
  if (rewardId) { const r = await db.loyaltyReward.updateMany({ where: { id: rewardId, tenantId }, data }); if (r.count !== 1) throw new BillingError("Recompensa no encontrada"); id = rewardId; }
  else id = (await db.loyaltyReward.create({ data: { tenantId, ...data } })).id;
  await audit({ tenantId, actorId: userId, action: rewardId ? "reward.update" : "reward.create", entity: "LoyaltyReward", entityId: id, metadata: { pointsCost: data.pointsCost } });
  return id;
}
export async function setRewardActive(tenantId: string, userId: string, rewardId: string, active: boolean) {
  await need();
  const r = await db.loyaltyReward.updateMany({ where: { id: rewardId, tenantId }, data: { isActive: active } });
  if (r.count !== 1) throw new BillingError("Recompensa no encontrada");
  await audit({ tenantId, actorId: userId, action: active ? "reward.activate" : "reward.deactivate", entity: "LoyaltyReward", entityId: rewardId });
}

const couponCode = () => `PREMIO-${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
/**
 * Canjea una recompensa con los puntos del apoderado: descuenta los puntos (sin saldo negativo, con vencimientos al día) y entrega el premio en la MISMA transacción:
 * minutos de ludoteca para el menor o un cupón de un solo uso para ese apoderado. Idempotente por clave.
 */
export async function redeemReward(i: { tenantId: string; userId: string; rewardId: string; guardianId: string; childId?: string | null; idempotencyKey: string }) {
  await need();
  const dup = await db.loyaltyRewardRedemption.findFirst({ where: { tenantId: i.tenantId, idempotencyKey: i.idempotencyKey } });
  if (dup) return { id: dup.id, resultKind: dup.resultKind as "MINUTES" | "COUPON", resultRef: dup.resultRef, duplicate: true };
  try {
    return await transact(async (tx) => {
      const rw = await tx.loyaltyReward.findFirst({ where: { id: i.rewardId, tenantId: i.tenantId, isActive: true } });
      if (!rw) throw new BillingError("Recompensa no disponible");
      const g = await tx.guardian.findFirst({ where: { id: i.guardianId, tenantId: i.tenantId }, select: { id: true } });
      if (!g) throw new BillingError("Apoderado no válido");
      const now = new Date();
      let resultKind: "MINUTES" | "COUPON", resultRef: string;
      if ((rw.kind as RewardKind) === "MINUTES") {
        if (!i.childId) throw new BillingError("Elige el menor que recibirá los minutos");
        const link = await tx.childGuardian.findFirst({ where: { tenantId: i.tenantId, childId: i.childId, guardianId: g.id }, select: { childId: true } });
        if (!link) throw new BillingError("El menor no está vinculado a ese apoderado");
        await spendPoints(tx, { tenantId: i.tenantId, guardianId: g.id, points: rw.pointsCost, note: `Recompensa: ${rw.name}`, userId: i.userId, now });
        await grantPrepaidMinutes(tx, { tenantId: i.tenantId, userId: i.userId, childId: i.childId, minutes: rw.value });
        resultKind = "MINUTES"; resultRef = `${rw.value} min`;
      } else {
        await spendPoints(tx, { tenantId: i.tenantId, guardianId: g.id, points: rw.pointsCost, note: `Recompensa: ${rw.name}`, userId: i.userId, now });
        const code = couponCode();
        await tx.coupon.create({ data: { tenantId: i.tenantId, code, description: `Recompensa: ${rw.name}`.slice(0, 200), type: rw.kind === "COUPON_PERCENT" ? "PERCENTAGE" : "FIXED_CENTS", value: rw.value, validUntil: new Date(now.getTime() + rw.validDays * 86_400_000), maxUses: 1, maxUsesPerGuardian: 1, createdById: i.userId } });
        resultKind = "COUPON"; resultRef = code;
      }
      const row = await tx.loyaltyRewardRedemption.create({ data: { tenantId: i.tenantId, rewardId: rw.id, rewardName: rw.name, guardianId: g.id, childId: i.childId ?? null, pointsSpent: rw.pointsCost, resultKind, resultRef, idempotencyKey: i.idempotencyKey, createdById: i.userId } });
      return { id: row.id, resultKind, resultRef, duplicate: false };
    });
  } catch (e) {
    if (isUnique(e)) { const d = await db.loyaltyRewardRedemption.findFirst({ where: { tenantId: i.tenantId, idempotencyKey: i.idempotencyKey } }); if (d) return { id: d.id, resultKind: d.resultKind as "MINUTES" | "COUPON", resultRef: d.resultRef, duplicate: true }; }
    throw e;
  }
}

export async function listRedemptions(tenantId: string, take = 20) {
  if (!(await membershipsReady())) return [];
  return db.loyaltyRewardRedemption.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take });
}

export async function listRules(tenantId: string) {
  if (!(await membershipsReady())) return [];
  return db.frequencyRule.findMany({ where: { tenantId }, orderBy: [{ isActive: "desc" }, { visitsRequired: "asc" }] });
}
export async function saveRule(tenantId: string, userId: string, ruleId: string | null, input: Parameters<typeof validateRule>[0]) {
  await need();
  const v = validateRule(input);
  if (!v.ok) throw new BillingError(v.error);
  const { ok, ...data } = v; void ok;
  const clash = await db.frequencyRule.findFirst({ where: { tenantId, name: data.name, ...(ruleId ? { id: { not: ruleId } } : {}) }, select: { id: true } });
  if (clash) throw new BillingError(`Ya existe una regla llamada «${data.name}»`);
  let id: string;
  if (ruleId) { const r = await db.frequencyRule.updateMany({ where: { id: ruleId, tenantId }, data }); if (r.count !== 1) throw new BillingError("Regla no encontrada"); id = ruleId; }
  else id = (await db.frequencyRule.create({ data: { tenantId, ...data } })).id;
  await audit({ tenantId, actorId: userId, action: ruleId ? "frequency.update" : "frequency.create", entity: "FrequencyRule", entityId: id });
  return id;
}
export async function setRuleActive(tenantId: string, userId: string, ruleId: string, active: boolean) {
  await need();
  const r = await db.frequencyRule.updateMany({ where: { id: ruleId, tenantId }, data: { isActive: active } });
  if (r.count !== 1) throw new BillingError("Regla no encontrada");
  await audit({ tenantId, actorId: userId, action: active ? "frequency.activate" : "frequency.deactivate", entity: "FrequencyRule", entityId: ruleId });
}

export type { MembershipLike };
