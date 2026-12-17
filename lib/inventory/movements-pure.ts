// Tipos de movimiento de inventario (lógica pura): cómo se presentan al usuario y cómo se guardan (IN / OUT / ADJUST del libro existente).
export type MovementKind = "PURCHASE" | "ENTRY" | "SALE" | "CONSUMPTION" | "WASTE" | "ADJUSTMENT" | "RETURN";
export const KIND_LABEL: Record<MovementKind, string> = { PURCHASE: "Compra", ENTRY: "Entrada", SALE: "Venta", CONSUMPTION: "Consumo", WASTE: "Merma", ADJUSTMENT: "Ajuste", RETURN: "Devolución" };
/** Tipos que una persona puede registrar a mano (venta y consumo por receta los generan los cobros). */
export const MANUAL_KINDS: MovementKind[] = ["ENTRY", "WASTE", "ADJUSTMENT", "RETURN"];
export const MANUAL_TYPE: Record<"ENTRY" | "WASTE" | "ADJUSTMENT" | "RETURN", "IN" | "OUT" | "ADJUST"> = { ENTRY: "IN", WASTE: "OUT", ADJUSTMENT: "ADJUST", RETURN: "IN" };
const NEEDS_REASON = new Set<MovementKind>(["WASTE", "ADJUSTMENT"]);

export function parseManualMovement(i: { kind: unknown; quantity: unknown; reason: unknown }): { ok: true; kind: MovementKind; type: "IN" | "OUT" | "ADJUST"; quantity: number; reason: string | null } | { ok: false; error: string } {
  const kind = String(i.kind ?? "") as MovementKind;
  if (!MANUAL_KINDS.includes(kind)) return { ok: false, error: "Elige el tipo de movimiento" };
  const q = Number(i.quantity);
  const type = MANUAL_TYPE[kind as keyof typeof MANUAL_TYPE];
  if (!Number.isInteger(q) || q < 0 || q > 1_000_000 || (type !== "ADJUST" && q === 0)) return { ok: false, error: "La cantidad debe ser un entero positivo" };
  const reason = String(i.reason ?? "").trim();
  if (reason.length > 200) return { ok: false, error: "El motivo admite hasta 200 caracteres" };
  if (NEEDS_REASON.has(kind) && reason.length < 3) return { ok: false, error: `${KIND_LABEL[kind]}: explica el motivo (mínimo 3 caracteres)` };
  return { ok: true, kind, type, quantity: q, reason: reason || null };
}
