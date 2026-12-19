import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { getTimeSettings } from "./settings";
import { getOverageRule, getTicketSettings } from "./config";
import type { Tx } from "@/lib/billing/service";
import { PAPER_COLS, buildTerms, formatTicketTime, normalizeTicketNote, parseTerms, qrPayload, ticketCode, ticketLines, type TicketTerms, type TicketView } from "./ticket-pure";
import { qrMatrix } from "./qr";
import { renderTicketPdf } from "./ticket-pdf";
import { deliver, type Fetch } from "@/lib/whatsapp/service";
import { describeSendFailure } from "@/lib/whatsapp/notify";


export const ticketsReady = (q?: unknown) => tableExists("PlaygroundTicket", q as never);

/**
 * Emite el ticket de una sesión DENTRO de la transacción del ingreso: número correlativo por establecimiento (el máximo + 1 en la misma sentencia,
 * con el índice único como respaldo) y copia de las condiciones vigentes. Devuelve null si la migración 0026 aún no está aplicada.
 */
export async function issueTicketTx(tx: Tx, i: { tenantId: string; userId: string; sessionId: string; rateName: string; contractedMinutes: number; basePriceCents: number; extraMinuteCents: number }): Promise<number | null> {
  if (!(await ticketsReady(tx))) return null;
  const [time, overage] = await Promise.all([getTimeSettings(i.tenantId, tx as never), getOverageRule(i.tenantId, tx as never)]);
  const terms = buildTerms({ rateName: i.rateName, contractedMinutes: i.contractedMinutes, basePriceCents: i.basePriceCents, extraMinuteCents: i.extraMinuteCents, graceMinutes: time.graceMinutes, overage });
  await tx.$executeRaw`INSERT INTO "PlaygroundTicket" ("id","tenantId","sessionId","number","terms","createdById")
    SELECT ${randomUUID()}, ${i.tenantId}, ${i.sessionId}, COALESCE(MAX("number"), 0) + 1, ${JSON.stringify(terms)}, ${i.userId} FROM "PlaygroundTicket" WHERE "tenantId" = ${i.tenantId}`;
  const row = await tx.playgroundTicket.findFirstOrThrow({ where: { tenantId: i.tenantId, sessionId: i.sessionId }, select: { number: true } });
  return row.number;
}

/** Emite el ticket de una sesión que no lo tiene (p. ej. ingresó antes de la migración 0026). Idempotente: si ya existe, devuelve el existente. */
export async function ensureTicket(tenantId: string, userId: string, sessionId: string): Promise<number | null> {
  if (!(await ticketsReady())) return null;
  return db.$transaction(async (tx) => {
    const have = await tx.playgroundTicket.findFirst({ where: { tenantId, sessionId }, select: { number: true } });
    if (have) return have.number;
    const s = await tx.playgroundSession.findFirst({ where: { id: sessionId, tenantId }, include: { rate: true } });
    if (!s) return null;
    return issueTicketTx(tx, { tenantId, userId, sessionId, rateName: s.rate.name, contractedMinutes: s.contractedMinutes, basePriceCents: s.basePriceCents, extraMinuteCents: s.extraMinuteCents });
  });
}

export type LoadedTicket = { view: TicketView; noteIsCustom: boolean; defaultNote: string | null; number: number; sessionId: string; childId: string; printCount: number; sentAt: Date | null; paperMm: 58 | 80; autoOpen: boolean };

/** Datos del ticket para mostrarlo o imprimirlo. Todo se lee dentro del establecimiento de la sesión (nunca se confía en un id del navegador). */
export async function loadTicket(tenantId: string, sessionId: string): Promise<LoadedTicket | null> {
  if (!(await ticketsReady())) return null;
  const t = await db.playgroundTicket.findFirst({ where: { tenantId, sessionId } });
  if (!t) return null;
  const [s, tenant, settings] = await Promise.all([
    db.playgroundSession.findFirst({ where: { id: sessionId, tenantId }, include: { child: { include: { guardians: { include: { guardian: true }, orderBy: { canPickup: "desc" } } } }, checkedInBy: { select: { name: true } } } }),
    db.tenant.findFirstOrThrow({ where: { id: tenantId }, select: { name: true } }),
    getTicketSettings(tenantId),
  ]);
  if (!s) return null;
  const terms: TicketTerms = parseTerms(t.terms) ?? buildTerms({ rateName: "Tarifa", contractedMinutes: s.contractedMinutes, basePriceCents: s.basePriceCents, extraMinuteCents: s.extraMinuteCents, graceMinutes: 0, overage: { mode: "PER_MINUTE", blockMinutes: 15, blockPriceCents: null, rounding: "UP" } });
  const g = s.child.guardians[0]?.guardian;
  return {
    noteIsCustom: s.notes != null, defaultNote: settings.footerMessage,
    number: t.number, sessionId, childId: s.childId, printCount: t.printCount, sentAt: t.sentAt, paperMm: settings.paperMm, autoOpen: settings.autoOpen,
    view: { businessName: tenant.name, number: t.number, childName: s.child.fullName, guardianName: g?.fullName ?? null, braceletCode: s.braceletCode, checkInAt: s.checkInAt, contractedMinutes: s.contractedMinutes, workerName: s.checkedInBy.name, terms, footerMessage: s.notes ?? settings.footerMessage, showTerms: settings.showTerms, showQr: settings.showQr, reprint: t.printCount },
  };
}

/**
 * Cambia la nota de ESTE ticket (null = volver a la nota por defecto de la configuración). La nota vive en `PlaygroundSession.notes`: el ticket y sus condiciones
 * (tarifa, tolerancia, tiempos) son inmutables —lo exige un disparador de la 0026— y esto no los toca. Solo mientras el niño sigue en la ludoteca.
 */
export async function updateTicketNote(tenantId: string, sessionId: string, rawNote: unknown): Promise<{ ok: true; note: string | null } | { ok: false; error: string }> {
  const n = normalizeTicketNote(rawNote);
  if (!n.ok) return n;
  if (!(await db.playgroundTicket.findFirst({ where: { tenantId, sessionId }, select: { id: true } }))) return { ok: false, error: "Este ingreso no tiene ticket" };
  const r = await db.playgroundSession.updateMany({ where: { id: sessionId, tenantId, status: "OPEN" }, data: { notes: n.note } });
  return r.count === 1 ? { ok: true, note: n.note } : { ok: false, error: "El niño ya salió: la nota de su ticket no se modifica" };
}

/** Registra una impresión o descarga; la reimpresión queda contada. Devuelve el número de reimpresión (0 = primera). */
export async function recordPrint(tenantId: string, userId: string, sessionId: string): Promise<number> {
  const before = await db.playgroundTicket.findFirstOrThrow({ where: { tenantId, sessionId }, select: { id: true, printCount: true } });
  const r = await db.playgroundTicket.updateMany({ where: { id: before.id, tenantId }, data: { printCount: { increment: 1 }, lastPrintedAt: new Date(), lastPrintedById: userId } });
  if (r.count !== 1) throw new Error("Ticket no encontrado");
  return before.printCount;
}

/** PDF del ticket (58 u 80 mm) a partir de lo ya cargado: el mismo texto y QR que la vista imprimible. */
export function ticketPdf(t: LoadedTicket, paperMm: 58 | 80 = t.paperMm): Buffer {
  return renderTicketPdf({ title: `Ticket ${ticketCode(t.number)}`, lines: ticketLines(t.view, PAPER_COLS[paperMm]), paperMm, qr: t.view.showQr ? qrMatrix(qrPayload(t.number)) : null });
}

export type TicketSendResult = { ok: true } | { ok: false; reason: string };

/**
 * Envía el ticket (PDF) al apoderado por WhatsApp con la API de Meta del propio establecimiento. NO se simula: si WhatsApp no está configurado, no hay
 * teléfono, o el apoderado no escribió en las últimas 24 h (Meta solo admite plantillas aprobadas fuera de esa ventana), devuelve el motivo real.
 */
export async function sendTicketWhatsApp(i: { tenantId: string; userId: string; sessionId: string; fetchImpl?: Fetch }): Promise<TicketSendResult> {
  const t = await loadTicket(i.tenantId, i.sessionId);
  if (!t) return { ok: false, reason: "Este ingreso no tiene ticket" };
  const links = await db.childGuardian.findMany({ where: { tenantId: i.tenantId, childId: t.childId }, include: { guardian: { select: { phone: true } } }, orderBy: { canPickup: "desc" } });
  const phone = links.map((l) => l.guardian.phone).find((p) => !!p) ?? null;
  const code = ticketCode(t.number);
  const r = await deliver({
    tenantId: i.tenantId, to: phone, purpose: "PLAYGROUND_TICKET", relatedType: "PlaygroundTicket", relatedId: i.sessionId, sentById: i.userId, authorKind: "AGENT", fetchImpl: i.fetchImpl,
    media: { kind: "document", bytes: new Uint8Array(ticketPdf(t, 80)), mime: "application/pdf", filename: `ticket-${code}.pdf`, caption: `Ticket ${code} · ${t.view.businessName}. Salida programada: ${formatTicketTime(new Date(t.view.checkInAt.getTime() + t.view.contractedMinutes * 60_000))}.` },
  });
  if (!r.ok) return { ok: false, reason: describeSendFailure(r) };
  await db.playgroundTicket.updateMany({ where: { tenantId: i.tenantId, sessionId: i.sessionId }, data: { sentAt: new Date(), sentById: i.userId } });
  return { ok: true };
}

/** Número de ticket de cada sesión (solo las que lo tienen); vacío si la migración 0026 aún no está aplicada. */
export async function ticketNumbers(tenantId: string, sessionIds: string[]): Promise<Map<string, number>> {
  if (sessionIds.length === 0 || !(await ticketsReady())) return new Map();
  const rows = await db.playgroundTicket.findMany({ where: { tenantId, sessionId: { in: sessionIds } }, select: { sessionId: true, number: true } });
  return new Map(rows.map((r) => [r.sessionId, r.number]));
}
