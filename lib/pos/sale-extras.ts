import "server-only";
import { randomUUID } from "node:crypto";
import type { Tx } from "@/lib/billing/service";
import { tableExists } from "@/lib/db/schema";
import { allocateAreas, isAreaKey, type AreaKey, type AreaItem } from "./areas";
import type { PayLine } from "./payments-pure";

/**
 * Detalle que acompaña a cada venta nueva (migración 0028): su reparto por áreas de caja y cómo se pagó. Se escribe en la MISMA transacción de la venta
 * (si algo falla, la venta no existe). Sin la migración no se escribe nada y las ventas siguen como siempre.
 */
export async function productAreaMap(tx: Pick<Tx, "productArea">, tenantId: string, productIds: string[]): Promise<Map<string, AreaKey>> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0 || !(await tableExists("ProductArea", tx as never))) return new Map();
  const rows = await tx.productArea.findMany({ where: { tenantId, productId: { in: ids } } });
  return new Map(rows.filter((r) => isAreaKey(r.areaKey)).map((r) => [r.productId, r.areaKey as AreaKey]));
}

export async function recordSaleDetail(tx: Tx, p: { tenantId: string; saleId: string; saleKind: string; items: (AreaItem & { productId?: string | null })[]; payLines: PayLine[]; posArea?: AreaKey }) {
  if (!(await tableExists("SaleArea", tx as never))) return;
  const map = await productAreaMap(tx, p.tenantId, p.items.map((i) => i.productId ?? "").filter(Boolean));
  const areas = allocateAreas(p.items, p.saleKind, map, p.posArea);
  if (areas.size > 0) await tx.saleArea.createMany({ data: [...areas].map(([areaKey, amountCents]) => ({ id: randomUUID(), tenantId: p.tenantId, saleId: p.saleId, areaKey, amountCents })) });
  if (p.payLines.length > 0) {
    await tx.salePayment.createMany({ data: p.payLines.map((l) => ({ id: randomUUID(), tenantId: p.tenantId, saleId: p.saleId, methodCode: l.code, methodLabel: l.label, base: l.base, amountCents: l.amountCents, reference: l.reference })) });
  }
}
