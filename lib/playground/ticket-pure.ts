// Ticket de ingreso de la ludoteca (lógica pura, sin BD): condiciones congeladas, código, textos y distribución en columnas para papel térmico de 58 u 80 mm.
// La misma distribución alimenta la vista imprimible (HTML) y el PDF, de modo que lo que se ve es lo que se imprime.
import { describeOverage, type OverageRule } from "./overage";
import { wrap } from "@/lib/reports/pdf";

export type PaperMm = 58 | 80;
/** Columnas de texto que caben en cada ancho de papel (fuente monoespaciada). */
export const PAPER_COLS: Record<PaperMm, number> = { 58: 30, 80: 42 };

export type TicketTerms = {
  v: 1; rateName: string; contractedMinutes: number; basePriceCents: number; extraMinuteCents: number; graceMinutes: number; overage: OverageRule; conditions: string[];
};

export const MAX_TICKET_NOTE = 240;
/** Nota de un ticket (se guarda en `PlaygroundSession.notes`: el ticket y sus condiciones son inmutables por un disparador de la 0026, la nota no): texto de una línea o varias, hasta 240 caracteres. Vacío = volver a la nota por defecto de la configuración (devuelve null). */
export function normalizeTicketNote(raw: unknown): { ok: true; note: string | null } | { ok: false; error: string } {
  const t = String(raw ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim();
  if (t.length === 0) return { ok: true, note: null };
  if (t.length > MAX_TICKET_NOTE) return { ok: false, error: `La nota admite hasta ${MAX_TICKET_NOTE} caracteres` };
  return { ok: true, note: t };
}

export function buildTerms(i: { rateName: string; contractedMinutes: number; basePriceCents: number; extraMinuteCents: number; graceMinutes: number; overage: OverageRule }): TicketTerms {
  return { v: 1, ...i, conditions: describeOverage(i.overage, i.extraMinuteCents, i.graceMinutes) };
}

export function parseTerms(json: string): TicketTerms | null {
  try { const t = JSON.parse(json) as TicketTerms; return t && t.v === 1 && Array.isArray(t.conditions) ? t : null; } catch { return null; }
}

export const ticketCode = (n: number) => `T-${String(n).padStart(6, "0")}`;
/** Lo que codifica el QR: solo el código del ticket (sin datos del menor); en recepción se busca por él. */
export const qrPayload = ticketCode;
export const parseTicketCode = (s: string): number | null => { const m = /^\s*T-?(\d{1,9})\s*$/i.exec(s); return m ? Number(m[1]) : null; };

const fmt = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const formatTicketTime = (d: Date) => fmt.format(d).replace(",", "");
const soles = (c: number) => `S/ ${(c / 100).toFixed(2)}`;

export type TicketView = {
  businessName: string; number: number; childName: string; guardianName: string | null; braceletCode: string;
  checkInAt: Date; contractedMinutes: number; workerName: string; terms: TicketTerms; footerMessage: string | null; showTerms: boolean; showQr: boolean; reprint: number;
};
export type TicketLine = { text: string; bold?: boolean; center?: boolean; gap?: boolean };

export function ticketLines(v: TicketView, cols: number): TicketLine[] {
  const out: TicketLine[] = [];
  const rule = "-".repeat(cols);
  const center = (t: string, bold = false) => wrap(t, cols).forEach((x) => out.push({ text: x, center: true, bold }));
  const field = (label: string, value: string) => {
    const W = 9;
    wrap(value, cols - W).forEach((x, i) => out.push({ text: `${i === 0 ? label.padEnd(W) : " ".repeat(W)}${x}` }));
  };
  center(v.businessName.toUpperCase(), true);
  center("TICKET DE INGRESO · LUDOTECA");
  center(ticketCode(v.number), true);
  out.push({ text: rule });
  field("Niño/a:", v.childName);
  if (v.guardianName) field("Resp.:", v.guardianName);
  field("Pulsera:", v.braceletCode);
  field("Ingreso:", formatTicketTime(v.checkInAt));
  field("Salida:", formatTicketTime(new Date(v.checkInAt.getTime() + v.contractedMinutes * 60_000)));
  field("Tiempo:", `${v.contractedMinutes} min`);
  // La tolerancia va SIEMPRE a la vista (no solo en las condiciones): es lo primero que pregunta el apoderado en la salida
  field("Toler.:", v.terms.graceMinutes > 0 ? `${v.terms.graceMinutes} min sin costo` : "sin tolerancia");
  field("Tarifa:", `${v.terms.rateName} · ${soles(v.terms.basePriceCents)}`);
  if (v.showTerms) {
    out.push({ text: rule }, { text: "CONDICIONES", bold: true });
    v.terms.conditions.forEach((c) => wrap(c, cols).forEach((x) => out.push({ text: x })));
  }
  out.push({ text: rule });
  if (v.showQr) out.push({ text: "", gap: true });   // el QR se dibuja aquí (HTML y PDF)
  field("Atendió:", v.workerName);
  if (v.footerMessage) { out.push({ text: "" }); center(v.footerMessage); }
  if (v.reprint > 0) { out.push({ text: "" }); center(`REIMPRESIÓN #${v.reprint}`, true); }
  return out;
}
