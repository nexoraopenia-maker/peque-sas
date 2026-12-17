// Disponibilidad de un producto (lógica pura). Estados: disponible, agotado, oculto temporalmente y próximamente disponible. Un estado manual puede
// llevar una fecha «hasta»: al vencer vuelve a «disponible» (o, si era «próximamente», pasa a disponible en esa fecha). Además, un producto con receta
// o con stock propio se considera AGOTADO automáticamente cuando no alcanzan los insumos o el stock; nunca se elimina nada del historial.
export type Availability = "AVAILABLE" | "SOLD_OUT" | "HIDDEN" | "COMING_SOON";
export const AVAILABILITY_LABEL: Record<Availability, string> = { AVAILABLE: "Disponible", SOLD_OUT: "Agotado", HIDDEN: "Oculto temporalmente", COMING_SOON: "Próximamente disponible" };
export type Effective = { state: Availability; auto: boolean; reason: string | null };

/** Cuántas unidades se pueden preparar con los insumos actuales (mínimo entre ingredientes); null si no hay receta. */
export function canMake(lines: { ingredientId: string; quantity: number }[], stocks: Map<string, number>): number | null {
  if (lines.length === 0) return null;
  return Math.max(0, Math.min(...lines.map((l) => Math.floor((stocks.get(l.ingredientId) ?? 0) / l.quantity))));
}

export function effectiveAvailability(i: {
  manual: Availability; until: Date | null; now: Date;
  /** modo de stock del producto y lo que hay: propio (unidades) o por receta (cuántas se pueden preparar) */
  stockMode: "OWN" | "RECIPE"; stock: number; makeable: number | null; tracksStock?: boolean;
}): Effective {
  let manual = i.manual;
  if (i.until && i.until.getTime() <= i.now.getTime()) manual = "AVAILABLE";   // la restricción temporal ya venció
  if (manual === "COMING_SOON") return { state: "COMING_SOON", auto: false, reason: i.until ? "Disponible desde la fecha indicada" : null };
  if (manual === "HIDDEN") return { state: "HIDDEN", auto: false, reason: null };
  if (manual === "SOLD_OUT") return { state: "SOLD_OUT", auto: false, reason: null };
  if (i.stockMode === "RECIPE") {
    if (i.makeable === null) return { state: "AVAILABLE", auto: false, reason: null };      // sin receta cargada no se puede juzgar
    if (i.makeable <= 0) return { state: "SOLD_OUT", auto: true, reason: "Faltan insumos para prepararlo" };
  } else if ((i.tracksStock ?? true) && i.stock <= 0) return { state: "SOLD_OUT", auto: true, reason: "Sin stock" };
  return { state: "AVAILABLE", auto: false, reason: null };
}

/** ¿Se puede vender ahora? Solo si está disponible. */
export const isSellable = (e: Effective) => e.state === "AVAILABLE";

export function parseAvailability(i: { availability: unknown; until: unknown }): { ok: true; availability: Availability; until: Date | null } | { ok: false; error: string } {
  const a = String(i.availability ?? "") as Availability;
  if (!["AVAILABLE", "SOLD_OUT", "HIDDEN", "COMING_SOON"].includes(a)) return { ok: false, error: "Estado de disponibilidad no válido" };
  const raw = String(i.until ?? "").trim();
  if (a === "AVAILABLE") return { ok: true, availability: a, until: null };
  if (raw === "") return { ok: true, availability: a, until: null };
  const d = new Date(raw.length === 10 ? `${raw}T05:00:00.000Z` : raw);   // fecha de Lima (UTC-5) a medianoche
  if (Number.isNaN(d.getTime())) return { ok: false, error: "La fecha «hasta» no es válida" };
  return { ok: true, availability: a, until: d };
}
