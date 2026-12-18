"use server";
import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { requireModule, requirePermission } from "@/lib/rbac";
import { BillingError, getOpenSession } from "@/lib/billing/service";
import { done, doneOk } from "@/lib/utils/flow";
import { parsePosPayment } from "@/lib/pos/form";
import { voucherFromForm } from "@/lib/sunat/form";
import { issueAfterSale } from "@/lib/sunat/service";
import {
  addProgress, addSession, addSlot, cancelEnrollment, cancelSession, completeSession, dropIn, enrollChild, generateSessions, markAttendance, payEnrollment, removeSlot, saveWorkshop, setWorkshopStatus, updateSessionNotes,
} from "@/lib/workshops/service";

const text = (f: FormData, k: string, max = 300) => String(f.get(k) ?? "").trim().slice(0, max);
const id = (f: FormData, k: string) => text(f, k, 64).replace(/[^\w-]/g, "");
const LIST = "/workshops";
const one = (w: string) => `${LIST}/${w}`;
const sessionUrl = (s: string) => `${LIST}/sessions/${s}`;
async function run<T>(back: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (e instanceof BillingError) done(back, e.message); throw e; }
}
const refresh = () => { revalidatePath(LIST); revalidatePath("/cash-register"); };
const viewer = (u: { id: string; role: string }) => ({ id: u.id, role: u.role });

export async function saveWorkshopAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:manage");
  const wid = id(form, "workshopId") || null, back = wid ? one(wid) : `${LIST}/new`;
  const r = await run(back, () => saveWorkshop(tenantId, user.id, wid, Object.fromEntries(["name", "description", "category", "minAgeYears", "maxAgeYears", "objectives", "responsibleName", "responsibleUserId", "capacity", "durationMinutes", "price", "dropInPrice", "materials"].map((k) => [k, form.get(k)]))));
  refresh();
  doneOk(one(r), wid ? "Taller actualizado" : "Taller creado: define su horario y genera las sesiones");
}

export async function setWorkshopStatusAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:manage");
  const wid = id(form, "workshopId"), st = text(form, "status");
  if (st !== "ACTIVE" && st !== "PAUSED" && st !== "ARCHIVED") done(one(wid), "Estado no válido");
  await run(one(wid), () => setWorkshopStatus(tenantId, user.id, wid, st));
  refresh();
  doneOk(one(wid), st === "ACTIVE" ? "Taller activado" : st === "PAUSED" ? "Taller en pausa (no recibe inscripciones)" : "Taller archivado");
}

export async function addSlotAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:manage");
  const wid = id(form, "workshopId");
  await run(one(wid), () => addSlot(tenantId, user.id, wid, form.get("weekday"), form.get("startTime")));
  revalidatePath(one(wid));
  doneOk(one(wid), "Horario agregado");
}
export async function removeSlotAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:manage");
  const wid = id(form, "workshopId");
  await run(one(wid), () => removeSlot(tenantId, user.id, id(form, "slotId")));
  revalidatePath(one(wid));
  doneOk(one(wid), "Horario quitado (las sesiones ya programadas no cambian)");
}
export async function generateSessionsAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:manage");
  const wid = id(form, "workshopId");
  const r = await run(one(wid), () => generateSessions(tenantId, user.id, wid, Number(form.get("weeks")), text(form, "from", 10) || undefined));
  refresh();
  doneOk(one(wid), `${r.created} sesión(es) programada(s)${r.skipped ? ` · ${r.skipped} ya existían` : ""}`);
}
export async function addSessionAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:manage");
  const wid = id(form, "workshopId");
  await run(one(wid), () => addSession(tenantId, user.id, wid, text(form, "date", 10), text(form, "startTime", 5)));
  refresh();
  doneOk(one(wid), "Sesión agregada al calendario");
}
export async function cancelSessionAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:manage");
  const sid = id(form, "sessionId");
  await run(sessionUrl(sid), () => cancelSession(tenantId, user.id, sid, text(form, "reason", 120)));
  refresh();
  doneOk(sessionUrl(sid), "Sesión cancelada");
}
export async function completeSessionAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:run");
  const sid = id(form, "sessionId");
  await run(sessionUrl(sid), () => completeSession(tenantId, user.id, viewer(user), sid, text(form, "activities", 2000), text(form, "notes", 2000)));
  refresh();
  doneOk(sessionUrl(sid), "Sesión terminada: actividades y observaciones guardadas");
}
export async function updateSessionNotesAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:run");
  const sid = id(form, "sessionId");
  await run(sessionUrl(sid), () => updateSessionNotes(tenantId, user.id, viewer(user), sid, text(form, "activities", 2000), text(form, "notes", 2000)));
  revalidatePath(sessionUrl(sid));
  doneOk(sessionUrl(sid), "Notas actualizadas");
}

export async function enrollAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:enroll");
  const wid = id(form, "workshopId"), back = one(wid);
  const pending = form.get("pending") === "on";
  let pay = null;
  if (!pending) {
    const p = parsePosPayment(form);
    if ("error" in p) done(back, p.error);
    if (!(await getOpenSession(tenantId))) done(back, "No hay un turno de caja abierto: abre el turno para cobrar o deja el pago pendiente");
    pay = p;
  }
  const r = await run(back, () => enrollChild({ tenantId, userId: user.id, workshopId: wid, childId: id(form, "childId"), guardianId: id(form, `g-${id(form, "childId")}`) || null, pay, idempotencyKey: text(form, "key", 64) || randomUUID() }));
  if (r.saleId) await issueAfterSale({ tenantId, userId: user.id, saleId: r.saleId, choice: voucherFromForm(form) }).catch(() => undefined);
  refresh();
  const warn = r.ageWarning ? ` (aviso: la edad del niño está ${r.ageWarning === "BELOW" ? "por debajo" : "por encima"} de la recomendada)` : "";
  doneOk(back, r.status === "WAITLIST" ? `Sin cupo: ${"quedó en la lista de espera"}${warn}` : `Inscrito${r.saleId ? " y cobrado" : pending ? " con pago pendiente" : ""}${warn}`);
}

export async function payEnrollmentAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:enroll");
  const wid = id(form, "workshopId"), back = one(wid);
  const pay = parsePosPayment(form);
  if ("error" in pay) done(back, pay.error);
  if (!(await getOpenSession(tenantId))) done(back, "No hay un turno de caja abierto: abre el turno para cobrar");
  const r = await run(back, () => payEnrollment({ tenantId, userId: user.id, enrollmentId: id(form, "enrollmentId"), pay, idempotencyKey: text(form, "key", 64) || randomUUID() }));
  await issueAfterSale({ tenantId, userId: user.id, saleId: r.saleId, choice: voucherFromForm(form) }).catch(() => undefined);
  refresh();
  doneOk(back, "Pago registrado");
}

export async function cancelEnrollmentAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:enroll");
  const wid = id(form, "workshopId");
  await run(one(wid), () => cancelEnrollment(tenantId, user.id, id(form, "enrollmentId"), text(form, "reason", 120)));
  refresh();
  doneOk(one(wid), "Inscripción cancelada (si había un cobro, se devuelve desde Caja); avanzó la lista de espera");
}

export async function markAttendanceAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:run");
  const sid = id(form, "sessionId");
  const st = text(form, "status");
  if (st !== "PRESENT" && st !== "ABSENT" && st !== "EXCUSED") done(sessionUrl(sid), "Estado no válido");
  await run(sessionUrl(sid), () => markAttendance({ tenantId, userId: user.id, viewer: viewer(user), sessionId: sid, childId: id(form, "childId"), status: st, note: text(form, "note", 300) }));
  revalidatePath(sessionUrl(sid));
  doneOk(sessionUrl(sid), "Asistencia registrada");
}

export async function dropInAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:enroll");
  const sid = id(form, "sessionId"), back = sessionUrl(sid);
  const pending = form.get("free") === "on";
  let pay = null;
  if (!pending) {
    const p = parsePosPayment(form);
    if ("error" in p) done(back, p.error);
    if (!(await getOpenSession(tenantId))) done(back, "No hay un turno de caja abierto: abre el turno para cobrar");
    pay = p;
  }
  const r = await run(back, () => dropIn({ tenantId, userId: user.id, sessionId: sid, childId: id(form, "childId"), pay, idempotencyKey: text(form, "key", 64) || randomUUID() }));
  if (r.saleId) await issueAfterSale({ tenantId, userId: user.id, saleId: r.saleId, choice: voucherFromForm(form) }).catch(() => undefined);
  refresh();
  doneOk(back, r.saleId ? "Visita suelta registrada y cobrada" : "Visita suelta registrada (sin cobro)");
}

export async function addProgressAction(form: FormData) {
  await requireModule("WORKSHOPS");
  const { user, tenantId } = await requirePermission("workshops:run");
  const sid = id(form, "sessionId"), back = sid ? sessionUrl(sid) : one(id(form, "workshopId"));
  await run(back, () => addProgress({ tenantId, userId: user.id, viewer: viewer(user), workshopId: id(form, "workshopId"), childId: id(form, "childId"), sessionId: sid || null, rating: form.get("rating"), note: form.get("note"), visibleToParents: form.get("visible") === "on" }));
  revalidatePath(back);
  doneOk(back, "Nota de progreso guardada");
}
