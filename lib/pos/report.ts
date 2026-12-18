import "server-only";
import { db } from "@/lib/db";
import { limaDate } from "@/lib/utils/date";
import { rangeBounds, validateRange } from "@/lib/reports/pure";
import { AREAS, AREA_LABEL, allocateAreas, isAreaKey, type AreaKey } from "./areas";
import { legacyLines } from "./payments-pure";
import { productAreaMap } from "./sale-extras";
import { refundsReady } from "./drawer";
import { tableExists } from "@/lib/db/schema";

/**
 * Caja central por áreas (V2-3): ventas, devoluciones y cobros por área, medio de pago, trabajador y día. Base caja, hora de Lima.
 * Ventas = lo vendido; cobros = lo recibido por cada medio; devoluciones = lo devuelto (registro aparte: la venta cerrada no cambia); neto = ventas − devoluciones.
 * Las ventas anteriores a la migración 0028 no tienen reparto guardado: se reparten con la misma regla a partir de sus ítems (no cambia nada ya cobrado).
 */
export type AreaRow = { key: AreaKey | "NONE"; label: string; salesCents: number; refundsCents: number; netCents: number; sales: number };
export type MethodRow = { code: string; label: string; base: string; cents: number; refundsCents: number };
export type AreaReport = {
  from: string; to: string; salesCount: number; salesCents: number; refundsCents: number; netCents: number;
  areas: AreaRow[]; methods: MethodRow[]; workers: { userId: string; name: string; sales: number; cents: number }[]; days: { day: string; salesCents: number; refundsCents: number }[];
  /** ingresos y retiros de efectivo del cajón en el rango (informativo: no son ventas) */
  deposits: number; withdrawals: number;
};

export async function areaReport(tenantId: string, from: string, to: string): Promise<AreaReport> {
  const bad = validateRange(from, to); if (bad) throw new Error(bad);
  const { start, end } = rangeBounds(from, to);
  const sales = await db.sale.findMany({ where: { tenantId, createdAt: { gte: start, lte: end } }, select: { id: true, kind: true, totalCents: true, cashCents: true, yapePlinCents: true, cardCents: true, transferCents: true, createdAt: true, createdById: true }, take: 200_000 });
  const ids = sales.map((s) => s.id);
  const hasAreas = await tableExists("SaleArea");
  const areaRows = hasAreas && ids.length ? await chunked(ids, (c) => db.saleArea.findMany({ where: { tenantId, saleId: { in: c } } })) : [];
  const payRows = hasAreas && ids.length ? await chunked(ids, (c) => db.salePayment.findMany({ where: { tenantId, saleId: { in: c } } })) : [];
  const withAreas = new Set(areaRows.map((r) => r.saleId)), withPays = new Set(payRows.map((r) => r.saleId));
  const lacking = sales.filter((s) => !withAreas.has(s.id));
  const items = lacking.length ? await chunked(lacking.map((s) => s.id), (c) => db.saleItem.findMany({ where: { tenantId, saleId: { in: c } }, select: { saleId: true, kind: true, productId: true, totalCents: true } })) : [];
  const pmap = await productAreaMap(db, tenantId, items.map((i) => i.productId ?? "").filter(Boolean));

  const areaTotals = new Map<string, { sales: number; refunds: number; n: number }>();
  const slot = (k: string) => { let v = areaTotals.get(k); if (!v) areaTotals.set(k, (v = { sales: 0, refunds: 0, n: 0 })); return v; };
  const methodTotals = new Map<string, MethodRow>();
  const mslot = (code: string, label: string, base: string) => { let v = methodTotals.get(code); if (!v) methodTotals.set(code, (v = { code, label, base, cents: 0, refundsCents: 0 })); return v; };
  const days = new Map<string, { s: number; r: number }>(); const dslot = (d: string) => { let v = days.get(d); if (!v) days.set(d, (v = { s: 0, r: 0 })); return v; };
  const workers = new Map<string, { sales: number; cents: number }>();
  const areaBySale = new Map<string, Map<AreaKey, number>>();
  for (const r of areaRows) { if (!isAreaKey(r.areaKey)) continue; const m = areaBySale.get(r.saleId) ?? new Map(); m.set(r.areaKey, r.amountCents); areaBySale.set(r.saleId, m); }
  for (const s of lacking) areaBySale.set(s.id, allocateAreas(items.filter((i) => i.saleId === s.id), s.kind, pmap));

  let salesCents = 0;
  for (const s of sales) {
    salesCents += s.totalCents; dslot(limaDate(s.createdAt)).s += s.totalCents;
    for (const [k, v] of areaBySale.get(s.id) ?? []) { const a = slot(k); a.sales += v; a.n++; }
    const w = workers.get(s.createdById) ?? { sales: 0, cents: 0 }; w.sales++; w.cents += s.totalCents; workers.set(s.createdById, w);
    if (withPays.has(s.id)) continue;
    for (const l of legacyLines({ cash: s.cashCents, yapePlin: s.yapePlinCents, card: s.cardCents, transfer: s.transferCents })) mslot(l.code, l.label, l.base).cents += l.amountCents;
  }
  for (const r of payRows) mslot(r.methodCode, r.methodLabel, r.base).cents += r.amountCents;

  let refundsCents = 0;
  if (await refundsReady()) {
    const refunds = await db.saleRefund.findMany({ where: { tenantId, createdAt: { gte: start, lte: end } } });
    for (const r of refunds) {
      refundsCents += r.amountCents; dslot(limaDate(r.createdAt)).r += r.amountCents;
      slot(r.areaKey && isAreaKey(r.areaKey) ? r.areaKey : "NONE").refunds += r.amountCents;
      mslot(r.methodCode, r.methodCode, r.base).refundsCents += r.amountCents;
    }
  }
  const dep = (await tableExists("CashMovement")) ? await db.cashMovement.findMany({ where: { tenantId, createdAt: { gte: start, lte: end } }, select: { type: true, amountCents: true } }) : [];
  const users = workers.size ? await db.user.findMany({ where: { tenantId, id: { in: [...workers.keys()] } }, select: { id: true, name: true } }) : [];
  const keys: (AreaKey | "NONE")[] = [...AREAS, "NONE"];
  return {
    from, to, salesCount: sales.length, salesCents, refundsCents, netCents: salesCents - refundsCents,
    areas: keys.map((k) => { const v = areaTotals.get(k) ?? { sales: 0, refunds: 0, n: 0 }; return { key: k, label: k === "NONE" ? "Sin área asignada" : AREA_LABEL[k], salesCents: v.sales, refundsCents: v.refunds, netCents: v.sales - v.refunds, sales: v.n }; }).filter((a) => a.salesCents !== 0 || a.refundsCents !== 0),
    methods: [...methodTotals.values()].sort((a, b) => b.cents - a.cents),
    workers: [...workers].map(([userId, v]) => ({ userId, name: users.find((u) => u.id === userId)?.name ?? "—", ...v })).sort((a, b) => b.cents - a.cents),
    days: [...days].map(([day, v]) => ({ day, salesCents: v.s, refundsCents: v.r })).sort((a, b) => a.day.localeCompare(b.day)),
    deposits: dep.filter((d) => d.type === "DEPOSIT").reduce((n, d) => n + d.amountCents, 0), withdrawals: dep.filter((d) => d.type === "WITHDRAWAL").reduce((n, d) => n + d.amountCents, 0),
  };
}

/** Consulta por lotes (SQLite limita las variables de una consulta). */
async function chunked<T>(ids: string[], f: (chunk: string[]) => Promise<T[]>, size = 500): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size) out.push(...(await f(ids.slice(i, i + size))));
  return out;
}

/** Totales por área de UN turno de caja (para la pantalla de Caja y el arqueo). */
export async function sessionAreas(tenantId: string, sessionId: string) {
  const sales = await db.sale.findMany({ where: { tenantId, cashRegisterSessionId: sessionId }, select: { id: true, kind: true } });
  if (sales.length === 0) return [] as { key: AreaKey; label: string; cents: number }[];
  const ids = sales.map((s) => s.id);
  const rows = (await tableExists("SaleArea")) ? await chunked(ids, (c) => db.saleArea.findMany({ where: { tenantId, saleId: { in: c } } })) : [];
  const have = new Set(rows.map((r) => r.saleId));
  const lacking = sales.filter((s) => !have.has(s.id));
  const items = lacking.length ? await chunked(lacking.map((s) => s.id), (c) => db.saleItem.findMany({ where: { tenantId, saleId: { in: c } }, select: { saleId: true, kind: true, productId: true, totalCents: true } })) : [];
  const pmap = await productAreaMap(db, tenantId, items.map((i) => i.productId ?? "").filter(Boolean));
  const tot = new Map<AreaKey, number>();
  for (const r of rows) if (isAreaKey(r.areaKey)) tot.set(r.areaKey, (tot.get(r.areaKey) ?? 0) + r.amountCents);
  for (const s of lacking) for (const [k, v] of allocateAreas(items.filter((i) => i.saleId === s.id), s.kind, pmap)) tot.set(k, (tot.get(k) ?? 0) + v);
  return AREAS.filter((k) => (tot.get(k) ?? 0) !== 0).map((k) => ({ key: k, label: AREA_LABEL[k], cents: tot.get(k)! }));
}
