/**
 * Métodos de pago configurables (V2-3). Lógica PURA. Cada método tiene un código propio (YAPE, PLIN, LINK…) y una «base»: en qué columna de la caja suma
 * (solo EFECTIVO toca el cajón). Así las columnas de la venta y el arqueo siguen sumando por base y el detalle (Yape aparte de Plin) queda en SalePayment.
 */
export type Base = "EFECTIVO" | "YAPE_PLIN" | "TARJETA" | "TRANSFERENCIA";
export const BASES: Base[] = ["EFECTIVO", "YAPE_PLIN", "TARJETA", "TRANSFERENCIA"];
export const BASE_LABEL: Record<Base, string> = { EFECTIVO: "Efectivo (cajón)", YAPE_PLIN: "Billetera digital (Yape/Plin)", TARJETA: "Tarjeta", TRANSFERENCIA: "Transferencia / otros" };
export type PaymentMethodDef = { code: string; label: string; base: Base; requiresReference: boolean; isActive: boolean; sortOrder: number };

/** Lo que rige mientras el establecimiento no configure nada (equivale a los 4 métodos de siempre más Yape y Plin por separado). */
export const DEFAULT_METHODS: PaymentMethodDef[] = [
  { code: "EFECTIVO", label: "Efectivo", base: "EFECTIVO", requiresReference: false, isActive: true, sortOrder: 0 },
  { code: "YAPE", label: "Yape", base: "YAPE_PLIN", requiresReference: false, isActive: true, sortOrder: 1 },
  { code: "PLIN", label: "Plin", base: "YAPE_PLIN", requiresReference: false, isActive: true, sortOrder: 2 },
  { code: "TARJETA", label: "Tarjeta", base: "TARJETA", requiresReference: false, isActive: true, sortOrder: 3 },
  { code: "TRANSFERENCIA", label: "Transferencia", base: "TRANSFERENCIA", requiresReference: true, isActive: true, sortOrder: 4 },
];
/** Los métodos «de siempre» (los 4 de la columna de caja) se pueden reconstruir aunque no estén configurados: lo usan las ventas históricas y las rutas antiguas. */
export const LEGACY_METHODS: Record<Base, { code: string; label: string }> = {
  EFECTIVO: { code: "EFECTIVO", label: "Efectivo" }, YAPE_PLIN: { code: "YAPE_PLIN", label: "Yape/Plin" }, TARJETA: { code: "TARJETA", label: "Tarjeta" }, TRANSFERENCIA: { code: "TRANSFERENCIA", label: "Transferencia" },
};

export const MAX_PAY_LINES = 4;
export type PayLineInput = { code: string; amountCents: number | null; reference?: string | null };
export type PayLine = { code: string; label: string; base: Base; amountCents: number; reference: string | null };
export type Split = { cash: number; yapePlin: number; card: number; transfer: number };
const COL: Record<Base, keyof Split> = { EFECTIVO: "cash", YAPE_PLIN: "yapePlin", TARJETA: "card", TRANSFERENCIA: "transfer" };

export function normalizeCode(raw: string): string | null {
  const c = raw.trim().toUpperCase().replace(/[\s-]+/g, "_");
  return /^[A-Z0-9_]{2,24}$/.test(c) ? c : null;
}

export function validateMethod(i: { code: string; label: string; base: string }): { ok: true; code: string; label: string; base: Base } | { ok: false; error: string } {
  const code = normalizeCode(i.code);
  if (!code) return { ok: false, error: "El código debe tener de 2 a 24 letras, números o guion bajo" };
  const label = i.label.trim().replace(/\s+/g, " ");
  if (label.length < 1 || label.length > 30) return { ok: false, error: "El nombre debe tener de 1 a 30 caracteres" };
  if (!(BASES as string[]).includes(i.base)) return { ok: false, error: "Elige en qué columna de caja suma este método" };
  return { ok: true, code, label, base: i.base as Base };
}

/**
 * Resuelve las líneas de pago contra los métodos activos. La última línea sin importe (null) toma el resto del total.
 * Devuelve las líneas con importe, la separación por columna de caja o un error claro.
 */
export function resolvePayment(totalCents: number, lines: PayLineInput[], methods: PaymentMethodDef[]): { ok: true; lines: PayLine[]; split: Split } | { ok: false; error: string } {
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) return { ok: false, error: "Total inválido" };
  if (lines.length === 0) return totalCents === 0 ? { ok: true, lines: [], split: { cash: 0, yapePlin: 0, card: 0, transfer: 0 } } : { ok: false, error: "Indica cómo se paga" };
  if (lines.length > MAX_PAY_LINES) return { ok: false, error: `Máximo ${MAX_PAY_LINES} medios de pago por venta` };
  const by = new Map(methods.filter((m) => m.isActive).map((m) => [m.code, m]));
  const out: PayLine[] = [];
  let used = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const code = normalizeCode(l.code) ?? l.code;
    const m = by.get(code);
    if (!m) return { ok: false, error: `El medio de pago «${l.code}» no está disponible` };
    let amount = l.amountCents;
    if (amount === null) {
      if (i !== lines.length - 1) return { ok: false, error: "Solo el último medio de pago puede quedar sin importe (toma el resto)" };
      amount = totalCents - used;
    }
    if (!Number.isSafeInteger(amount) || amount <= 0) return { ok: false, error: `El importe de ${m.label} debe ser mayor que 0` };
    const reference = (l.reference ?? "").trim().slice(0, 60) || null;
    if (m.requiresReference && !reference) return { ok: false, error: `${m.label} requiere el número de operación` };
    used += amount;
    out.push({ code: m.code, label: m.label, base: m.base, amountCents: amount, reference });
  }
  if (used !== totalCents) return { ok: false, error: used < totalCents ? `Falta cobrar S/ ${((totalCents - used) / 100).toFixed(2)}` : `Los importes superan el total en S/ ${((used - totalCents) / 100).toFixed(2)}` };
  const split: Split = { cash: 0, yapePlin: 0, card: 0, transfer: 0 };
  for (const l of out) split[COL[l.base]] += l.amountCents;
  return { ok: true, lines: out, split };
}

/** Líneas de pago de una venta que se cobró con el esquema de siempre (columnas): una por columna con importe. */
export function legacyLines(s: Split): PayLine[] {
  const rows: [Base, number][] = [["EFECTIVO", s.cash], ["YAPE_PLIN", s.yapePlin], ["TARJETA", s.card], ["TRANSFERENCIA", s.transfer]];
  return rows.filter(([, n]) => n > 0).map(([b, n]) => ({ ...LEGACY_METHODS[b], base: b, amountCents: n, reference: null }));
}

/** Reparte un total en partes iguales entre `n` personas (los céntimos sobrantes van a las primeras). */
export function equalShares(totalCents: number, n: number): number[] {
  if (!Number.isSafeInteger(n) || n < 1 || n > 50) return [];
  const base = Math.floor(totalCents / n), extra = totalCents - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

/** Etiqueta de faltante/sobrante de un cierre de caja. */
export function differenceLabel(diffCents: number): { kind: "EXACT" | "SHORT" | "OVER"; label: string } {
  if (diffCents === 0) return { kind: "EXACT", label: "Cuadra" };
  return diffCents < 0 ? { kind: "SHORT", label: "Faltante" } : { kind: "OVER", label: "Sobrante" };
}
