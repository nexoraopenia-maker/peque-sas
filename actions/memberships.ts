"use server";
import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { requireModule, requirePermission } from "@/lib/rbac";
import { BillingError, getOpenSession } from "@/lib/billing/service";
import { done, doneOk } from "@/lib/utils/flow";
import { parsePosPayment } from "@/lib/pos/form";
import { voucherFromForm } from "@/lib/sunat/form";
import { issueAfterSale } from "@/lib/sunat/service";
import { parseWeekdays } from "@/lib/memberships/pure";
import {
  addMembershipChild, adjustMembership, cancelMembership, payMembership, redeemReward, removeMembershipChild, renewMembership, savePlan, saveReward, saveRule, sellMembership, setPlanActive, setRewardActive, setRuleActive,
} from "@/lib/memberships/service";

const text = (f: FormData, k: string, max = 300) => String(f.get(k) ?? "").trim().slice(0, max);
const id = (f: FormData, k: string) => text(f, k, 64).replace(/[^\w-]/g, "");
const LIST = "/memberships", PLANS = "/memberships/plans", REWARDS = "/marketing/rewards";
const one = (m: string) => `${LIST}/${m}`;
async function run<T>(back: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (e instanceof BillingError) done(back, e.message); throw e; }
}
const refresh = () => { revalidatePath(LIST); revalidatePath("/playground/live"); revalidatePath("/cash-register"); };

// ---------- Planes ----------
export async function savePlanAction(form: FormData) {
  await requireModule("MEMBERSHIPS");
  const { user, tenantId } = await requirePermission("memberships:manage");
  const planId = id(form, "planId") || null;
  const wd = parseWeekdays(form.getAll("weekday").map(String));
  if (!wd.ok) done(PLANS, wd.error);
  await run(PLANS, () => savePlan(tenantId, user.id, planId, {
    name: form.get("name"), kind: form.get("kind"), price: form.get("price"), durationDays: form.get("durationDays"), visitsIncluded: form.get("visitsIncluded"), hoursIncluded: form.get("hoursIncluded"),
    minutesPerVisit: form.get("minutesPerVisit"), productCredit: form.get("productCredit"), discountPercent: form.get("discountPercent"), maxChildren: form.get("maxChildren"), shareable: form.get("shareable") === "on",
    weekdays: wd.value, benefits: form.get("benefits"), restrictions: form.get("restrictions"), renewable: form.get("renewable") === "on" ? "on" : "off",
  }));
  revalidatePath(PLANS);
  doneOk(PLANS, planId ? "Plan actualizado (las membresías ya vendidas conservan sus condiciones)" : "Plan creado");
}

export async function togglePlanAction(form: FormData) {
  await requireModule("MEMBERSHIPS");
  const { user, tenantId } = await requirePermission("memberships:manage");
  const active = text(form, "active") === "1";
  await run(PLANS, () => setPlanActive(tenantId, user.id, id(form, "planId"), active));
  revalidatePath(PLANS);
  doneOk(PLANS, active ? "Plan activado" : "Plan desactivado (no se vende más; las vendidas siguen vigentes)");
}

// ---------- Venta, cobro, renovación, cancelación ----------
export async function sellMembershipAction(form: FormData) {
  await requireModule("MEMBERSHIPS");
  const { user, tenantId } = await requirePermission("memberships:sell");
  const planId = id(form, "planId"), back = `${LIST}/new?plan=${planId}&q=${encodeURIComponent(text(form, "q", 40))}`;
  const childIds = form.getAll("childId").map((v) => String(v).replace(/[^\w-]/g, ""));
  const pending = form.get("pending") === "on";
  let pay = null;
  if (!pending) {
    const p = parsePosPayment(form);
    if ("error" in p) done(back, p.error);
    if (!(await getOpenSession(tenantId))) done(back, "No hay un turno de caja abierto: abre el turno para cobrar o deja el pago pendiente");
    pay = p;
  }
  const r = await run(back, () => sellMembership({ tenantId, userId: user.id, planId, guardianId: id(form, "guardianId") || null, childIds, startsOn: text(form, "startsOn", 10) || undefined, pay, idempotencyKey: text(form, "key", 64) || randomUUID(), autoRenew: form.get("autoRenew") === "on" }));
  if (r.saleId) await issueAfterSale({ tenantId, userId: user.id, saleId: r.saleId, choice: voucherFromForm(form) }).catch(() => undefined);
  refresh();
  doneOk(one(r.membershipId), r.duplicate ? "Membresía ya registrada" : pending ? "Membresía registrada con pago pendiente" : "Membresía vendida y cobrada");
}

export async function payMembershipAction(form: FormData) {
  await requireModule("MEMBERSHIPS");
  const { user, tenantId } = await requirePermission("memberships:sell");
  const mid = id(form, "membershipId");
  const pay = parsePosPayment(form);
  if ("error" in pay) done(one(mid), pay.error);
  if (!(await getOpenSession(tenantId))) done(one(mid), "No hay un turno de caja abierto: abre el turno para cobrar");
  const r = await run(one(mid), () => payMembership({ tenantId, userId: user.id, membershipId: mid, pay, idempotencyKey: text(form, "key", 64) || randomUUID() }));
  await issueAfterSale({ tenantId, userId: user.id, saleId: r.saleId, choice: voucherFromForm(form) }).catch(() => undefined);
  refresh();
  doneOk(one(mid), "Pago registrado: la membresía está activa");
}

export async function renewMembershipAction(form: FormData) {
  await requireModule("MEMBERSHIPS");
  const { user, tenantId } = await requirePermission("memberships:sell");
  const mid = id(form, "membershipId");
  const pending = form.get("pending") === "on";
  let pay = null;
  if (!pending) {
    const p = parsePosPayment(form);
    if ("error" in p) done(one(mid), p.error);
    if (!(await getOpenSession(tenantId))) done(one(mid), "No hay un turno de caja abierto: abre el turno para cobrar o deja el pago pendiente");
    pay = p;
  }
  const r = await run(one(mid), () => renewMembership({ tenantId, userId: user.id, membershipId: mid, pay, idempotencyKey: text(form, "key", 64) || randomUUID() }));
  refresh();
  doneOk(one(r.membershipId), "Membresía renovada");
}

export async function cancelMembershipAction(form: FormData) {
  await requireModule("MEMBERSHIPS");
  const { user, tenantId } = await requirePermission("memberships:manage");
  const mid = id(form, "membershipId");
  await run(one(mid), () => cancelMembership(tenantId, user.id, mid, text(form, "reason", 120)));
  refresh();
  doneOk(one(mid), "Membresía cancelada");
}

export async function adjustMembershipAction(form: FormData) {
  await requireModule("MEMBERSHIPS");
  const { user, tenantId } = await requirePermission("memberships:manage");
  const mid = id(form, "membershipId");
  const n = (k: string) => Number(text(form, k, 12) || 0);
  await run(one(mid), () => adjustMembership({ tenantId, userId: user.id, membershipId: mid, visits: n("visits"), minutes: Math.round(n("hours") * 60) + n("minutes"), creditCents: Math.round(n("credit") * 100), reason: text(form, "reason", 120) }));
  refresh();
  doneOk(one(mid), "Saldo ajustado (queda en el historial)");
}

export async function addMembershipChildAction(form: FormData) {
  await requireModule("MEMBERSHIPS");
  const { user, tenantId } = await requirePermission("memberships:sell");
  const mid = id(form, "membershipId");
  await run(one(mid), () => addMembershipChild(tenantId, user.id, mid, id(form, "childId")));
  refresh();
  doneOk(one(mid), "Niño agregado a la membresía");
}

export async function removeMembershipChildAction(form: FormData) {
  await requireModule("MEMBERSHIPS");
  const { user, tenantId } = await requirePermission("memberships:manage");
  const mid = id(form, "membershipId");
  await run(one(mid), () => removeMembershipChild(tenantId, user.id, mid, id(form, "childId")));
  refresh();
  doneOk(one(mid), "Niño quitado de la membresía");
}

// ---------- Recompensas y beneficios por frecuencia (módulo Marketing) ----------
export async function saveRewardAction(form: FormData) {
  await requireModule("MARKETING");
  const { user, tenantId } = await requirePermission("marketing:manage");
  const rid = id(form, "rewardId") || null;
  await run(REWARDS, () => saveReward(tenantId, user.id, rid, { name: form.get("name"), description: form.get("description"), pointsCost: form.get("pointsCost"), kind: form.get("kind"), value: form.get("value"), validDays: form.get("validDays") }));
  revalidatePath(REWARDS);
  doneOk(REWARDS, rid ? "Recompensa actualizada" : "Recompensa creada");
}
export async function toggleRewardAction(form: FormData) {
  await requireModule("MARKETING");
  const { user, tenantId } = await requirePermission("marketing:manage");
  const active = text(form, "active") === "1";
  await run(REWARDS, () => setRewardActive(tenantId, user.id, id(form, "rewardId"), active));
  revalidatePath(REWARDS);
  doneOk(REWARDS, active ? "Recompensa activada" : "Recompensa desactivada");
}
export async function redeemRewardAction(form: FormData) {
  await requireModule("MARKETING");
  const { user, tenantId } = await requirePermission("coupons:view");
  const back = `${REWARDS}?q=${encodeURIComponent(text(form, "q", 40))}`;
  const r = await run(back, () => redeemReward({ tenantId, userId: user.id, rewardId: id(form, "rewardId"), guardianId: id(form, "guardianId"), childId: id(form, "childId") || null, idempotencyKey: text(form, "key", 64) || randomUUID() }));
  revalidatePath(REWARDS); revalidatePath("/marketing/loyalty");
  doneOk(back, r.duplicate ? "Canje ya registrado" : r.resultKind === "COUPON" ? `Canje listo. Cupón de un solo uso: ${r.resultRef}` : `Canje listo: ${r.resultRef} agregados al saldo del menor`);
}
export async function saveRuleAction(form: FormData) {
  await requireModule("MARKETING");
  const { user, tenantId } = await requirePermission("marketing:manage");
  const rid = id(form, "ruleId") || null;
  await run(REWARDS, () => saveRule(tenantId, user.id, rid, { name: form.get("name"), visitsRequired: form.get("visitsRequired"), windowDays: form.get("windowDays"), discountPercent: form.get("discountPercent") }));
  revalidatePath(REWARDS);
  doneOk(REWARDS, rid ? "Beneficio actualizado" : "Beneficio por frecuencia creado");
}
export async function toggleRuleAction(form: FormData) {
  await requireModule("MARKETING");
  const { user, tenantId } = await requirePermission("marketing:manage");
  const active = text(form, "active") === "1";
  await run(REWARDS, () => setRuleActive(tenantId, user.id, id(form, "ruleId"), active));
  revalidatePath(REWARDS);
  doneOk(REWARDS, active ? "Beneficio activado" : "Beneficio desactivado");
}
