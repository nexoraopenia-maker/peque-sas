import type { EngineRow } from "./engine";

/**
 * Lo que se guarda de un plato armado (V2-6): filas inmutables de lo elegido y la nota del ítem. Módulo PURO (sin Prisma ni React): lo usan el pedido por QR,
 * el POS del personal, la cocina y las pruebas, para que el precio, el consumo de insumos y lo impreso salgan siempre de las mismas reglas.
 */
export type OrderOptionData = { optionId: string; groupName: string; name: string; quantity: number; priceCents: number; isRemoval: boolean; placement: "LEFT" | "RIGHT" | null; consumeProductId: string | null; consumeQty: number };
/** Un plato ya validado y valorizado por el servidor, listo para guardarse en la comanda. */
export type ConfiguredItem = { unitPriceCents: number; summary: string; options: OrderOptionData[] };

/** Cuánto descuenta una fila: lo «quitado» no descuenta; una mitad descuenta la mitad (redondeo hacia arriba, mínimo 1). */
export function consumeQtyOf(row: Pick<EngineRow, "quantity" | "isRemoval" | "placement">, perUnit: number | undefined): number {
  if (row.isRemoval || perUnit === undefined) return 0;
  return Math.max(1, Math.ceil(perUnit * row.quantity * (row.placement ? 0.5 : 1)));
}

export function orderOptionRows(rows: readonly EngineRow[], consume: ReadonlyMap<string, { productId: string; qty: number }>): OrderOptionData[] {
  return rows.map((r) => {
    const c = r.isRemoval ? undefined : consume.get(r.optionId);
    return { optionId: r.optionId, groupName: r.groupName, name: r.optionName, quantity: r.quantity, priceCents: r.priceCents, isRemoval: r.isRemoval, placement: r.placement, consumeProductId: c?.productId ?? null, consumeQty: consumeQtyOf(r, c?.qty) };
  });
}

/** Límite de la columna `PosOrderItem.notes` (CHECK de la base). */
export const ITEM_NOTE_MAX = 120;
const NOTE_MARK = " · Nota: ";

/** Nota del ítem: el resumen de lo elegido y, si el mozo escribió algo, su nota al final (el resumen se recorta antes que la nota). */
export function composeItemNote(summary: string, free: string | null | undefined): string | null {
  const note = String(free ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  const base = summary.trim();
  if (!note) return base ? base.slice(0, ITEM_NOTE_MAX) : null;
  if (!base) return `Nota: ${note}`.slice(0, ITEM_NOTE_MAX);
  const room = ITEM_NOTE_MAX - NOTE_MARK.length - note.length;
  return `${base.length > room ? `${base.slice(0, Math.max(0, room - 1))}…` : base}${NOTE_MARK}${note}`;
}

/** La nota libre de un ítem armado (lo que quedó después de «Nota:»), o null si solo hay resumen de opciones. */
export function freeNoteOf(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const i = notes.lastIndexOf("Nota: ");
  if (i < 0) return null;
  if (i > 0 && !notes.slice(0, i).endsWith(" · ")) return null;
  return notes.slice(i + 6).trim() || null;
}
