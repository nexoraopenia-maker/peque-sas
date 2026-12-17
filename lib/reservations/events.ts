import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { BillingError, retryBusy, type Tx } from "@/lib/billing/service";
import { limaDate, limaMinutesOfDay } from "@/lib/utils/date";
import { reverseRefundedPoints } from "@/lib/marketing/loyalty";
import { isDate, isTime } from "./calendar";
import { groupForReservation, type GroupedLine } from "@/lib/accounts/pure";
import { needsSpace, type ReservationService } from "./status";
import {
  MAX_LINES, advanceFor, isUnit, kitNeeds, minutesBetween, parseChecklist, parseKit, priceLine, refundableCents, totalChangeError, totalOf,
  type KitItem, type LineUnit, type PricedLine,
} from "./pricing";

/**
 * Eventos y shows (Fase 6b): catálogo de paquetes y extras, líneas de reserva, edición y reprogramación, devoluciones, kits y personal.
 * Depende de la migración 0023; sin ella `eventsReady()` es false, las reservas siguen funcionando con su total guardado y lo nuevo explica qué falta.
 * Todas las consultas llevan el tenantId y los ids que llegan del navegador se validan dentro del establecimiento.
 */
export const eventsReady = () => tableExists("EventPackage");
export const MIGRATION_HINT = "Falta aplicar la migración 0023 en la base de datos: esta función aún no está disponible";
const SERVICES = ["LUDOTECA", "CUMPLEANOS", "GUARDERIA", "EVENTO"] as const;
const OPEN = ["PENDING", "CONFIRMED"] as const;
const hhmmNow = () => { const m = limaMinutesOfDay(new Date()); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const isUnique = (e: unknown) => /UNIQUE|constraint/i.test(e instanceof Error ? e.message : "");
async function need(tenantId?: string) { if (!(await eventsReady())) throw new BillingError(MIGRATION_HINT); return tenantId; }

// ---------- Catálogo ----------
export type PackageInput = { id?: string; name: string; serviceType: string; basePriceCents: number; durationMinutes: number; includedGuests: number; advanceBp: number; checklist: string[] };
export type ExtraInput = { id?: string; name: string; priceCents: number; unit: string; kit: KitItem[] };

const intIn = (v: number, min: number, max: number, what: string) => { if (!Number.isSafeInteger(v) || v < min || v > max) throw new BillingError(`${what}: indica un número entre ${min} y ${max}`); return v; };
const nameOk = (v: string) => { const n = v.trim(); if (n.length < 2 || n.length > 80) throw new BillingError("El nombre debe tener entre 2 y 80 caracteres"); return n; };
const MAX_PRICE = 10_000_000;                        // S/ 100 000

export async function listCatalog(tenantId: string, o: { activeOnly?: boolean } = {}) {
  if (!(await eventsReady())) return { packages: [], extras: [] };
  const where = { tenantId, ...(o.activeOnly ? { isActive: true } : {}) };
  const [packages, extras] = await Promise.all([db.eventPackage.findMany({ where, orderBy: { name: "asc" } }), db.eventExtra.findMany({ where, orderBy: { name: "asc" } })]);
  return { packages: packages.map((p) => ({ ...p, checklist: parseChecklist(p.checklist) })), extras: extras.map((e) => ({ ...e, kit: parseKit(e.kit) })) };
}

export async function savePackage(tenantId: string, i: PackageInput) {
  await need();
  const name = nameOk(i.name);
  if (!SERVICES.includes(i.serviceType as ReservationService)) throw new BillingError("Servicio no válido");
  const data = {
    name, serviceType: i.serviceType, basePriceCents: intIn(i.basePriceCents, 0, MAX_PRICE, "Precio"), durationMinutes: intIn(i.durationMinutes, 15, 1440, "Duración (minutos)"),
    includedGuests: intIn(i.includedGuests, 0, 1000, "Invitados incluidos"), advanceBp: intIn(i.advanceBp, 0, 10000, "Adelanto sugerido"), checklist: parseChecklist(i.checklist),
  };
  try {
    if (i.id) {
      const r = await db.eventPackage.updateMany({ where: { id: i.id, tenantId }, data });
      if (r.count !== 1) throw new BillingError("Paquete no encontrado");
      return i.id;
    }
    return (await db.eventPackage.create({ data: { tenantId, ...data } })).id;
  } catch (e) { if (isUnique(e)) throw new BillingError("Ya existe un paquete con ese nombre"); throw e; }
}

export async function saveExtra(tenantId: string, i: ExtraInput) {
  await need();
  const name = nameOk(i.name);
  if (!isUnit(i.unit)) throw new BillingError("Unidad no válida");
  const kit = parseKit(i.kit);
  if (new Set(kit.map((k) => k.productId)).size !== kit.length) throw new BillingError("Un insumo no puede repetirse en el kit");
  if (kit.length) {
    const found = await db.product.count({ where: { tenantId, id: { in: kit.map((k) => k.productId) } } });
    if (found !== kit.length) throw new BillingError("Algún insumo del kit no existe en tu inventario");
  }
  const data = { name, priceCents: intIn(i.priceCents, 0, MAX_PRICE, "Precio"), unit: i.unit, kit };
  try {
    if (i.id) {
      const r = await db.eventExtra.updateMany({ where: { id: i.id, tenantId }, data });
      if (r.count !== 1) throw new BillingError("Extra no encontrado");
      return i.id;
    }
    return (await db.eventExtra.create({ data: { tenantId, ...data } })).id;
  } catch (e) { if (isUnique(e)) throw new BillingError("Ya existe un extra con ese nombre"); throw e; }
}

export async function setCatalogActive(tenantId: string, kind: "PACKAGE" | "EXTRA", id: string, isActive: boolean) {
  await need();
  const r = kind === "PACKAGE" ? await db.eventPackage.updateMany({ where: { id, tenantId }, data: { isActive } }) : await db.eventExtra.updateMany({ where: { id, tenantId }, data: { isActive } });
  if (r.count !== 1) throw new BillingError("Elemento no encontrado");
}

// ---------- Selección y líneas ----------
export type Selection = { packageId?: string | null; extras?: { id: string; qty: number }[]; discountCents?: number };

/**
 * Convierte lo elegido en líneas con el precio de HOY (se guardan como instantánea). Paquete y extras deben estar activos, ser del
 * establecimiento y —el paquete— del mismo tipo de servicio. Nunca se confía en precios que lleguen del navegador.
 */
export async function resolveSelection(tenantId: string, i: { serviceType: ReservationService; attendees: number; startTime: string; endTime: string } & Selection) {
  const lines: PricedLine[] = [];
  let pkg: { name: string; advanceBp: number; checklist: string[] } | null = null;
  const minutes = minutesBetween(i.startTime, i.endTime);
  if (!i.packageId && !(i.extras?.length) && !i.discountCents) return { lines, pkg };
  await need();
  if (i.packageId) {
    const p = await db.eventPackage.findFirst({ where: { id: i.packageId, tenantId, isActive: true } });
    if (!p) throw new BillingError("Paquete no válido o inactivo");
    if (p.serviceType !== i.serviceType) throw new BillingError("Ese paquete es de otro tipo de servicio");
    lines.push(priceLine({ kind: "PACKAGE", refId: p.id, name: p.name, unit: "FIXED", baseQuantity: 1, unitPriceCents: p.basePriceCents, attendees: i.attendees, durationMinutes: minutes }));
    pkg = { name: p.name, advanceBp: p.advanceBp, checklist: parseChecklist(p.checklist) };
  }
  const chosen = new Map<string, number>();
  for (const e of i.extras ?? []) { if (!Number.isSafeInteger(e.qty) || e.qty < 1 || e.qty > 1000) throw new BillingError("Cantidad de extra inválida"); chosen.set(e.id, (chosen.get(e.id) ?? 0) + e.qty); }
  if (chosen.size) {
    const rows = await db.eventExtra.findMany({ where: { tenantId, isActive: true, id: { in: [...chosen.keys()] } } });
    if (rows.length !== chosen.size) throw new BillingError("Algún extra no es válido o está inactivo");
    for (const r of rows) lines.push(priceLine({ kind: "EXTRA", refId: r.id, name: r.name, unit: r.unit as LineUnit, baseQuantity: chosen.get(r.id)!, unitPriceCents: r.priceCents, attendees: i.attendees, durationMinutes: minutes, kit: parseKit(r.kit) }));
  }
  if (i.discountCents) {
    if (!Number.isSafeInteger(i.discountCents) || i.discountCents < 0) throw new BillingError("Descuento inválido");
    if (i.discountCents > 0) lines.push(priceLine({ kind: "CUSTOM", name: "Descuento", unit: "FIXED", baseQuantity: 1, unitPriceCents: -i.discountCents, attendees: i.attendees, durationMinutes: minutes }));
  }
  if (lines.length > MAX_LINES) throw new BillingError(`Máximo ${MAX_LINES} líneas por reserva`);
  const total = totalOf(lines);
  if (total < 0) throw new BillingError("El descuento no puede superar el total");
  return { lines, pkg };
}

export const lineRows = (tenantId: string, reservationId: string, lines: PricedLine[]) =>
  lines.map((l) => ({ id: randomUUID(), tenantId, reservationId, kind: l.kind, refId: l.refId, name: l.name, unit: l.unit, baseQuantity: l.baseQuantity, quantity: l.quantity, unitPriceCents: l.unitPriceCents, totalCents: l.totalCents, kit: l.kit ?? undefined }));

type Res = { id: string; tenantId: string; status: string; serviceType: string; date: string; startTime: string; endTime: string; attendees: number; spaceId: string | null; totalAmountCents: number; advanceRequiredCents: number; advancePaidCents: number };

async function openReservation(q: Tx | typeof db, tenantId: string, id: string): Promise<Res> {
  const r = await (q as typeof db).reservation.findFirst({ where: { id, tenantId } });
  if (!r) throw new BillingError("Reserva no encontrada");
  if (!OPEN.includes(r.status as (typeof OPEN)[number])) throw new BillingError("Solo se pueden modificar reservas pendientes o confirmadas");
  return r as Res;
}

/** Adelanto requerido tras un cambio de total: el sugerido del paquete (si lo hay), si no el actual, siempre dentro del total. */
async function requiredAfter(tx: Tx, tenantId: string, reservationId: string, current: number, total: number) {
  const pkg = await tx.reservationLine.findFirst({ where: { tenantId, reservationId, kind: "PACKAGE" }, select: { refId: true } });
  const bp = pkg?.refId ? (await tx.eventPackage.findFirst({ where: { id: pkg.refId, tenantId }, select: { advanceBp: true } }))?.advanceBp ?? 0 : 0;
  return Math.min(total, bp > 0 ? advanceFor(total, bp) : current);
}

async function writeTotals(tx: Tx, r: Res) {
  const lines = await tx.reservationLine.findMany({ where: { tenantId: r.tenantId, reservationId: r.id } });
  const total = totalOf(lines);
  const bad = totalChangeError(total, r.advancePaidCents);
  if (bad) throw new BillingError(bad);
  const required = await requiredAfter(tx, r.tenantId, r.id, r.advanceRequiredCents, total);
  const n = await tx.reservation.updateMany({ where: { id: r.id, tenantId: r.tenantId, status: { in: [...OPEN] }, advancePaidCents: { lte: total } }, data: { totalAmountCents: total, advanceRequiredCents: required } });
  if (n.count !== 1) throw new BillingError("La reserva cambió mientras se editaba: vuelve a abrirla");
  return { total, required };
}

/** Una reserva sin líneas (total manual de antes de la 0023) se convierte en una línea «Total acordado» antes de añadir extras. */
async function ensureBaseLine(tx: Tx, r: Res) {
  if ((await tx.reservationLine.count({ where: { tenantId: r.tenantId, reservationId: r.id } })) > 0) return;
  if (r.totalAmountCents > 0) await tx.reservationLine.create({ data: { tenantId: r.tenantId, reservationId: r.id, kind: "CUSTOM", name: "Total acordado", unit: "FIXED", baseQuantity: 1, quantity: 1, unitPriceCents: r.totalAmountCents, totalCents: r.totalAmountCents } });
}

const duration = (r: { startTime: string; endTime: string }) => minutesBetween(r.startTime, r.endTime);

export async function addExtraLine(tenantId: string, reservationId: string, extraId: string, qty: number) {
  await need();
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 1000) throw new BillingError("Cantidad inválida");
  return retryBusy(() => db.$transaction(async (tx: Tx) => {
    const r = await openReservation(tx, tenantId, reservationId);
    const e = await tx.eventExtra.findFirst({ where: { id: extraId, tenantId, isActive: true } });
    if (!e) throw new BillingError("Extra no válido o inactivo");
    await ensureBaseLine(tx, r);
    if ((await tx.reservationLine.count({ where: { tenantId, reservationId } })) >= MAX_LINES) throw new BillingError(`Máximo ${MAX_LINES} líneas por reserva`);
    const l = priceLine({ kind: "EXTRA", refId: e.id, name: e.name, unit: e.unit as LineUnit, baseQuantity: qty, unitPriceCents: e.priceCents, attendees: r.attendees, durationMinutes: duration(r), kit: parseKit(e.kit) });
    await tx.reservationLine.create({ data: lineRows(tenantId, reservationId, [l])[0]! });
    return writeTotals(tx, r);
  }));
}

/** Línea libre (cargo o descuento, con su motivo como nombre); el importe puede ser negativo. */
export async function addCustomLine(tenantId: string, reservationId: string, name: string, amountCents: number) {
  await need();
  const n = name.trim();
  if (n.length < 3 || n.length > 120) throw new BillingError("Describe el concepto (3 a 120 caracteres)");
  if (!Number.isSafeInteger(amountCents) || amountCents === 0 || Math.abs(amountCents) > MAX_PRICE) throw new BillingError("Importe inválido");
  return retryBusy(() => db.$transaction(async (tx: Tx) => {
    const r = await openReservation(tx, tenantId, reservationId);
    await ensureBaseLine(tx, r);
    if ((await tx.reservationLine.count({ where: { tenantId, reservationId } })) >= MAX_LINES) throw new BillingError(`Máximo ${MAX_LINES} líneas por reserva`);
    await tx.reservationLine.create({ data: lineRows(tenantId, reservationId, [priceLine({ kind: "CUSTOM", name: n, unit: "FIXED", baseQuantity: 1, unitPriceCents: amountCents, attendees: r.attendees, durationMinutes: duration(r) })])[0]! });
    return writeTotals(tx, r);
  }));
}

/**
 * Consolida en la reserva (dentro de la transacción del llamador) los consumos de su cuenta: una línea «Consumo: …» por concepto y precio
 * (si no caben en el máximo de líneas, el resto se junta en una sola). El total y el adelanto sugerido se recalculan. Solo reservas abiertas.
 */
export async function appendConsumptionTx(tx: Tx, tenantId: string, reservationId: string, consumed: GroupedLine[]) {
  const r = await openReservation(tx, tenantId, reservationId);
  if (consumed.length === 0) return { total: r.totalAmountCents, lines: 0 };
  await ensureBaseLine(tx, r);
  const used = await tx.reservationLine.count({ where: { tenantId, reservationId } });
  const groups = groupForReservation(consumed, Math.max(1, MAX_LINES - used));
  for (const g of groups) {
    await tx.reservationLine.create({ data: { tenantId, reservationId, kind: "CUSTOM", name: (g.description.startsWith("Consumos adicionales") ? g.description : `Consumo: ${g.description}`).slice(0, 120), unit: "FIXED", baseQuantity: g.quantity, quantity: g.quantity, unitPriceCents: g.unitPriceCents, totalCents: g.totalCents } });
  }
  const t = await writeTotals(tx, r);
  return { total: t.total, lines: groups.length };
}

export async function removeLine(tenantId: string, reservationId: string, lineId: string) {
  await need();
  return retryBusy(() => db.$transaction(async (tx: Tx) => {
    const r = await openReservation(tx, tenantId, reservationId);
    const d = await tx.reservationLine.deleteMany({ where: { id: lineId, tenantId, reservationId } });
    if (d.count !== 1) throw new BillingError("Línea no encontrada");
    return writeTotals(tx, r);
  }));
}

// ---------- Editar y reprogramar ----------
export type ReservationEdit = { tenantId: string; reservationId: string; date: string; startTime: string; endTime: string; attendees: number; spaceId?: string | null; contactName: string; contactPhone?: string; details?: string; notes?: string };

/**
 * Edita una reserva PENDIENTE o CONFIRMADA con la misma regla de disponibilidad que el alta (aforo compartido o espacio exclusivo + bloqueos),
 * descontándose a sí misma: la comprobación y el cambio ocurren en UNA sentencia SQL. Si cambian invitados u horario, las líneas por invitado o por
 * hora se recalculan en la misma transacción; el total nunca puede quedar por debajo de lo ya cobrado. Si cambia la fecha u hora, el recordatorio
 * vuelve a quedar pendiente.
 */
export async function updateReservation(i: ReservationEdit) {
  const name = i.contactName.trim();
  if (!name || name.length > 120) throw new BillingError("Indica el nombre del contacto");
  if (!isDate(i.date) || !isTime(i.startTime) || !isTime(i.endTime)) throw new BillingError("Fecha u hora inválidas");
  if (i.startTime >= i.endTime) throw new BillingError("La hora de fin debe ser posterior a la de inicio");
  if (!Number.isSafeInteger(i.attendees) || i.attendees < 1 || i.attendees > 1000) throw new BillingError("Número de asistentes inválido");
  const phone = i.contactPhone?.trim() || null, details = i.details?.trim() || null, notes = i.notes?.trim() || null;
  return retryBusy(() => db.$transaction(async (tx: Tx) => {
    const r = await openReservation(tx, i.tenantId, i.reservationId);
    const moved = r.date !== i.date || r.startTime !== i.startTime || r.endTime !== i.endTime || r.attendees !== i.attendees || (needsSpace(r.serviceType as ReservationService) && (i.spaceId ?? null) !== r.spaceId);
    if (moved && i.date < limaDate()) throw new BillingError("No se puede reprogramar a una fecha pasada");
    let spaceId = r.spaceId;
    if (needsSpace(r.serviceType as ReservationService)) {
      const s = i.spaceId ? await tx.reservationSpace.findFirst({ where: { id: i.spaceId, tenantId: i.tenantId, isActive: true } }) : null;
      if (!s) throw new BillingError("Selecciona un espacio para este servicio");
      if (i.attendees > s.capacity) throw new BillingError(`El espacio admite hasta ${s.capacity} personas`);
      spaceId = s.id;
    }
    // Líneas por invitado/hora: se recalculan con los nuevos invitados y horario
    let total = r.totalAmountCents, required = r.advanceRequiredCents;
    if (await eventsReady()) {
      const lines = await tx.reservationLine.findMany({ where: { tenantId: i.tenantId, reservationId: r.id } });
      if (lines.length) {
        const minutes = minutesBetween(i.startTime, i.endTime);
        for (const l of lines) {
          if (l.unit === "FIXED") continue;
          const p = priceLine({ kind: l.kind as "PACKAGE" | "EXTRA" | "CUSTOM", refId: l.refId, name: l.name, unit: l.unit as LineUnit, baseQuantity: l.baseQuantity, unitPriceCents: l.unitPriceCents, attendees: i.attendees, durationMinutes: minutes });
          if (p.quantity !== l.quantity) await tx.reservationLine.updateMany({ where: { id: l.id, tenantId: i.tenantId }, data: { quantity: p.quantity, totalCents: p.totalCents } });
        }
        const refreshed = await tx.reservationLine.findMany({ where: { tenantId: i.tenantId, reservationId: r.id } });
        total = totalOf(refreshed);
        const bad = totalChangeError(total, r.advancePaidCents);
        if (bad) throw new BillingError(bad);
        required = await requiredAfter(tx, i.tenantId, r.id, r.advanceRequiredCents, total);
      }
    }
    const now = new Date().toISOString();
    const resetReminder = r.date !== i.date || r.startTime !== i.startTime;
    const rescheduled = resetReminder || r.endTime !== i.endTime || (needsSpace(r.serviceType as ReservationService) && (i.spaceId ?? null) !== r.spaceId);
    const tid = i.tenantId, id = r.id, date = i.date, st = i.startTime, en = i.endTime, att = i.attendees;
    let affected: number;
    if (needsSpace(r.serviceType as ReservationService)) {
      affected = await tx.$executeRaw`
        UPDATE "Reservation" SET "date" = ${date}, "startTime" = ${st}, "endTime" = ${en}, "attendees" = ${att}, "spaceId" = ${spaceId}, "contactName" = ${name}, "contactPhone" = ${phone},
          "details" = ${details}, "notes" = ${notes}, "totalAmountCents" = ${total}, "advanceRequiredCents" = ${required},
          "reminderSentAt" = CASE WHEN ${resetReminder ? 1 : 0} = 1 THEN NULL ELSE "reminderSentAt" END, "updatedAt" = ${now}
        WHERE "id" = ${id} AND "tenantId" = ${tid} AND "status" IN ('PENDING','CONFIRMED') AND "advancePaidCents" <= ${total}
          AND NOT EXISTS (SELECT 1 FROM "Reservation" o WHERE o."tenantId" = ${tid} AND o."id" <> ${id} AND o."spaceId" = ${spaceId} AND o."date" = ${date}
                            AND o."status" IN ('PENDING','CONFIRMED') AND o."startTime" < ${en} AND o."endTime" > ${st})
          AND NOT EXISTS (SELECT 1 FROM "ScheduleBlock" WHERE "tenantId" = ${tid} AND "date" = ${date} AND "startTime" < ${en} AND "endTime" > ${st} AND ("spaceId" IS NULL OR "spaceId" = ${spaceId}))`;
    } else {
      const svc = r.serviceType as "LUDOTECA" | "GUARDERIA";
      const t = await tx.tenant.findUniqueOrThrow({ where: { id: tid }, select: { playgroundCapacity: true, daycareCapacity: true } });
      const capacity = svc === "LUDOTECA" ? t.playgroundCapacity : t.daycareCapacity;
      const nowFlag = svc === "LUDOTECA" && date === limaDate() && st <= hhmmNow() && hhmmNow() < en ? 1 : 0;
      affected = await tx.$executeRaw`
        UPDATE "Reservation" SET "date" = ${date}, "startTime" = ${st}, "endTime" = ${en}, "attendees" = ${att}, "contactName" = ${name}, "contactPhone" = ${phone},
          "details" = ${details}, "notes" = ${notes}, "totalAmountCents" = ${total}, "advanceRequiredCents" = ${required},
          "reminderSentAt" = CASE WHEN ${resetReminder ? 1 : 0} = 1 THEN NULL ELSE "reminderSentAt" END, "updatedAt" = ${now}
        WHERE "id" = ${id} AND "tenantId" = ${tid} AND "status" IN ('PENDING','CONFIRMED') AND "advancePaidCents" <= ${total}
          AND (SELECT COALESCE(SUM(o."attendees"),0) FROM "Reservation" o WHERE o."tenantId" = ${tid} AND o."id" <> ${id} AND o."date" = ${date} AND o."serviceType" = ${svc}
                 AND o."status" IN ('PENDING','CONFIRMED') AND o."startTime" < ${en} AND o."endTime" > ${st})
              + (CASE WHEN ${nowFlag} = 1 THEN (SELECT COUNT(*) FROM "PlaygroundSession" WHERE "tenantId" = ${tid} AND "status" = 'OPEN') ELSE 0 END)
              + ${att} <= ${capacity}
          AND NOT EXISTS (SELECT 1 FROM "ScheduleBlock" WHERE "tenantId" = ${tid} AND "date" = ${date} AND "startTime" < ${en} AND "endTime" > ${st} AND "spaceId" IS NULL)`;
    }
    if (affected !== 1) {
      const block = await tx.scheduleBlock.findFirst({ where: { tenantId: tid, date, startTime: { lt: en }, endTime: { gt: st }, OR: spaceId ? [{ spaceId: null }, { spaceId }] : [{ spaceId: null }] } });
      if (block) throw new BillingError(`Horario bloqueado: ${block.reason}`);
      throw new BillingError(needsSpace(r.serviceType as ReservationService) ? "El espacio ya está reservado en ese horario" : "Sin cupo suficiente en ese horario");
    }
    return { moved, rescheduled, total, required };
  }));
}

// ---------- Personal ----------
export async function assignStaff(tenantId: string, reservationId: string, userId: string, label?: string) {
  await need();
  const r = await db.reservation.findFirst({ where: { id: reservationId, tenantId }, select: { id: true, status: true } });
  if (!r || !OPEN.includes(r.status as (typeof OPEN)[number])) throw new BillingError("Reserva no encontrada o ya cerrada");
  const u = await db.user.findFirst({ where: { id: userId, tenantId, isActive: true, role: { not: "SUPERADMIN" } }, select: { id: true } });
  if (!u) throw new BillingError("Trabajador no válido");
  try { await db.reservationStaff.create({ data: { tenantId, reservationId, userId, label: label?.trim().slice(0, 60) || null } }); }
  catch (e) { if (isUnique(e)) throw new BillingError("Ese trabajador ya está asignado"); throw e; }
}
export async function unassignStaff(tenantId: string, reservationId: string, userId: string) {
  await need();
  const r = await db.reservationStaff.deleteMany({ where: { tenantId, reservationId, userId } });
  if (r.count !== 1) throw new BillingError("Asignación no encontrada");
}

// ---------- Devoluciones ----------
export type RefundInput = { tenantId: string; userId: string; reservationId: string; amountCents: number; method: "EFECTIVO" | "YAPE_PLIN" | "TARJETA" | "TRANSFERENCIA"; reason: string; idempotencyKey: string };

/** Lo que se puede devolver ahora de una reserva (lo cobrado sin comprobante electrónico, menos lo ya devuelto, sin superar lo cobrado hoy). */
export async function refundable(q: Tx | typeof db, tenantId: string, reservationId: string, advancePaidCents: number): Promise<{ refundableCents: number; withVoucherCents: number; refundedCents: number }> {
  const c = q as typeof db;
  const sales = await c.sale.findMany({ where: { tenantId, reservationId, kind: "RESERVATION_PAYMENT" }, select: { id: true, totalCents: true } });
  const docs = sales.length ? await c.sunatDocument.findMany({ where: { tenantId, saleId: { in: sales.map((s) => s.id) }, status: { not: "REJECTED" } }, select: { saleId: true } }) : [];
  const withVoucher = new Set(docs.map((d) => d.saleId));
  const refunded = (await refundsOf(c, tenantId, reservationId)).reduce((n, x) => n + x.amountCents, 0);
  const paymentSales = sales.map((s) => ({ totalCents: s.totalCents, hasVoucher: withVoucher.has(s.id) }));
  return { refundableCents: refundableCents({ advancePaidCents, paymentSales, refundedCents: refunded }), withVoucherCents: paymentSales.filter((s) => s.hasVoucher).reduce((n, s) => n + s.totalCents, 0), refundedCents: refunded };
}
export async function refundsOf(q: Tx | typeof db, tenantId: string, reservationId: string) {
  if (!(await tableExists("Refund", q as never))) return [];
  return (q as typeof db).refund.findMany({ where: { tenantId, reservationId }, orderBy: { createdAt: "asc" } });
}

/**
 * Devuelve parte o todo lo cobrado a cuenta de una reserva. Atómico: valida lo devolvible (sin comprobante), baja lo cobrado de la reserva con una
 * sentencia condicionada, saca el efectivo del cajón del turno ABIERTO si el método es efectivo (y hay efectivo suficiente) y registra la devolución,
 * inmutable y con su motivo. Idempotente por clave: un doble clic no devuelve dos veces. No aplica a reservas completadas.
 */
export async function refundReservation(i: RefundInput): Promise<{ id: string; duplicate: boolean; paidAfterCents: number; pointsIntended: number; pointsReversed: number }> {
  await need();
  if (!Number.isSafeInteger(i.amountCents) || i.amountCents <= 0) throw new BillingError("Monto inválido");
  const reason = i.reason.trim();
  if (reason.length < 5 || reason.length > 200) throw new BillingError("Indica el motivo de la devolución (5 a 200 caracteres)");
  if (!/^[\w-]{8,64}$/.test(i.idempotencyKey)) throw new BillingError("Solicitud inválida");
  const dupe = async () => { const p = await db.refund.findFirst({ where: { tenantId: i.tenantId, idempotencyKey: i.idempotencyKey } }); return p ? { id: p.id, duplicate: true, pointsIntended: 0, pointsReversed: 0, paidAfterCents: (await db.reservation.findFirst({ where: { id: i.reservationId, tenantId: i.tenantId }, select: { advancePaidCents: true } }))?.advancePaidCents ?? 0 } : null; };
  const prev = await dupe(); if (prev) return prev;
  try {
    return await retryBusy(() => db.$transaction(async (tx: Tx) => {
      const r = await tx.reservation.findFirst({ where: { id: i.reservationId, tenantId: i.tenantId } });
      if (!r) throw new BillingError("Reserva no encontrada");
      if (r.status === "COMPLETED") throw new BillingError("Una reserva completada no admite devoluciones");
      if (r.advancePaidCents <= 0) throw new BillingError("La reserva no tiene nada cobrado que devolver");
      const open = await tx.cashRegisterSession.findFirst({ where: { tenantId: i.tenantId, status: "OPEN" }, select: { id: true } });
      if (!open) throw new BillingError("No hay turno de caja abierto: abre el turno para registrar la devolución");
      const can = await refundable(tx, i.tenantId, r.id, r.advancePaidCents);
      if (i.amountCents > can.refundableCents) {
        throw new BillingError(can.withVoucherCents > 0 && can.refundableCents < r.advancePaidCents
          ? `Solo se pueden devolver S/ ${(can.refundableCents / 100).toFixed(2)}: lo demás se cobró con comprobante electrónico y se corrige con una nota de crédito`
          : `Solo se pueden devolver S/ ${(can.refundableCents / 100).toFixed(2)}`);
      }
      const now = new Date().toISOString();
      const upd = await tx.$executeRaw`UPDATE "Reservation" SET "advancePaidCents" = "advancePaidCents" - ${i.amountCents}, "updatedAt" = ${now}
        WHERE "id" = ${r.id} AND "tenantId" = ${i.tenantId} AND "status" <> 'COMPLETED' AND "advancePaidCents" >= ${i.amountCents}`;
      if (upd !== 1) throw new BillingError("El saldo cambió: revisa el monto e inténtalo de nuevo");
      if (i.method === "EFECTIVO") {
        const n = await tx.$executeRaw`
          UPDATE "CashRegisterSession" SET "cashRefundsCents" = "cashRefundsCents" + ${i.amountCents}
          WHERE "id" = ${open.id} AND "tenantId" = ${i.tenantId} AND "status" = 'OPEN'
            AND ("openingBalanceCents" + COALESCE((SELECT SUM(s."cashCents") FROM "Sale" s WHERE s."tenantId" = ${i.tenantId} AND s."cashRegisterSessionId" = "CashRegisterSession"."id"), 0)
                 - "cashRefundsCents" - "cashExpensesCents") >= ${i.amountCents}`;
        if (n !== 1) throw new BillingError("No hay suficiente efectivo en el cajón para esta devolución");
      }
      const row = await tx.refund.create({ data: { tenantId: i.tenantId, reservationId: r.id, amountCents: i.amountCents, method: i.method, reason, cashRegisterSessionId: open.id, idempotencyKey: i.idempotencyKey, createdById: i.userId } });
      // Los puntos de fidelización ganados con ese pago se revierten en proporción a lo devuelto (misma transacción; nunca saldo negativo)
      const pts = await reverseRefundedPoints(tx, { tenantId: i.tenantId, userId: i.userId, reservationId: r.id, refundId: row.id, refundedBeforeCents: can.refundedCents, refundedAfterCents: can.refundedCents + i.amountCents });
      return { id: row.id, duplicate: false, paidAfterCents: r.advancePaidCents - i.amountCents, pointsIntended: pts.intended, pointsReversed: pts.reversed };
    }));
  } catch (e) {
    if (isUnique(e)) { const p = await dupe(); if (p) return p; }     // otra solicitud con la misma clave ganó la carrera
    throw e;
  }
}

/** Devoluciones de un periodo (para restarlas de ingresos en reportes y panel). Sin la migración 0023 no hay ninguna. */
export async function refundsBetween(tenantId: string, start: Date, end: Date) {
  const zero = { totalCents: 0, count: 0, byMethod: { cash: 0, yapePlin: 0, card: 0, transfer: 0 }, byDay: new Map<string, number>() };
  if (!(await tableExists("Refund"))) return zero;
  const rows = await db.refund.findMany({ where: { tenantId, createdAt: { gte: start, lte: end } }, select: { amountCents: true, method: true, createdAt: true } });
  for (const r of rows) {
    zero.totalCents += r.amountCents; zero.count++;
    if (r.method === "EFECTIVO") zero.byMethod.cash += r.amountCents; else if (r.method === "YAPE_PLIN") zero.byMethod.yapePlin += r.amountCents; else if (r.method === "TARJETA") zero.byMethod.card += r.amountCents; else zero.byMethod.transfer += r.amountCents;
    const d = limaDate(r.createdAt); zero.byDay.set(d, (zero.byDay.get(d) ?? 0) + r.amountCents);
  }
  return zero;
}

// ---------- Kits ----------
/** Insumos que necesita la reserva frente al stock actual (para avisar de faltantes antes del evento). */
export async function kitStatus(tenantId: string, reservationId: string) {
  if (!(await eventsReady())) return [];
  const lines = await db.reservationLine.findMany({ where: { tenantId, reservationId } });
  const needs = kitNeeds(lines.map((l) => ({ quantity: l.quantity, kit: parseKit(l.kit) })));
  if (needs.size === 0) return [];
  const [products, used] = await Promise.all([
    db.product.findMany({ where: { tenantId, id: { in: [...needs.keys()] } }, select: { id: true, name: true, stock: true } }),
    db.reservationKitUse.findMany({ where: { tenantId, reservationId } }),
  ]);
  const consumed = new Map<string, { quantity: number; shortage: number }>();
  for (const u of used) { const c = consumed.get(u.productId) ?? { quantity: 0, shortage: 0 }; c.quantity += u.quantity; c.shortage += u.shortage; consumed.set(u.productId, c); }
  return [...needs].map(([productId, quantity]) => { const p = products.find((x) => x.id === productId); return { productId, name: p?.name ?? "Insumo eliminado", need: quantity, stock: p?.stock ?? 0, short: Math.max(0, quantity - (p?.stock ?? 0)), consumed: consumed.get(productId) ?? null }; });
}

/**
 * Descuenta del inventario los insumos de los kits de una reserva que se completa. Una fila (línea, insumo) por consumo: repetirlo no descuenta de nuevo.
 * Si el stock no alcanza se descuenta lo disponible y el faltante queda registrado (no se impide completar el evento).
 */
export async function consumeKits(tx: Tx, tenantId: string, userId: string, reservationId: string, date: string) {
  if (!(await tableExists("ReservationKitUse", tx as never))) return { consumed: 0, shortages: [] as string[] };
  const lines = await tx.reservationLine.findMany({ where: { tenantId, reservationId } });
  const shortages: string[] = []; let consumed = 0;
  for (const l of lines) for (const k of parseKit(l.kit)) {
    const needQty = k.quantity * l.quantity;
    const claim = await tx.reservationKitUse.createMany({ data: [{ tenantId, reservationId, lineId: l.id, productId: k.productId, quantity: 0, shortage: 0 }] }).then(() => true, (e) => { if (isUnique(e)) return false; throw e; });
    if (!claim) continue;                                                                                      // ya consumido antes
    const p = await tx.product.findFirst({ where: { id: k.productId, tenantId }, select: { id: true, name: true, stock: true } });
    const take = Math.min(needQty, Math.max(0, p?.stock ?? 0));
    let movementId: string | null = null;
    if (p && take > 0) {
      const u = await tx.product.updateMany({ where: { id: p.id, tenantId, stock: { gte: take } }, data: { stock: { decrement: take } } });
      if (u.count !== 1) throw new BillingError("El stock cambió mientras se completaba la reserva: inténtalo de nuevo");
      const after = await tx.product.findFirstOrThrow({ where: { id: p.id, tenantId }, select: { stock: true } });
      movementId = (await tx.stockMovement.create({ data: { tenantId, productId: p.id, type: "OUT", quantity: take, stockAfter: after.stock, reason: `Kit de evento ${date}: ${l.name}`.slice(0, 200), createdById: userId } })).id;
      consumed += take;
    }
    const short = needQty - take;
    if (short > 0) shortages.push(p ? `${p.name}: faltaron ${short}` : `Insumo eliminado: faltaron ${short}`);
    await tx.reservationKitUse.updateMany({ where: { tenantId, lineId: l.id, productId: k.productId }, data: { quantity: take, shortage: short, stockMovementId: movementId } });
  }
  return { consumed, shortages };
}

// ---------- Detalle para la pantalla ----------
export async function eventDetail(tenantId: string, reservationId: string) {
  const ready = await eventsReady();
  const [lines, staff, kits, payments, refunds] = await Promise.all([
    ready ? db.reservationLine.findMany({ where: { tenantId, reservationId }, orderBy: { createdAt: "asc" } }) : [],
    ready ? db.reservationStaff.findMany({ where: { tenantId, reservationId }, orderBy: { createdAt: "asc" } }) : [],
    kitStatus(tenantId, reservationId),
    db.sale.findMany({ where: { tenantId, reservationId, kind: "RESERVATION_PAYMENT" }, orderBy: { createdAt: "asc" }, select: { id: true, createdAt: true, totalCents: true, cashCents: true, yapePlinCents: true, cardCents: true, transferCents: true } }),
    refundsOf(db, tenantId, reservationId),
  ]);
  const users = staff.length ? await db.user.findMany({ where: { tenantId, id: { in: staff.map((s) => s.userId) } }, select: { id: true, name: true, role: true } }) : [];
  return { ready, lines, kits, payments, refunds, staff: staff.map((s) => ({ ...s, name: users.find((u) => u.id === s.userId)?.name ?? "—", role: users.find((u) => u.id === s.userId)?.role ?? "" })) };
}
