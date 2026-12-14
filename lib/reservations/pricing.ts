/**
 * Eventos y shows (lógica PURA, sin base de datos): precios, adelanto sugerido, saldo, devoluciones y kits. Todo en céntimos ENTEROS.
 * Las líneas de una reserva guardan el nombre y el precio de ese momento: cambiar el catálogo no altera reservas existentes.
 */
export type LineUnit = "FIXED" | "PER_GUEST" | "PER_HOUR";
export type LineKind = "PACKAGE" | "EXTRA" | "CUSTOM";
export type KitItem = { productId: string; quantity: number };

export const UNIT_LABEL: Record<LineUnit, string> = { FIXED: "por unidad", PER_GUEST: "por invitado", PER_HOUR: "por hora" };
export const isUnit = (v: unknown): v is LineUnit => v === "FIXED" || v === "PER_GUEST" || v === "PER_HOUR";
export const MAX_LINES = 30;

/** Minutos entre dos horas HH:MM (0 si no son válidas o el fin no es posterior). */
export function minutesBetween(start: string, end: string): number {
  const m = (t: string) => { const x = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(t); return x ? Number(x[1]) * 60 + Number(x[2]) : NaN; };
  const d = m(end) - m(start);
  return Number.isFinite(d) && d > 0 ? d : 0;
}

/** Horas cobrables: cada hora iniciada cuenta (mínimo 1). */
export const billableHours = (minutes: number) => Math.max(1, Math.ceil(minutes / 60));

/** Cantidad cobrada de una línea según su unidad: por unidad, por invitado o por hora (× la cantidad elegida). */
export function lineQuantity(unit: LineUnit, baseQuantity: number, attendees: number, durationMinutes: number): number {
  if (!Number.isSafeInteger(baseQuantity) || baseQuantity < 1) throw new Error("Cantidad inválida");
  if (unit === "PER_GUEST") return baseQuantity * Math.max(1, attendees);
  if (unit === "PER_HOUR") return baseQuantity * billableHours(durationMinutes);
  return baseQuantity;
}

export type PricedLine = { kind: LineKind; refId: string | null; name: string; unit: LineUnit; baseQuantity: number; quantity: number; unitPriceCents: number; totalCents: number; kit: KitItem[] | null };

export function priceLine(i: { kind: LineKind; refId?: string | null; name: string; unit: LineUnit; baseQuantity: number; unitPriceCents: number; attendees: number; durationMinutes: number; kit?: KitItem[] | null }): PricedLine {
  if (!Number.isSafeInteger(i.unitPriceCents)) throw new Error("Precio inválido");
  const quantity = lineQuantity(i.unit, i.baseQuantity, i.attendees, i.durationMinutes);
  const totalCents = quantity * i.unitPriceCents;
  if (!Number.isSafeInteger(totalCents)) throw new Error("Importe demasiado grande");
  return { kind: i.kind, refId: i.refId ?? null, name: i.name.trim().slice(0, 120), unit: i.unit, baseQuantity: i.baseQuantity, quantity, unitPriceCents: i.unitPriceCents, totalCents, kit: i.kit?.length ? i.kit : null };
}

export const totalOf = (lines: { totalCents: number }[]) => lines.reduce((n, l) => n + l.totalCents, 0);

/** Adelanto sugerido: puntos básicos del total (5000 = 50 %), redondeado al céntimo y nunca mayor que el total. */
export function advanceFor(totalCents: number, advanceBp: number): number {
  if (!Number.isSafeInteger(advanceBp) || advanceBp <= 0 || totalCents <= 0) return 0;
  return Math.min(totalCents, Math.round((totalCents * Math.min(advanceBp, 10000)) / 10000));
}

export const balanceOf = (r: { totalAmountCents: number; advancePaidCents: number }) => r.totalAmountCents - r.advancePaidCents;

/**
 * Un cambio de líneas es válido si el nuevo total no deja a la reserva con más cobrado que el total (primero hay que devolver la diferencia)
 * y no es negativo.
 */
export function totalChangeError(newTotalCents: number, paidCents: number): string | null {
  if (!Number.isSafeInteger(newTotalCents) || newTotalCents < 0) return "El total no puede ser negativo";
  if (newTotalCents < paidCents) return `El nuevo total (${(newTotalCents / 100).toFixed(2)}) queda por debajo de lo ya cobrado (${(paidCents / 100).toFixed(2)}): devuelve primero la diferencia`;
  return null;
}

/**
 * Lo que se puede devolver de una reserva: lo cobrado SIN comprobante electrónico, menos lo ya devuelto, y nunca más que lo que la reserva tiene
 * cobrado hoy. Lo cobrado con comprobante (emitido o en cola) se devuelve con una nota de crédito, no con una devolución.
 */
export function refundableCents(i: { advancePaidCents: number; paymentSales: { totalCents: number; hasVoucher: boolean }[]; refundedCents: number }): number {
  const free = i.paymentSales.filter((s) => !s.hasVoucher).reduce((n, s) => n + s.totalCents, 0) - i.refundedCents;
  return Math.max(0, Math.min(i.advancePaidCents, free));
}

/** Insumos que necesita una reserva: suma por producto de (cantidad del kit × cantidad cobrada de la línea). */
export function kitNeeds(lines: { lineId?: string; quantity: number; kit: KitItem[] | null }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) for (const k of l.kit ?? []) out.set(k.productId, (out.get(k.productId) ?? 0) + k.quantity * l.quantity);
  return out;
}

/** Lee un kit guardado en JSON; descarta lo que no sea válido (nunca lanza). */
export function parseKit(v: unknown): KitItem[] {
  if (!Array.isArray(v)) return [];
  const out: KitItem[] = [];
  for (const x of v) {
    const o = x as { productId?: unknown; quantity?: unknown };
    if (typeof o?.productId === "string" && o.productId && Number.isSafeInteger(o.quantity) && (o.quantity as number) >= 1 && (o.quantity as number) <= 10_000) out.push({ productId: o.productId, quantity: o.quantity as number });
  }
  return out.slice(0, 20);
}

/** Texto del faltante de un insumo para mostrar al personal. */
export const shortageText = (name: string, need: number, have: number) => `${name}: faltan ${need - have} (hay ${have}, se necesitan ${need})`;

/** Checklist por defecto de un paquete (lista de textos); descarta lo que no sea texto y lo limita. */
export function parseChecklist(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, 120)).filter((x) => x.length >= 2).slice(0, 40);
}
