/**
 * Áreas de la caja central (V2-3). Lógica PURA. Importes en céntimos enteros.
 * Cada venta se reparte entre áreas según lo que contiene; la suma de las áreas es SIEMPRE el total de la venta (los descuentos se reparten en proporción).
 */
export const AREAS = ["LUDOTECA", "CAFETERIA", "TALLERES", "CUMPLEANOS", "MEMBRESIAS", "ADICIONALES", "GUARDERIA"] as const;
export type AreaKey = (typeof AREAS)[number];
export const AREA_LABEL: Record<AreaKey, string> = {
  LUDOTECA: "Ludoteca", CAFETERIA: "Cafetería", TALLERES: "Talleres", CUMPLEANOS: "Cumpleaños y eventos", MEMBRESIAS: "Membresías y cuponeras", ADICIONALES: "Productos adicionales", GUARDERIA: "Guardería",
};
export const isAreaKey = (v: unknown): v is AreaKey => typeof v === "string" && (AREAS as readonly string[]).includes(v);
/** Área de un producto sin configurar. */
export const DEFAULT_PRODUCT_AREA: AreaKey = "CAFETERIA";

export type AreaItem = { kind: string; productId?: string | null; totalCents: number };

/** Área de un renglón de venta (null = descuento, que se reparte). `productArea`: lo configurado por producto. */
export function areaOfItem(item: AreaItem, saleKind: string, productArea: ReadonlyMap<string, AreaKey>, posArea: AreaKey = DEFAULT_PRODUCT_AREA): AreaKey | null {
  switch (item.kind) {
    case "BASE_RATE": case "EXTRA_MINUTES": case "PREPAID_CREDIT": return "LUDOTECA";
    case "PREPAID_PACKAGE": return "MEMBRESIAS";
    case "RESERVATION_PAYMENT": return "CUMPLEANOS";
    case "MONTHLY_FEE": return "GUARDERIA";
    case "WORKSHOP_ENROLLMENT": return "TALLERES";
    case "COUPON_DISCOUNT": case "POINTS_DISCOUNT": return null;
    default:
      if (item.productId) return productArea.get(item.productId) ?? posArea;
      return saleKind === "PLAYGROUND" ? "LUDOTECA" : "ADICIONALES";   // cargo libre: en la cuenta de una sesión es parte del servicio de ludoteca
  }
}

/** Reparte `total` en proporción a `weights` sin perder ni un céntimo (mayor resto). Los pesos son ≥ 0. */
export function proportional(total: number, weights: number[]): number[] {
  const sum = weights.reduce((n, w) => n + w, 0);
  if (weights.length === 0) return [];
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map((r) => Math.trunc(r));
  let left = total - out.reduce((n, v) => n + v, 0);
  const order = raw.map((r, i) => ({ i, f: Math.abs(r - Math.trunc(r)) })).sort((a, b) => b.f - a.f || a.i - b.i);
  const step = left >= 0 ? 1 : -1;
  for (let k = 0; left !== 0; k = (k + 1) % order.length) { out[order[k]!.i]! += step; left -= step; }
  return out;
}

/** Área de cada parte de la venta. La suma del resultado == suma de los renglones (incluidos descuentos y crédito de cuponera). */
export function allocateAreas(items: AreaItem[], saleKind: string, productArea: ReadonlyMap<string, AreaKey>, posArea: AreaKey = DEFAULT_PRODUCT_AREA): Map<AreaKey, number> {
  const by = new Map<AreaKey, number>();
  let discount = 0;
  for (const it of items) {
    const a = areaOfItem(it, saleKind, productArea, posArea);
    if (a === null) { discount += it.totalCents; continue; }
    by.set(a, (by.get(a) ?? 0) + it.totalCents);
  }
  if (discount !== 0) {
    if (by.size === 0) by.set(posArea, 0);
    const keys = [...by.keys()];
    // el descuento se reparte en proporción a lo positivo de cada área (si no hay nada positivo, a la primera)
    const parts = proportional(discount, keys.map((k) => Math.max(0, by.get(k)!)));
    keys.forEach((k, i) => by.set(k, by.get(k)! + parts[i]!));
  }
  for (const [k, v] of [...by]) if (v === 0) by.delete(k);
  return by;
}

/** Suma por área de varias ventas ya repartidas. */
export function sumAreas(rows: Iterable<Map<AreaKey, number>>): Map<AreaKey, number> {
  const t = new Map<AreaKey, number>();
  for (const r of rows) for (const [k, v] of r) t.set(k, (t.get(k) ?? 0) + v);
  return t;
}
