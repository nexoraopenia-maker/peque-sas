// Costos y márgenes (lógica pura). El dinero del sistema va en céntimos enteros; el COSTO POR UNIDAD de un insumo puede ser menor a un céntimo
// (p. ej. S/ 0,0200 por gramo), por eso se guarda en milésimas de céntimo (`unitCostMilli`: S/ 1 = 100 000). Un total en céntimos se redondea una sola vez al final.
export const MILLI_PER_SOL = 100_000;
export const MAX_COST_MILLI = 1_000_000_000;

/** «0,0200» o «0.02» soles → milésimas de céntimo. null si está vacío; lanza si no es válido. */
export function parseSolesToMilli(raw: unknown): number | null {
  const t = String(raw ?? "").trim().replace(",", ".");
  if (t === "") return null;
  if (!/^\d+(\.\d{1,5})?$/.test(t)) throw new Error("El costo debe ser un monto en soles (hasta 5 decimales)");
  const milli = Math.round(Number(t) * MILLI_PER_SOL);
  if (!Number.isSafeInteger(milli) || milli > MAX_COST_MILLI) throw new Error("El costo es demasiado grande");
  return milli;
}
export const formatMilliAsSoles = (milli: number) => (milli / MILLI_PER_SOL).toFixed(milli % 1000 === 0 ? 2 : 4).replace(/(\.\d*?[1-9])0+$/, "$1");

/** Total en céntimos de `quantity` unidades con un costo por unidad en milésimas de céntimo (redondeo al céntimo). */
export const costCents = (unitCostMilli: number, quantity: number) => Math.round((unitCostMilli * quantity) / 1000);

export type RecipeLine = { ingredientId: string; quantity: number; unitCostMilli: number | null };
/** Costo de preparar UNA unidad según su receta, en milésimas de céntimo; `complete` es false si algún ingrediente no tiene costo (el total es parcial). */
export function recipeCostMilli(lines: RecipeLine[]): { milli: number; complete: boolean } {
  let milli = 0, complete = true;
  for (const l of lines) { if (l.unitCostMilli === null) complete = false; else milli += l.unitCostMilli * l.quantity; }
  return { milli, complete };
}

export type Margin = { marginCents: number; marginPercent: number | null };
/** Margen estimado de un producto: precio (con IGV, como se vende) menos su costo. `percent` es sobre el precio; null si el precio es 0. */
export function margin(priceCents: number, costCentsValue: number | null): Margin | null {
  if (costCentsValue === null) return null;
  const m = priceCents - costCentsValue;
  return { marginCents: m, marginPercent: priceCents > 0 ? Math.round((m / priceCents) * 1000) / 10 : null };
}

/** Costo promedio ponderado al ingresar mercadería: (stock·costo actual + cantidad·costo nuevo) / (stock + cantidad). Sin costo previo se toma el nuevo. */
export function weightedAverageCost(stock: number, currentMilli: number | null, qty: number, newMilli: number): number {
  if (currentMilli === null || stock <= 0) return newMilli;
  return Math.round((stock * currentMilli + qty * newMilli) / (stock + qty));
}

export function parsePriceCents(raw: unknown): number {
  const t = String(raw ?? "").trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new Error("El precio debe ser un monto en soles (hasta 2 decimales)");
  const c = Math.round(Number(t) * 100);
  if (c > 10_000_000) throw new Error("El precio es demasiado grande");
  return c;
}
