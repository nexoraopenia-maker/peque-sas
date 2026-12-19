"use server";
import { revalidatePath } from "next/cache";
import { requireModule, requirePermission } from "@/lib/rbac";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { done, doneOk } from "@/lib/utils/flow";
import { parseOverageRule } from "@/lib/playground/overage";
import { parseCapacitySettings, parseRule, parseZone, toMinute, type OpeningHours } from "@/lib/playground/capacity-pure";
import { ludotecaV2Ready, saveCapacitySettings, saveOverageRule, saveTicketSettings } from "@/lib/playground/config";
import { ensureTicket, sendTicketWhatsApp, updateTicketNote } from "@/lib/playground/tickets";
import { registerPrintCount } from "@/lib/playground/tickets-print";

const SETTINGS = "/playground/settings";
const PENDING = "Falta aplicar la migración 0026 en la base de datos: estos ajustes aún no se pueden guardar";
const refresh = () => { revalidatePath(SETTINGS); revalidatePath("/playground"); revalidatePath("/playground/live"); revalidatePath("/dashboard"); };
const isPending = (e: unknown) => e instanceof Error && e.message === "MIGRATION_PENDING";

export async function saveOverageRuleAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("settings:limited");
  const p = parseOverageRule({ mode: form.get("mode"), blockMinutes: form.get("blockMinutes"), blockPriceCents: form.get("blockPrice"), rounding: form.get("rounding") });
  if (!p.ok) done(SETTINGS, p.error);
  try { await saveOverageRule(tenantId, user.id, p.rule); } catch (e) { if (isPending(e)) done(SETTINGS, PENDING); throw e; }
  await audit({ tenantId, actorId: user.id, action: "playground.overage.update", entity: "PlaygroundOverageRule", entityId: tenantId, metadata: { mode: p.rule.mode, block: p.rule.blockMinutes, priceCents: p.rule.blockPriceCents, rounding: p.rule.rounding } });
  refresh();
  doneOk(SETTINGS, "Reglas del tiempo adicional guardadas");
}

export async function saveTicketSettingsAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("settings:limited");
  const paper = Number(form.get("paperMm"));
  if (paper !== 58 && paper !== 80) done(SETTINGS, "Elige el ancho de papel: 58 u 80 mm");
  const footer = String(form.get("footerMessage") ?? "").trim();
  if (footer.length > 240) done(SETTINGS, "El mensaje del ticket admite hasta 240 caracteres");
  try {
    await saveTicketSettings(tenantId, user.id, { paperMm: paper, autoOpen: form.get("autoOpen") === "on", showTerms: form.get("showTerms") === "on", showQr: form.get("showQr") === "on", footerMessage: footer || null });
  } catch (e) { if (isPending(e)) done(SETTINGS, PENDING); throw e; }
  await audit({ tenantId, actorId: user.id, action: "playground.ticket.settings", entity: "PlaygroundTicketSettings", entityId: tenantId, metadata: { paperMm: paper } });
  refresh();
  doneOk(SETTINGS, "Ajustes del ticket guardados");
}

/** Horario de atención: por día hasta dos tramos «desde–hasta»; sin ningún tramo en ningún día = sin restricción de horario. */
function hoursFromForm(form: FormData): { ok: true; json: string | null } | { ok: false; error: string } {
  const out: OpeningHours = {}; let any = false;
  for (let d = 0; d < 7; d++) {
    out[String(d)] = [];
    for (const n of [1, 2]) {
      const a = String(form.get(`open_${d}_${n}`) ?? "").trim(), b = String(form.get(`close_${d}_${n}`) ?? "").trim();
      if (!a && !b) continue;
      const s = toMinute(a), e = toMinute(b);
      if (s === null || e === null || s >= e) return { ok: false, error: "Revisa el horario de atención: cada tramo necesita hora de inicio y de fin válidas (inicio antes que fin)" };
      out[String(d)]!.push([a, b]); any = true;
    }
  }
  return { ok: true, json: any ? JSON.stringify(out) : null };
}

export async function saveCapacitySettingsAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("settings:limited");
  const p = parseCapacitySettings({ mode: form.get("mode"), ageMode: form.get("ageMode"), alertPercent: form.get("alertPercent") });
  if (!p.ok) done(SETTINGS, p.error);
  const h = hoursFromForm(form);
  if (!h.ok) done(SETTINGS, h.error);
  try { await saveCapacitySettings(tenantId, user.id, p.settings, h.json); } catch (e) { if (isPending(e)) done(SETTINGS, PENDING); throw e; }
  await audit({ tenantId, actorId: user.id, action: "playground.capacity.settings", entity: "PlayCapacitySettings", entityId: tenantId, metadata: { mode: p.settings.mode, ageMode: p.settings.ageMode, alertPercent: p.settings.alertPercent, hours: h.json !== null } });
  refresh();
  doneOk(SETTINGS, "Ajustes de capacidad guardados");
}

export async function createZoneAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("settings:limited");
  const p = parseZone({ name: form.get("name"), kind: form.get("kind"), capacity: form.get("capacity"), minAgeMonths: form.get("minAgeMonths"), maxAgeMonths: form.get("maxAgeMonths") });
  if (!p.ok) done(SETTINGS, p.error);
  if (!(await ludotecaV2Ready())) done(SETTINGS, PENDING);
  try {
    const z = await db.playZone.create({ data: { tenantId, ...p.zone } });
    await audit({ tenantId, actorId: user.id, action: "playground.zone.create", entity: "PlayZone", entityId: z.id, metadata: { capacity: p.zone.capacity } });
  } catch (e) {
    if (/UNIQUE|constraint/i.test(e instanceof Error ? e.message : "")) done(SETTINGS, "Ya existe una zona con ese nombre");
    throw e;
  }
  refresh();
  doneOk(SETTINGS, "Zona creada");
}

export async function updateZoneAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("settings:limited");
  const p = parseZone({ name: form.get("name"), kind: form.get("kind"), capacity: form.get("capacity"), minAgeMonths: form.get("minAgeMonths"), maxAgeMonths: form.get("maxAgeMonths") });
  if (!p.ok) done(SETTINGS, p.error);
  const id = String(form.get("id") ?? "");
  try {
    const r = await db.playZone.updateMany({ where: { id, tenantId }, data: p.zone });
    if (r.count !== 1) done(SETTINGS, "Zona no encontrada");
  } catch (e) {
    if (/UNIQUE|constraint/i.test(e instanceof Error ? e.message : "")) done(SETTINGS, "Ya existe una zona con ese nombre");
    throw e;
  }
  await audit({ tenantId, actorId: user.id, action: "playground.zone.update", entity: "PlayZone", entityId: id, metadata: { capacity: p.zone.capacity } });
  refresh();
  doneOk(SETTINGS, "Zona actualizada");
}

/** Las zonas no se borran (hay sesiones que las usaron): se desactivan y dejan de ofrecerse. */
export async function setZoneActiveAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("settings:limited");
  const id = String(form.get("id") ?? ""), active = form.get("active") === "1";
  const r = await db.playZone.updateMany({ where: { id, tenantId }, data: { isActive: active } });
  if (r.count !== 1) done(SETTINGS, "Zona no encontrada");
  await audit({ tenantId, actorId: user.id, action: active ? "playground.zone.activate" : "playground.zone.deactivate", entity: "PlayZone", entityId: id });
  refresh();
  doneOk(SETTINGS, active ? "Zona activada" : "Zona desactivada");
}

export async function createCapacityRuleAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("settings:limited");
  const p = parseRule({ label: form.get("label"), zoneId: form.get("zoneId"), days: form.getAll("days"), start: form.get("start"), end: form.get("end"), capacity: form.get("capacity") });
  if (!p.ok) done(SETTINGS, p.error);
  if (!(await ludotecaV2Ready())) done(SETTINGS, PENDING);
  if (p.rule.zoneId) {
    const z = await db.playZone.findFirst({ where: { id: p.rule.zoneId, tenantId }, select: { id: true } });    // la zona debe ser de ESTE establecimiento
    if (!z) done(SETTINGS, "La zona elegida no existe");
  }
  const r = await db.playCapacityRule.create({ data: { tenantId, ...p.rule } });
  await audit({ tenantId, actorId: user.id, action: "playground.capacity.rule.create", entity: "PlayCapacityRule", entityId: r.id, metadata: { capacity: p.rule.capacity } });
  refresh();
  doneOk(SETTINGS, "Regla de capacidad creada");
}

export async function setCapacityRuleActiveAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("settings:limited");
  const id = String(form.get("id") ?? ""), active = form.get("active") === "1";
  const r = await db.playCapacityRule.updateMany({ where: { id, tenantId }, data: { isActive: active } });
  if (r.count !== 1) done(SETTINGS, "Regla no encontrada");
  await audit({ tenantId, actorId: user.id, action: active ? "playground.capacity.rule.activate" : "playground.capacity.rule.deactivate", entity: "PlayCapacityRule", entityId: id });
  refresh();
  doneOk(SETTINGS, active ? "Regla activada" : "Regla desactivada");
}

// ---------- Ticket ----------
const ticketPage = (sessionId: string) => `/playground/tickets/${sessionId}`;

/** Emite el ticket de una sesión que no lo tiene (p. ej. ingresó antes de la migración 0026). */
export async function issueTicketAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  const sessionId = String(form.get("sessionId") ?? "");
  const n = await ensureTicket(tenantId, user.id, sessionId);
  if (n === null) done("/playground/live", "No se pudo emitir el ticket (la sesión no existe o falta aplicar la migración 0026)");
  await audit({ tenantId, actorId: user.id, action: "playground.ticket.issue", entity: "PlaygroundSession", entityId: sessionId, metadata: { number: n } });
  done(ticketPage(sessionId));
}

/** Cuenta una impresión: la primera es el original; las siguientes, reimpresiones auditadas. Devuelve el número de reimpresión. */
export async function registerPrintAction(sessionId: string): Promise<{ reprint: number } | { error: string }> {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  try { return { reprint: await registerPrintCount(tenantId, user.id, String(sessionId)) }; } catch { return { error: "No se pudo registrar la impresión" }; }
}

/** Cambia la nota de un ticket (vacío = volver a la nota por defecto de la configuración). Solo cambia ese texto; queda auditado. */
export async function saveTicketNoteAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  const sessionId = String(form.get("sessionId") ?? "");
  const r = await updateTicketNote(tenantId, sessionId, form.get("note"));
  if (!r.ok) done(ticketPage(sessionId), r.error);
  await audit({ tenantId, actorId: user.id, action: "playground.ticket.note", entity: "PlaygroundSession", entityId: sessionId, metadata: { custom: r.note !== null } });
  revalidatePath(ticketPage(sessionId));
  doneOk(ticketPage(sessionId), r.note === null ? "El ticket vuelve a usar la nota por defecto" : "Nota del ticket guardada");
}

export async function sendTicketAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  const sessionId = String(form.get("sessionId") ?? "");
  const r = await sendTicketWhatsApp({ tenantId, userId: user.id, sessionId });
  if (!r.ok) done(ticketPage(sessionId), r.reason);
  await audit({ tenantId, actorId: user.id, action: "playground.ticket.whatsapp", entity: "PlaygroundSession", entityId: sessionId });
  revalidatePath(ticketPage(sessionId));
  doneOk(ticketPage(sessionId), "Ticket enviado por WhatsApp");
}
