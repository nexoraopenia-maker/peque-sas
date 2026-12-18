/**
 * Cuentas de consumo (lógica PURA, sin base de datos). Importes en céntimos enteros.
 *  SESSION · cuenta de una sesión de ludoteca: se liquida junto con la salida.
 *  GUARDIAN / GROUP · cuenta de un apoderado o de un grupo: se liquida sola, sin sesión.
 *  Una cuenta GROUP con fila en TabInfo es una «cuenta de mesa o pedido» (V2-3, ver lib/pos/tabs.ts): sus comandas cargan aquí y se cobra en una venta aparte. La base solo admite los
 *  cuatro tipos de arriba (restricción de la migración 0025), por eso la mesa se distingue por su fila de servicio y no por un tipo nuevo.
 *  EVENT · cuenta maestra de una reserva (cumpleaños/evento): al cerrarla se consolida en la reserva.
 * Un cargo «incluido» (en el paquete del evento) descuenta inventario pero no se cobra.
 */
export type AccountKind = "SESSION" | "GUARDIAN" | "GROUP" | "EVENT";
export const KIND_LABEL: Record<AccountKind, string> = { SESSION: "Sesión", GUARDIAN: "Apoderado", GROUP: "Grupo", EVENT: "Evento" };
export const MAX_LINES = 200;
export const MAX_QTY = 1000;
export const MAX_PRICE_CENTS = 10_000_000;

export type LineLike = { quantity: number; unitPriceCents: number; totalCents: number; included: boolean; voidedAt: Date | null };
export const isLive = (l: Pick<LineLike, "voidedAt">) => l.voidedAt === null;
export const isCharged = (l: LineLike) => isLive(l) && !l.included;

/** Lo que se cobra: cargos vigentes no incluidos en el paquete. */
export const chargedCents = (lines: LineLike[]) => lines.filter(isCharged).reduce((n, l) => n + l.totalCents, 0);
/** Valor de lo incluido en el paquete (informativo). */
export const includedCents = (lines: LineLike[]) => lines.filter((l) => isLive(l) && l.included).reduce((n, l) => n + l.totalCents, 0);

export function validateQuantity(q: unknown): { ok: true; quantity: number } | { ok: false; error: string } {
  const n = Number(q);
  return Number.isSafeInteger(n) && n >= 1 && n <= MAX_QTY ? { ok: true, quantity: n } : { ok: false, error: `Cantidad inválida (1 a ${MAX_QTY})` };
}

/** Cargo libre (servicio o extra que no es del inventario): concepto de 3 a 160 caracteres e importe mayor que 0 (salvo si va incluido en el paquete). */
export function validateExtra(description: unknown, unitPriceCents: unknown, included: boolean): { ok: true; description: string; unitPriceCents: number } | { ok: false; error: string } {
  const d = String(description ?? "").trim().replace(/\s+/g, " ");
  if (d.length < 3 || d.length > 160) return { ok: false, error: "Describe el cargo (3 a 160 caracteres)" };
  const c = Number(unitPriceCents);
  if (!Number.isSafeInteger(c) || c < 0 || c > MAX_PRICE_CENTS) return { ok: false, error: "Importe inválido" };
  if (c === 0 && !included) return { ok: false, error: "El importe debe ser mayor que 0 (si va incluido en el paquete, márcalo como incluido)" };
  return { ok: true, description: d, unitPriceCents: c };
}

export function validateVoidReason(r: unknown): { ok: true; reason: string } | { ok: false; error: string } {
  const t = String(r ?? "").trim().replace(/\s+/g, " ");
  return t.length >= 3 && t.length <= 120 ? { ok: true, reason: t } : { ok: false, error: "Indica el motivo de la anulación (3 a 120 caracteres)" };
}

/** Etiqueta de una cuenta para listados. */
export const accountTitle = (a: { kind: string; label: string }) => `${KIND_LABEL[a.kind as AccountKind] ?? a.kind} · ${a.label}`;

export type GroupedLine = { description: string; unitPriceCents: number; quantity: number; totalCents: number };
/**
 * Agrupa cargos iguales (mismo concepto y precio) para consolidarlos en una reserva, que admite pocas líneas. Si aun agrupados no caben en
 * `slots` líneas, el resto se junta en una sola línea «Consumos adicionales (n ítems)» con el mismo total (el detalle queda en la cuenta cerrada).
 */
export function groupForReservation(lines: GroupedLine[], slots: number): GroupedLine[] {
  const m = new Map<string, GroupedLine>();
  for (const l of lines) {
    const k = `${l.description}\u0000${l.unitPriceCents}`;
    const g = m.get(k) ?? { description: l.description, unitPriceCents: l.unitPriceCents, quantity: 0, totalCents: 0 };
    g.quantity += l.quantity; g.totalCents += l.totalCents; m.set(k, g);
  }
  const all = [...m.values()];
  if (all.length <= slots) return all;
  const keep = all.slice(0, Math.max(0, slots - 1)), rest = all.slice(Math.max(0, slots - 1));
  const total = rest.reduce((n, g) => n + g.totalCents, 0);
  return [...keep, { description: `Consumos adicionales (${rest.reduce((n, g) => n + g.quantity, 0)} ítems)`, unitPriceCents: total, quantity: 1, totalCents: total }];
}
