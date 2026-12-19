"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";
import { db } from "@/lib/db";
import { tenantDb } from "@/lib/db/tenant";
import { checkInSchema, incidentSchema, rateSchema } from "@/lib/validation/schemas";
import { insertSessionIfCapacity } from "@/lib/playground/checkin";
import { admitWithCapacity } from "@/lib/playground/admission";
import { customDuration } from "@/lib/playground/overage";
import { getTicketSettings, ludotecaV2Ready } from "@/lib/playground/config";

import { parsePickup, resolvePickup } from "@/lib/safety/pickup";
import { verifyMessage, verifyPickup } from "@/lib/safety/verify";
import { logDenied } from "@/lib/safety/denied";
import { saveDetail } from "@/lib/incidents/service";
import { notifyIncidentAlert } from "@/lib/automations/alerts";
import { audit } from "@/lib/audit";
import { notifyEntryExit } from "@/lib/automations/events";
import { BillingError, addConsumption, checkoutPlayground, transact } from "@/lib/billing/service";
import { accountsReady } from "@/lib/accounts/service";
import { sessionAccountTx } from "@/lib/accounts/tx";
import { voucherFromForm, toSale } from "@/lib/sunat/form";
import { issueAfterSale } from "@/lib/sunat/service";
import { parsePayment, promoFromForm } from "@/lib/billing/form";
import { done, doneOk } from "@/lib/utils/flow";
import { searchChildIds } from "@/lib/search/children";
import { isSearchable, nextBracelet } from "@/lib/search/pure";
import { extendSession } from "@/lib/playground/extend";
import { formatSoles } from "@/lib/billing/money";
import { parseTimeRules } from "@/lib/playground/time";
import { saveTimeSettings } from "@/lib/playground/settings";
import { QuickRegisterError, findGuardian, quickRegister, quickRegisterSchema } from "@/lib/playground/quick-register";

type State = { error?: string; ok?: boolean } | undefined;

export async function createRateAction(_p: State, form: FormData): Promise<State> {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("settings:limited");
  const parsed = rateSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Revisa los datos del formulario" };
  const rate = await tenantDb(tenantId).playgroundRate.create({ data: parsed.data as never });
  await audit({ tenantId, actorId: user.id, action: "playground.rate.create", entity: "PlaygroundRate", entityId: rate.id });
  revalidatePath("/playground");
  return { ok: true };
}

export type CheckInState = { error?: string; ok?: boolean; blocked?: { issues: string[]; canOverride: boolean }; ticket?: { sessionId: string; number: number; open: boolean }; warnings?: string[] } | undefined;

export async function checkInAction(_p: CheckInState, form: FormData): Promise<CheckInState> {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  const parsed = checkInSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Revisa los datos del formulario" };
  const { childId, rateId, braceletCode } = parsed.data;
  const tdb = tenantDb(tenantId);

  // Verifica pertenencia al tenant de menor y tarifa (nunca se confía en ids del navegador)
  const [child, rate] = await Promise.all([
    tdb.child.findFirst({ where: { id: childId } }),
    tdb.playgroundRate.findFirst({ where: { id: rateId, isActive: true } }),
  ]);
  if (!child || !rate) return { error: "Menor o tarifa no válidos" };
  // Tiempo personalizado (opcional): minutos libres con precio proporcional a la tarifa elegida
  const dur = customDuration(rate, form.get("customMinutes"));
  if (!dur.ok) return { error: dur.error };

  try {
    let id: string; let ticket: { sessionId: string; number: number; open: boolean } | undefined;
    let warnings: string[] = [];
    if (await ludotecaV2Ready()) {
      // V2-1: capacidad por zona/horario/edad, excepciones auditadas y ticket (migración 0026)
      const canOverride = userCan(user, "capacity:override");
      const r = await admitWithCapacity({
        tenantId, userId: user.id, childId, braceletCode, zoneId: String(form.get("zoneId") ?? "") || null, canOverride,
        overrideReason: form.get("override") === "on" ? String(form.get("overrideReason") ?? "") : null,
        rate: { id: rate.id, name: rate.name, minutes: dur.minutes, priceCents: dur.priceCents, extraMinuteCents: rate.extraMinuteCents },
      });
      if (!r.ok) return r.code === "BAD_ZONE" ? { error: r.message } : { error: r.code === "BAD_REASON" ? r.message : undefined, blocked: { issues: r.issues, canOverride: r.canOverride } };
      id = r.sessionId; warnings = r.warnings;
      for (const x of r.exceptions) await audit({ tenantId, actorId: user.id, action: "playground.capacity.exception", entity: "PlaygroundSession", entityId: id, metadata: { kind: x.kind, occupancy: x.occupancy, capacity: x.capacity } });
      if (r.ticketNumber !== null) ticket = { sessionId: id, number: r.ticketNumber, open: (await getTicketSettings(tenantId)).autoOpen };
    } else {
      const legacy = await insertSessionIfCapacity(db, {
        tenantId, childId, rateId, braceletCode, userId: user.id,
        contractedMinutes: dur.minutes, basePriceCents: dur.priceCents, extraMinuteCents: rate.extraMinuteCents,
      });
      if (!legacy) return { error: "Aforo completo" };
      id = legacy;
      if (await accountsReady()) await transact((tx) => sessionAccountTx(tx, tenantId, user.id, legacy));   // la cuenta de consumo del niño se abre sola (idempotente)
    }
    await audit({ tenantId, actorId: user.id, action: "playground.checkin", entity: "PlaygroundSession", entityId: id });
    after(() => notifyEntryExit({ tenantId, childId, kind: "ENTRY", source: "PLAYGROUND", refId: id }));   // aviso al apoderado, fuera de la respuesta
    revalidatePath("/playground/live");
    revalidatePath("/dashboard");
    return { ok: true, ticket, warnings };
  } catch (e) {
    if (/UNIQUE|constraint/i.test(e instanceof Error ? e.message : "")) {
      return { error: "El menor ya tiene una sesión abierta o la pulsera está en uso" };
    }
    return { error: "No se pudo registrar el ingreso" };
  }
}

export async function checkOutAction(form: FormData) {
  await requireModule("PLAYGROUND");
  // Cobrar exige además permiso de caja: las profesoras no manejan dinero
  const { user, tenantId } = await requirePermission("playground:use");
  await requirePermission("cash:use");
  const LIVE = "/playground/live";
  const sessionId = String(form.get("sessionId") ?? "");
  const choice = parsePickup(String(form.get("pickup") ?? ""));
  if (!choice) done(LIVE, "Selecciona quién retira al menor");
  const pay = parsePayment(form);
  if ("error" in pay) done(LIVE, pay.error);
  const tdb = tenantDb(tenantId);
  const session = await tdb.playgroundSession.findFirst({ where: { id: sessionId, status: "OPEN" } });
  if (!session) done(LIVE, "Sesión no encontrada o ya cerrada");
  // Solo apoderados con permiso de recoger o personas autorizadas activas de ESTE menor
  const who = await resolvePickup(tenantId, session.childId, choice);
  if (!who) {
    await logDenied({ tenantId, userId: user.id, childId: session.childId, source: "PLAYGROUND", refId: sessionId, note: "Persona no autorizada o autorización vencida" });
    done(LIVE, "La persona no está autorizada (o su autorización venció) para retirar a este menor");
  }
  // Verificación del documento: el DNI tecleado se compara y se descarta (solo se guarda el método usado)
  const ver = verifyPickup({ kind: who.kind, storedDni: who.dni, typed: String(form.get("docDigits") ?? ""), confirmed: form.get("docConfirmed") === "on" });
  if (!ver.ok) {
    if (ver.reason === "DNI_MISMATCH") await logDenied({ tenantId, userId: user.id, childId: session.childId, source: "PLAYGROUND", refId: sessionId, person: who, note: "El DNI no coincide con el registrado" });
    done(LIVE, verifyMessage(ver.reason, Boolean(who.dni)));
  }
  let saleId: string;
  try {
    ({ saleId } = await checkoutPlayground({ tenantId, userId: user.id, sessionId, pay, pickup: { kind: choice.kind, refId: choice.id, name: who.name, verification: ver.method }, promo: promoFromForm(form) }));
  } catch (e) {
    if (e instanceof BillingError) done(LIVE, e.message);
    throw e;
  }
  await audit({ tenantId, actorId: user.id, action: "playground.checkout", entity: "PlaygroundSession", entityId: sessionId, metadata: { pickupKind: choice.kind, saleId } });
  after(() => notifyEntryExit({ tenantId, childId: session.childId, kind: "EXIT", source: "PLAYGROUND", refId: sessionId }));
  const warn = await issueAfterSale({ tenantId, userId: user.id, saleId, choice: voucherFromForm(form) });
  revalidatePath(LIVE);
  toSale(saleId, warn);
}

export async function addConsumptionAction(form: FormData) {
  await requireModule("INVENTORY");
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  const LIVE = "/playground/live";
  try {
    await addConsumption({ tenantId, userId: user.id, sessionId: String(form.get("sessionId") ?? ""), productId: String(form.get("productId") ?? ""), quantity: Number(form.get("quantity")), idempotencyKey: String(form.get("key") ?? "").slice(0, 64) || undefined });
  } catch (e) {
    if (e instanceof BillingError) done(LIVE, e.message);
    throw e;
  }
  revalidatePath(LIVE);
  done(LIVE);
}

export async function createIncidentAction(_p: State, form: FormData): Promise<State> {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  const parsed = incidentSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Describe la incidencia (mínimo 3 caracteres)" };
  const { childId, sessionId, type, description, severity } = parsed.data;
  const tdb = tenantDb(tenantId);

  if (!(await tdb.child.findFirst({ where: { id: childId } }))) return { error: "Menor no válido" };
  if (sessionId && !(await tdb.playgroundSession.findFirst({ where: { id: sessionId, childId } }))) return { error: "Sesión no válida" };

  const inc = await tdb.playgroundIncident.create({ data: { childId, sessionId, type, description, reportedById: user.id } as never });
  // Sin texto de la incidencia en auditoría: contiene datos de un menor
  await audit({ tenantId, actorId: user.id, action: "playground.incident.create", entity: "PlaygroundIncident", entityId: inc.id, metadata: { type, severity } });
  // Gravedad (migración 0022; sin ella se omite) y alerta al propietario si corresponde, fuera de la respuesta
  await saveDetail(tenantId, user.id, "PLAYGROUND", inc.id, { severity }).catch(() => false);
  if (severity !== "LOW") after(() => notifyIncidentAlert({ tenantId, kind: "PLAYGROUND", incidentId: inc.id, childId, type, severity }));
  revalidatePath("/playground/live");
  revalidatePath("/playground/history");
  return { ok: true };
}

export type ChildHit = { id: string; name: string; guardians: string; alerts: string | null; inPlayground: boolean; lastRateId: string | null; guardianId?: string | null };
export type ChildSearch = { hits: ChildHit[]; total: number; tooShort: boolean; bracelet: string };

/**
 * Buscador del ingreso: devuelve como máximo 8 menores del establecimiento de la sesión que coinciden con el texto (menor, apoderado, DNI o
 * teléfono), con lo necesario para registrar el ingreso: alertas médicas, si ya está dentro, su última tarifa y la siguiente pulsera libre.
 */
export async function searchChildrenAction(q: string): Promise<ChildSearch> {
  await requireModule("PLAYGROUND");
  const { tenantId } = await requirePermission("playground:use");
  const tdb = tenantDb(tenantId);
  const text = String(q ?? "").slice(0, 80);
  const open = await tdb.playgroundSession.findMany({ where: { status: "OPEN" }, select: { childId: true, braceletCode: true } });
  const bracelet = nextBracelet(open.map((o) => o.braceletCode));
  if (!isSearchable(text)) return { hits: [], total: 0, tooShort: true, bracelet };
  const found = await searchChildIds(tenantId, text, { limit: 8 });
  if (!found || found.ids.length === 0) return { hits: [], total: 0, tooShort: false, bracelet };
  const [children, last] = await Promise.all([
    tdb.child.findMany({ where: { id: { in: found.ids } }, select: { id: true, fullName: true, allergies: true, medicalAlerts: true, guardians: { select: { guardian: { select: { id: true, fullName: true } } }, take: 2 } } }),
    tdb.playgroundSession.findMany({ where: { childId: { in: found.ids } }, orderBy: { checkInAt: "desc" }, take: 60, select: { childId: true, rateId: true } }),
  ]);
  const byId = new Map(children.map((c) => [c.id, c]));
  const inside = new Set(open.map((o) => o.childId));
  const lastRate = new Map<string, string>();
  for (const l of last) if (!lastRate.has(l.childId)) lastRate.set(l.childId, l.rateId);
  const hits = found.ids.flatMap((id) => {
    const c = byId.get(id);
    return c ? [{ id, name: c.fullName, guardians: c.guardians.map((g) => g.guardian.fullName).join(", "), alerts: [c.allergies, c.medicalAlerts].filter(Boolean).join(" · ") || null, inPlayground: inside.has(id), guardianId: c.guardians[0]?.guardian.id ?? null, lastRateId: lastRate.get(id) ?? null }] : [];
  });
  return { hits, total: found.total, tooShort: false, bracelet };
}

/** Amplía el tiempo de una sesión abierta con una tarifa (el cobro de salida se recalcula solo). Idempotente por `key`. */
export async function extendSessionAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:extend");
  const live = "/playground/live";
  try {
    const r = await extendSession({ tenantId, userId: user.id, sessionId: String(form.get("sessionId") ?? "").replace(/[^\w-]/g, ""), rateId: String(form.get("rateId") ?? "").replace(/[^\w-]/g, ""), idempotencyKey: String(form.get("key") ?? "") });
    revalidatePath(live); revalidatePath("/dashboard");
    doneOk(live, r.duplicate ? "Esa ampliación ya estaba aplicada" : `Tiempo ampliado: +${r.minutes} min (${formatSoles(r.priceCents)}). Contratado: ${r.contractedMinutes} min`);
  } catch (e) {
    if (e instanceof BillingError) done(live, e.message);
    throw e;
  }
}

/** Ajustes de tiempo (ventana de aviso, margen de gracia, sonido). Solo propietario/administrador (settings:limited). */
export async function saveTimeSettingsAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("settings:limited");
  const p = parseTimeRules({ warningMinutes: form.get("warningMinutes"), graceMinutes: form.get("graceMinutes") });
  if (!p.ok) done("/playground", p.error);
  try {
    await saveTimeSettings(tenantId, user.id, p.rules, form.get("soundEnabled") === "on");
  } catch (e) {
    if (e instanceof Error && e.message === "MIGRATION_PENDING") done("/playground", "Falta aplicar la migración 0025 en la base de datos: los ajustes de tiempo aún no se pueden guardar");
    throw e;
  }
  await audit({ tenantId, actorId: user.id, action: "playground.settings.update", entity: "PlaygroundSettings", entityId: tenantId, metadata: { ...p.rules, sound: form.get("soundEnabled") === "on" } });
  revalidatePath("/playground"); revalidatePath("/playground/live"); revalidatePath("/dashboard"); revalidatePath("/cash-register"); revalidatePath("/playground/tickets", "layout");
  doneOk("/playground", "Ajustes de tiempo guardados");
}

// ---------- Alta rápida desde el ingreso (V2-12) ----------
export type QuickRegisterState = { error?: string; field?: string; child?: ChildHit; message?: string } | undefined;

/** Menor + apoderado (+ autorizado para recoger) sin salir de recepción. Reutiliza al apoderado si ya existe; el ingreso se registra después con el flujo de siempre. */
export async function quickRegisterChildAction(_p: QuickRegisterState, form: FormData): Promise<QuickRegisterState> {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  if (!userCan(user, "families:write")) return { error: "Tu usuario no puede registrar familias: pide a un administrador que lo haga en «Familias»" };
  const parsed = quickRegisterSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) { const i = parsed.error.issues[0]; return { error: i?.message ?? "Revisa los datos", field: String(i?.path?.[0] ?? "") }; }
  try {
    const r = await quickRegister(tenantId, user.id, parsed.data);
    revalidatePath("/families");
    const message = r.reusedChild ? `${r.childName} ya estaba registrado con ${r.guardianName}: se usa su ficha.` : r.reusedGuardian ? `${r.childName} quedó registrado con ${r.guardianName} (apoderado que ya existía).` : `${r.childName} y ${r.guardianName} quedaron registrados.`;
    const open = await tenantDb(tenantId).playgroundSession.findFirst({ where: { childId: r.childId, status: "OPEN" }, select: { id: true } });
    return { message, child: { id: r.childId, name: r.childName, guardians: r.guardianName, alerts: r.alerts, inPlayground: !!open, lastRateId: null } };
  } catch (e) {
    if (e instanceof QuickRegisterError) return { error: e.message };
    return { error: "No se pudo registrar: inténtalo de nuevo" };
  }
}

/** «¿Ya está registrado?»: busca al apoderado por DNI o teléfono mientras se escribe el alta rápida. Devuelve solo nombre y menores (nada sensible). */
export async function findGuardianAction(i: { dni?: string; phone?: string }): Promise<{ id: string; fullName: string; children: string[] } | null> {
  await requireModule("PLAYGROUND");
  const { tenantId } = await requirePermission("playground:use");
  return findGuardian(tenantId, { dni: String(i?.dni ?? "").slice(0, 12), phone: String(i?.phone ?? "").slice(0, 20) });
}
