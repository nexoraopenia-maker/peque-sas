import "server-only";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { BillingError } from "@/lib/billing/errors";
import { tableExists } from "@/lib/db/schema";
import { DEFAULT_FLOOR, DEFAULT_SIZE, footprint, freeSpot, isGrid, layoutFromPercent, toPercent, validateFloor, validateLayout, type Floor, type Layout, type Shape } from "./floor-pure";
import { needPos } from "./tables";

/**
 * Plano editable del salón (V2-12, migración 0035). Sin la migración el plano sigue funcionando con lo de siempre: se arrastran las mesas (posX/posY en %)
 * sobre un salón de medidas por defecto; las medidas del salón y de cada mesa y la rotación se habilitan al aplicarla.
 */
export const FLOOR_HINT = "Falta aplicar la migración 0035 en la base de datos: las medidas del salón, el tamaño y la rotación de las mesas aún no se pueden guardar (arrastrar sí funciona)";
export const floorReady = () => tableExists("FloorPlan");

export async function getFloor(tenantId: string): Promise<Floor & { ready: boolean }> {
  if (!(await floorReady())) return { ...DEFAULT_FLOOR, ready: false };
  const f = await db.floorPlan.findFirst({ where: { tenantId } });
  return f && isGrid(f.gridCm) ? { widthCm: f.widthCm, depthCm: f.depthCm, gridCm: f.gridCm, ready: true } : { ...DEFAULT_FLOOR, ready: true };
}

export type FloorTable = { id: string; name: string; zone: string | null; capacity: number; shape: string; isActive: boolean; busy: boolean; layout: Layout; saved: boolean };
/** Mesas con su geometría (la guardada o la derivada de posX/posY) y si tienen una cuenta abierta ahora. */
export async function floorTables(tenantId: string, floor: Floor & { ready: boolean }): Promise<FloorTable[]> {
  const tables = await db.diningTable.findMany({ where: { tenantId }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
  const [layouts, tabs] = await Promise.all([
    floor.ready ? db.diningTableLayout.findMany({ where: { tenantId } }) : Promise.resolve([]),
    db.tabInfo.findMany({ where: { tenantId, tableId: { in: tables.map((t) => t.id) } }, select: { tableId: true, accountId: true } }),
  ]);
  const open = new Set((await db.account.findMany({ where: { tenantId, id: { in: tabs.map((t) => t.accountId) }, status: "OPEN" }, select: { id: true } })).map((a) => a.id));
  const busy = new Set(tabs.filter((t) => open.has(t.accountId)).map((t) => t.tableId));
  return tables.map((t) => {
    const l = layouts.find((x) => x.tableId === t.id);
    return { id: t.id, name: t.name, zone: t.zone, capacity: t.capacity, shape: t.shape, isActive: t.isActive, busy: busy.has(t.id),
      layout: l ? { xCm: l.xCm, yCm: l.yCm, widthCm: l.widthCm, depthCm: l.depthCm, rotation: l.rotation } : layoutFromPercent(t, floor), saved: !!l };
  });
}

export async function saveFloor(tenantId: string, userId: string, i: { widthCm: unknown; depthCm: unknown; gridCm: unknown }) {
  await needPos();
  if (!(await floorReady())) throw new BillingError(FLOOR_HINT);
  const v = validateFloor(i);
  if (!v.ok) throw new BillingError(v.error);
  // ninguna mesa puede quedar fuera del salón más pequeño
  const current = await getFloor(tenantId);
  const tables = (await floorTables(tenantId, current)).filter((t) => t.isActive);
  const outside = tables.filter((t) => { const f = footprint(t.layout); return t.layout.xCm + f.w / 2 > v.floor.widthCm + 1 || t.layout.yCm + f.d / 2 > v.floor.depthCm + 1; });
  if (outside.length) throw new BillingError(`Con esas medidas quedarían fuera del salón: ${outside.map((t) => t.name).join(", ")}. Muévelas antes de achicarlo`);
  await db.floorPlan.upsert({ where: { tenantId }, create: { tenantId, ...v.floor, updatedById: userId }, update: { ...v.floor, updatedById: userId } });
  await audit({ tenantId, actorId: userId, action: "floor.update", entity: "FloorPlan", entityId: tenantId, metadata: v.floor });
}

/**
 * Guarda la posición, el tamaño y la rotación de una mesa (arrastrar y soltar, rotar o el panel). Siempre actualiza también posX/posY (%).
 * Sin la migración 0035 solo se guarda la posición (como antes).
 */
export async function saveTableGeometry(tenantId: string, userId: string, tableId: string, i: { xCm: unknown; yCm: unknown; widthCm: unknown; depthCm: unknown; rotation: unknown }): Promise<Layout> {
  await needPos();
  const floor = await getFloor(tenantId);
  const v = validateLayout(i, floor);
  if (!v.ok) throw new BillingError(v.error);
  const t = await db.diningTable.findFirst({ where: { id: tableId, tenantId }, select: { id: true, name: true } });
  if (!t) throw new BillingError("Mesa no encontrada");
  const pct = toPercent(v.layout, floor);
  await db.diningTable.updateMany({ where: { id: tableId, tenantId }, data: pct });
  if (floor.ready) {
    await db.diningTableLayout.upsert({ where: { tenantId_tableId: { tenantId, tableId } }, create: { tenantId, tableId, ...v.layout }, update: v.layout });
  }
  await audit({ tenantId, actorId: userId, action: "table.layout", entity: "DiningTable", entityId: tableId, metadata: { ...v.layout, ...pct } });
  return v.layout;
}

/** Una mesa recién creada desde el plano ocupa el primer hueco libre del salón (no queda encima de otra). */
export async function placeNewTable(tenantId: string, userId: string, tableId: string) {
  const floor = await getFloor(tenantId);
  const all = await floorTables(tenantId, floor);
  const t = all.find((x) => x.id === tableId);
  if (!t) return;
  const spot = freeSpot(all.filter((x) => x.isActive && x.id !== tableId).map((x) => x.layout), DEFAULT_SIZE[(t.shape as Shape) in DEFAULT_SIZE ? (t.shape as Shape) : "SQUARE"], floor);
  await saveTableGeometry(tenantId, userId, tableId, spot);
}
