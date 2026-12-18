import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { costCents } from "@/lib/inventory/pricing";
import { rangeBounds, validateRange } from "@/lib/reports/pure";
import { TEMPLATE_LABEL, isTemplate } from "./presets";

/**
 * Reporte de Food Experience (platos armados): qué se pidió, por qué canal, con qué opciones y cuánto de cada insumo se consumió. Hora de Lima.
 *
 * IMPORTANTE para no mostrar cifras engañosas: «valor pedido» es lo que valían los platos armados al pedirlos (precio base + extras); NO es lo cobrado
 * (el cobro depende de descuentos, medios de pago y devoluciones: ver «Caja por áreas»). Solo cuentan comandas confirmadas en adelante y platos no anulados;
 * los pedidos por QR que aún nadie confirmó se informan aparte. El costo de insumos es una ESTIMACIÓN y solo cubre insumos con costo registrado.
 */
export type FoodReport = {
  from: string; to: string;
  totals: { orders: number; units: number; valueCents: number; extrasCents: number; avgUnitCents: number };
  channels: { source: "POS" | "QR"; label: string; orders: number; units: number; valueCents: number }[];
  templates: { template: string; label: string; units: number; valueCents: number }[];
  dishes: { productId: string; name: string; units: number; valueCents: number; extrasCents: number }[];
  options: { group: string; name: string; units: number; extrasCents: number }[];
  removals: { name: string; units: number }[];
  consumption: { productId: string; name: string; unit: string; quantity: number; costCents: number | null }[];
  /** costo estimado total de lo consumido y qué tan completo es (insumos con costo / insumos consumidos) */
  cost: { cents: number; coveredItems: number; totalItems: number };
  pendingQr: number;
};

const COUNTED = ["CONFIRMED", "PREPARING", "READY", "DELIVERED"];
const CHANNEL_LABEL = { POS: "Personal (POS)", QR: "Carta QR (cliente)" } as const;

async function chunked<T>(ids: string[], f: (chunk: string[]) => Promise<T[]>, size = 400): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size) out.push(...(await f(ids.slice(i, i + size))));
  return out;
}

export async function foodReport(tenantId: string, from: string, to: string): Promise<FoodReport> {
  const bad = validateRange(from, to);
  if (bad) throw new Error(bad);
  const empty: FoodReport = { from, to, totals: { orders: 0, units: 0, valueCents: 0, extrasCents: 0, avgUnitCents: 0 }, channels: [], templates: [], dishes: [], options: [], removals: [], consumption: [], cost: { cents: 0, coveredItems: 0, totalItems: 0 }, pendingQr: 0 };
  if (!(await tableExists("PosOrderItemOption")) || !(await tableExists("PosOrder"))) return empty;
  const { start, end } = rangeBounds(from, to);
  const [orders, pendingQr] = await Promise.all([
    db.posOrder.findMany({ where: { tenantId, createdAt: { gte: start, lte: end }, status: { in: COUNTED } }, select: { id: true, source: true } }),
    db.posOrder.count({ where: { tenantId, createdAt: { gte: start, lte: end }, source: "QR", status: "RECEIVED" } }),
  ]);
  if (orders.length === 0) return { ...empty, pendingQr };
  const source = new Map(orders.map((o) => [o.id, o.source === "QR" ? "QR" : "POS"] as const));
  const items = await chunked(orders.map((o) => o.id), (c) => db.posOrderItem.findMany({ where: { tenantId, orderId: { in: c } }, select: { id: true, orderId: true, productId: true, description: true, quantity: true, unitPriceCents: true, accountLineId: true } }));
  const lineIds = items.map((i) => i.accountLineId).filter((x): x is string => !!x);
  const voided = new Set((await chunked(lineIds, (c) => db.accountLine.findMany({ where: { tenantId, id: { in: c }, voidedAt: { not: null } }, select: { id: true } }))).map((l) => l.id));
  const live = items.filter((i) => !(i.accountLineId && voided.has(i.accountLineId)));
  const opts = await chunked(live.map((i) => i.id), (c) => db.posOrderItemOption.findMany({ where: { tenantId, itemId: { in: c } } }));
  const optsOf = new Map<string, typeof opts>();
  for (const o of opts) optsOf.set(o.itemId, [...(optsOf.get(o.itemId) ?? []), o]);
  const armed = live.filter((i) => optsOf.has(i.id));
  const templateOf = new Map((await db.menuProduct.findMany({ where: { tenantId, productId: { in: [...new Set(armed.map((i) => i.productId))] } }, select: { productId: true, template: true } })).map((m) => [m.productId, m.template]));

  const channels = new Map<"POS" | "QR", { orders: Set<string>; units: number; value: number }>();
  const templates = new Map<string, { units: number; value: number }>();
  const dishes = new Map<string, { name: string; units: number; value: number; extras: number }>();
  const options = new Map<string, { group: string; name: string; units: number; extras: number }>();
  const removals = new Map<string, number>();
  const consume = new Map<string, number>();
  let units = 0, value = 0, extras = 0;
  for (const it of armed) {
    const rows = optsOf.get(it.id)!, v = it.unitPriceCents * it.quantity;
    const ex = rows.reduce((n, r) => n + (r.isRemoval ? 0 : r.priceCents), 0) * it.quantity;
    units += it.quantity; value += v; extras += ex;
    const ch = channels.get(source.get(it.orderId) ?? "POS") ?? { orders: new Set<string>(), units: 0, value: 0 };
    ch.orders.add(it.orderId); ch.units += it.quantity; ch.value += v; channels.set(source.get(it.orderId) ?? "POS", ch);
    const t = templateOf.get(it.productId) ?? "GENERIC", tt = templates.get(t) ?? { units: 0, value: 0 };
    tt.units += it.quantity; tt.value += v; templates.set(t, tt);
    const d = dishes.get(it.productId) ?? { name: it.description, units: 0, value: 0, extras: 0 };
    d.units += it.quantity; d.value += v; d.extras += ex; dishes.set(it.productId, d);
    for (const r of rows) {
      if (r.isRemoval) { removals.set(r.name, (removals.get(r.name) ?? 0) + it.quantity); continue; }
      const k = `${r.groupName}\u0000${r.name}`, o = options.get(k) ?? { group: r.groupName, name: r.name, units: 0, extras: 0 };
      o.units += r.quantity * it.quantity; o.extras += r.priceCents * it.quantity; options.set(k, o);
      if (r.consumeProductId && r.consumeQty > 0) consume.set(r.consumeProductId, (consume.get(r.consumeProductId) ?? 0) + r.consumeQty * it.quantity);
    }
  }
  const ids = [...consume.keys()];
  const prods = ids.length ? await db.product.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, name: true, unit: true } }) : [];
  const costs = ids.length && (await tableExists("ProductDetail")) ? await db.productDetail.findMany({ where: { tenantId, productId: { in: ids } }, select: { productId: true, unitCostMilli: true } }) : [];
  const costOf = new Map(costs.map((c) => [c.productId, c.unitCostMilli]));
  const consumption = ids.map((id) => { const p = prods.find((x) => x.id === id), q = consume.get(id)!, milli = costOf.get(id) ?? null; return { productId: id, name: p?.name ?? "—", unit: p?.unit ?? "", quantity: q, costCents: milli === null ? null : costCents(milli, q) }; }).sort((a, b) => b.quantity - a.quantity);
  const top = <T,>(m: Iterable<T>, by: (x: T) => number, n: number) => [...m].sort((a, b) => by(b) - by(a)).slice(0, n);
  return {
    from, to,
    totals: { orders: new Set(armed.map((i) => i.orderId)).size, units, valueCents: value, extrasCents: extras, avgUnitCents: units ? Math.round(value / units) : 0 },
    channels: (["POS", "QR"] as const).filter((s) => channels.has(s)).map((s) => { const c = channels.get(s)!; return { source: s, label: CHANNEL_LABEL[s], orders: c.orders.size, units: c.units, valueCents: c.value }; }),
    templates: top([...templates], ([, v]) => v.value, 12).map(([t, v]) => ({ template: t, label: isTemplate(t) ? TEMPLATE_LABEL[t] : t, units: v.units, valueCents: v.value })),
    dishes: top([...dishes], ([, v]) => v.value, 15).map(([productId, v]) => ({ productId, name: v.name, units: v.units, valueCents: v.value, extrasCents: v.extras })),
    options: top(options.values(), (o) => o.units, 25).map((o) => ({ group: o.group, name: o.name, units: o.units, extrasCents: o.extras })),
    removals: top([...removals], ([, n]) => n, 10).map(([name, n]) => ({ name, units: n })),
    consumption,
    cost: { cents: consumption.reduce((n, c) => n + (c.costCents ?? 0), 0), coveredItems: consumption.filter((c) => c.costCents !== null).length, totalItems: consumption.length },
    pendingQr,
  };
}
