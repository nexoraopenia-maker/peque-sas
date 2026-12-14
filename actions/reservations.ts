"use server";
import { revalidatePath } from "next/cache";
import { requirePermission, requireModule } from "@/lib/rbac";
import { tenantDb } from "@/lib/db/tenant";
import { tenantHasModule } from "@/lib/plans/modules";
import { BillingError, payReservation } from "@/lib/billing/service";
import { voucherFromForm, toSale } from "@/lib/sunat/form";
import { issueAfterSale } from "@/lib/sunat/service";
import { parsePayment } from "@/lib/billing/form";
import { parseSoles } from "@/lib/billing/money";
import {
  cancelReservation, completeReservation, confirmReservation, createReservation, markNoShow, markReminderSent,
} from "@/lib/reservations/service";
import { isDate, isTime } from "@/lib/reservations/calendar";
import { done, doneOk } from "@/lib/utils/flow";
import { audit } from "@/lib/audit";
import { describeSendFailure, sendReminderClaimed } from "@/lib/whatsapp/notify";
import { addCustomLine, addExtraLine, assignStaff, refundReservation, removeLine, resolveSelection, unassignStaff, updateReservation } from "@/lib/reservations/events";
import { advanceFor } from "@/lib/reservations/pricing";

const SERVICES = ["LUDOTECA", "CUMPLEANOS", "GUARDERIA", "EVENTO"] as const;
const text = (f: FormData, k: string, max = 300) => String(f.get(k) ?? "").trim().slice(0, max);

/** Cada servicio exige el módulo contratado (comprobación en servidor). */
function serviceAllowed(modules: unknown, s: (typeof SERVICES)[number]) {
  return s === "GUARDERIA" ? tenantHasModule(modules, "DAYCARE") : tenantHasModule(modules, "PLAYGROUND");
}

async function run<T>(back: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof BillingError) done(back, e.message);
    throw e;
  }
}

export async function createReservationAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("reservations:write");
  const NEW = "/reservations/new";
  const serviceType = text(form, "serviceType") as (typeof SERVICES)[number];
  if (!SERVICES.includes(serviceType) || !serviceAllowed(user.tenant?.modules, serviceType)) done(NEW, "Servicio no disponible en tu plan");
  const manualTotal = parseSoles(text(form, "total") || "0");
  const manualRequired = text(form, "advanceRequired") === "" ? null : parseSoles(text(form, "advanceRequired"));
  const discount = parseSoles(text(form, "discount") || "0");
  if (manualTotal === null || discount === null || (text(form, "advanceRequired") !== "" && manualRequired === null)) done(NEW, "Importe inválido (máx. 2 decimales)");
  // Paquete y extras (Fase 6b): el servidor calcula el total con los precios del catálogo de HOY; el navegador nunca fija precios
  const extras = [...form.keys()].filter((k) => k.startsWith("extra_")).flatMap((k) => { const qty = Number(form.get(k)); return qty > 0 ? [{ id: k.slice(6), qty }] : []; });
  const attendees = Number(form.get("attendees")), startTime = text(form, "startTime", 5), endTime = text(form, "endTime", 5);
  const sel = await run(NEW, () => resolveSelection(tenantId, { serviceType, attendees, startTime, endTime, packageId: text(form, "packageId", 64) || null, extras, discountCents: discount }));
  const total = sel.lines.length ? sel.lines.reduce((n, l) => n + l.totalCents, 0) : manualTotal;
  const suggested = sel.pkg ? advanceFor(total, sel.pkg.advanceBp) : 0;
  const required = manualRequired ?? suggested;
  const id = await run(NEW, () => createReservation({
    tenantId, userId: user.id, serviceType, childId: text(form, "childId", 64) || null, spaceId: text(form, "spaceId", 64) || null,
    contactName: text(form, "contactName", 120), contactPhone: text(form, "contactPhone", 20), date: text(form, "date", 10),
    startTime, endTime, attendees,
    packageName: sel.pkg?.name ?? text(form, "packageName", 80), details: text(form, "details", 1000), notes: text(form, "notes", 500),
    totalAmountCents: total, advanceRequiredCents: required, lines: sel.lines, checklist: sel.pkg?.checklist,
  }));
  await audit({ tenantId, actorId: user.id, action: "reservation.create", entity: "Reservation", entityId: id, metadata: { serviceType } });
  revalidatePath("/reservations");
  done(`/reservations/${id}`);
}

const detail = (id: string) => `/reservations/${encodeURIComponent(id)}`;

export async function reservationStatusAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("reservations:write");
  const id = text(form, "id", 64);
  const op = text(form, "op", 20);
  let shortages: string[] = [];
  await run(detail(id), async () => {
    if (op === "confirm") await confirmReservation(tenantId, id);
    else if (op === "cancel") await cancelReservation(tenantId, id, form.get("retain") === "on");
    else if (op === "noshow") await markNoShow(tenantId, id);
    else if (op === "complete") { const r = await completeReservation(tenantId, id, user.id); if (r.shortages.length) shortages = r.shortages; }
    else if (op === "remind") await markReminderSent(tenantId, user.id, id);
    else throw new BillingError("Operación no válida");
  });
  await audit({ tenantId, actorId: user.id, action: `reservation.${op}`, entity: "Reservation", entityId: id, metadata: shortages.length ? { kitShortages: shortages.length } : undefined });
  revalidatePath("/reservations");
  if (shortages.length) doneOk(detail(id), `Reserva completada. Faltaron insumos del kit: ${shortages.join("; ")}`);
  done(form.get("back") === "reminders" ? "/reservations/reminders" : detail(id));
}

export async function payReservationAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("cash:use");
  const id = text(form, "id", 64);
  const pay = parsePayment(form);
  if ("error" in pay) done(detail(id), pay.error);
  const cents = parseSoles(text(form, "payAmount"));
  if (cents === null || cents <= 0) done(detail(id), "Monto a cobrar inválido");
  const { saleId } = await run(detail(id), () => payReservation({ tenantId, userId: user.id, reservationId: id, amountCents: cents, pay, idempotencyKey: text(form, "key", 64) }));
  await audit({ tenantId, actorId: user.id, action: "reservation.pay", entity: "Sale", entityId: saleId });
  const warn = await issueAfterSale({ tenantId, userId: user.id, saleId, choice: voucherFromForm(form) });
  revalidatePath("/reservations");
  toSale(saleId, warn);
}

export async function addChecklistItemAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { tenantId } = await requirePermission("reservations:write");
  const id = text(form, "id", 64), label = text(form, "label", 120);
  if (label.length < 2) done(detail(id), "Escribe la tarea");
  const tdb = tenantDb(tenantId);
  if (!(await tdb.reservation.findFirst({ where: { id } }))) done("/reservations", "Reserva no encontrada");
  await tdb.reservationChecklistItem.create({ data: { reservationId: id, label } as never });
  revalidatePath(detail(id));
  done(detail(id));
}

export async function toggleChecklistItemAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { tenantId } = await requirePermission("reservations:write");
  const id = text(form, "id", 64), itemId = text(form, "itemId", 64);
  await tenantDb(tenantId).reservationChecklistItem.updateMany({ where: { id: itemId, reservationId: id }, data: { done: form.get("done") === "true" } });
  revalidatePath(detail(id));
  done(detail(id));
}

export async function createSpaceAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("settings:limited");
  const name = text(form, "name", 60), capacity = Number(form.get("capacity"));
  if (!name || !Number.isSafeInteger(capacity) || capacity < 1 || capacity > 2000) done("/reservations/settings", "Datos del espacio inválidos");
  const s = await tenantDb(tenantId).reservationSpace.create({ data: { name, capacity } as never });
  await audit({ tenantId, actorId: user.id, action: "reservation.space.create", entity: "ReservationSpace", entityId: s.id });
  revalidatePath("/reservations/settings");
  done("/reservations/settings");
}

export async function createBlockAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("settings:limited");
  const BACK = "/reservations/settings";
  const date = text(form, "date", 10), start = text(form, "startTime", 5), end = text(form, "endTime", 5), reason = text(form, "reason", 120);
  if (!isDate(date) || !isTime(start) || !isTime(end) || start >= end || reason.length < 2) done(BACK, "Datos del bloqueo inválidos");
  const tdb = tenantDb(tenantId);
  const spaceId = text(form, "spaceId", 64) || null;
  if (spaceId && !(await tdb.reservationSpace.findFirst({ where: { id: spaceId } }))) done(BACK, "Espacio no válido");
  const b = await tdb.scheduleBlock.create({ data: { date, startTime: start, endTime: end, spaceId, reason, createdById: user.id } as never });
  await audit({ tenantId, actorId: user.id, action: "reservation.block.create", entity: "ScheduleBlock", entityId: b.id });
  revalidatePath("/reservations");
  done(BACK);
}

export async function deleteBlockAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("settings:limited");
  const id = text(form, "id", 64);
  const r = await tenantDb(tenantId).scheduleBlock.deleteMany({ where: { id } });
  if (r.count) await audit({ tenantId, actorId: user.id, action: "reservation.block.delete", entity: "ScheduleBlock", entityId: id });
  revalidatePath("/reservations");
  done("/reservations/settings");
}


/** Recordatorio por WhatsApp (plantilla o texto en ventana). El reclamo atómico evita duplicados con el cron. */
export async function sendReservationReminderAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("reservations:write");
  const id = text(form, "id", 64);
  const r = await sendReminderClaimed({ tenantId, reservationId: id, sentById: user.id });
  if (!r.ok) done(detail(id), describeSendFailure(r));
  await audit({ tenantId, actorId: user.id, action: "reservation.remind.whatsapp", entity: "Reservation", entityId: id });
  revalidatePath("/reservations");
  done(detail(id));
}


// ---------- Fase 6b: edición, líneas, personal y devoluciones ----------
const soles = (f: FormData, k: string) => parseSoles(text(f, k));

export async function updateReservationAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("reservations:write");
  const id = text(form, "id", 64);
  const r = await run(detail(id), () => updateReservation({
    tenantId, reservationId: id, date: text(form, "date", 10), startTime: text(form, "startTime", 5), endTime: text(form, "endTime", 5), attendees: Number(form.get("attendees")),
    spaceId: text(form, "spaceId", 64) || null, contactName: text(form, "contactName", 120), contactPhone: text(form, "contactPhone", 20), details: text(form, "details", 1000), notes: text(form, "notes", 500),
  }));
  // Sin los datos personales del contacto en la auditoría
  await audit({ tenantId, actorId: user.id, action: "reservation.update", entity: "Reservation", entityId: id, metadata: { rescheduled: r.rescheduled, totalCents: r.total } });
  revalidatePath("/reservations"); revalidatePath(detail(id));
  doneOk(detail(id), r.rescheduled ? "Reserva actualizada y reprogramada." : "Reserva actualizada.");
}

export async function addExtraLineAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("reservations:write");
  const id = text(form, "id", 64);
  const r = await run(detail(id), () => addExtraLine(tenantId, id, text(form, "extraId", 64), Number(form.get("qty") || 1)));
  await audit({ tenantId, actorId: user.id, action: "reservation.line.add", entity: "Reservation", entityId: id, metadata: { totalCents: r.total } });
  revalidatePath(detail(id)); doneOk(detail(id), "Extra añadido.");
}

export async function addCustomLineAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("reservations:write");
  const id = text(form, "id", 64);
  const cents = soles(form, "amount");
  if (cents === null) done(detail(id), "Importe inválido (máx. 2 decimales)");
  const signed = form.get("kind") === "discount" ? -Math.abs(cents) : cents;
  const r = await run(detail(id), () => addCustomLine(tenantId, id, text(form, "name", 120), signed));
  await audit({ tenantId, actorId: user.id, action: "reservation.line.add", entity: "Reservation", entityId: id, metadata: { totalCents: r.total, custom: true } });
  revalidatePath(detail(id)); doneOk(detail(id), signed < 0 ? "Descuento aplicado." : "Cargo añadido.");
}

export async function removeLineAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("reservations:write");
  const id = text(form, "id", 64);
  const r = await run(detail(id), () => removeLine(tenantId, id, text(form, "lineId", 64)));
  await audit({ tenantId, actorId: user.id, action: "reservation.line.remove", entity: "Reservation", entityId: id, metadata: { totalCents: r.total } });
  revalidatePath(detail(id)); doneOk(detail(id), "Línea quitada.");
}

export async function assignStaffAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("reservations:write");
  const id = text(form, "id", 64);
  await run(detail(id), () => assignStaff(tenantId, id, text(form, "userId", 64), text(form, "label", 60)));
  await audit({ tenantId, actorId: user.id, action: "reservation.staff.assign", entity: "Reservation", entityId: id });
  revalidatePath(detail(id)); doneOk(detail(id), "Trabajador asignado.");
}

export async function unassignStaffAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("reservations:write");
  const id = text(form, "id", 64);
  await run(detail(id), () => unassignStaff(tenantId, id, text(form, "userId", 64)));
  await audit({ tenantId, actorId: user.id, action: "reservation.staff.unassign", entity: "Reservation", entityId: id });
  revalidatePath(detail(id)); doneOk(detail(id), "Asignación quitada.");
}

/** Devolver un adelanto o abono: solo propietario y administrador (permiso refunds:manage); exige turno de caja abierto y un motivo. */
export async function refundReservationAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("refunds:manage");
  const id = text(form, "id", 64);
  const cents = soles(form, "amount");
  if (cents === null || cents <= 0) done(detail(id), "Monto a devolver inválido");
  const method = text(form, "method", 20) as "EFECTIVO" | "YAPE_PLIN" | "TARJETA" | "TRANSFERENCIA";
  if (!["EFECTIVO", "YAPE_PLIN", "TARJETA", "TRANSFERENCIA"].includes(method)) done(detail(id), "Método no válido");
  const r = await run(detail(id), () => refundReservation({ tenantId, userId: user.id, reservationId: id, amountCents: cents, method, reason: text(form, "reason", 200), idempotencyKey: text(form, "key", 64) }));
  await audit({ tenantId, actorId: user.id, action: "reservation.refund", entity: "Reservation", entityId: id, metadata: { amountCents: cents, method, duplicate: r.duplicate, pointsReversed: r.pointsReversed } });
  revalidatePath(detail(id)); revalidatePath("/cash-register");
  doneOk(detail(id), r.duplicate ? "Esa devolución ya estaba registrada." : `Devolución registrada.${r.pointsReversed > 0 ? ` Se revirtieron ${r.pointsReversed} puntos de fidelización${r.pointsReversed < r.pointsIntended ? ` (de ${r.pointsIntended}: el apoderado ya había canjeado el resto)` : ""}.` : ""}`);
}

