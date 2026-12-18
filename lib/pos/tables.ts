import "server-only";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { BillingError } from "@/lib/billing/errors";
import { validateTable } from "./orders-pure";
import { posReady } from "./payments";

/** Mesas del local (migración 0028). Nunca se borran: se desactivan (la historia de las comandas conserva su mesa). */
export const POS_HINT = "Falta aplicar la migración 0028 en la base de datos: las mesas, comandas y cocina aún no están disponibles";
export async function needPos() { if (!(await posReady())) throw new BillingError(POS_HINT); }

export async function listTables(tenantId: string, includeInactive = false) {
  if (!(await posReady())) return [];
  return db.diningTable.findMany({ where: { tenantId, ...(includeInactive ? {} : { isActive: true }) }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
}

export type TableInput = { id?: string; name: unknown; zone: unknown; capacity: unknown; posX: unknown; posY: unknown; shape: unknown };
export async function saveTable(tenantId: string, userId: string, i: TableInput): Promise<string> {
  await needPos();
  const v = validateTable(i);
  if (!v.ok) throw new BillingError(v.error);
  const clash = await db.diningTable.findFirst({ where: { tenantId, name: v.name, ...(i.id ? { id: { not: i.id } } : {}) }, select: { id: true } });
  if (clash) throw new BillingError(`Ya existe una mesa llamada «${v.name}»`);
  let id: string;
  if (i.id) {
    const r = await db.diningTable.updateMany({ where: { id: i.id, tenantId }, data: { name: v.name, zone: v.zone, capacity: v.capacity, posX: v.posX, posY: v.posY, shape: v.shape } });
    if (r.count !== 1) throw new BillingError("Mesa no encontrada");
    id = i.id;
  } else {
    const max = await db.diningTable.aggregate({ where: { tenantId }, _max: { sortOrder: true } });
    id = (await db.diningTable.create({ data: { tenantId, name: v.name, zone: v.zone, capacity: v.capacity, posX: v.posX, posY: v.posY, shape: v.shape, sortOrder: (max._max.sortOrder ?? 0) + 1 } })).id;
  }
  await audit({ tenantId, actorId: userId, action: i.id ? "table.update" : "table.create", entity: "DiningTable", entityId: id, metadata: { name: v.name, capacity: v.capacity } });
  return id;
}

/** Reubica una mesa en el mapa (arrastrar y soltar o ajuste fino). */
export async function moveTable(tenantId: string, userId: string, id: string, posX: number, posY: number) {
  await needPos();
  if (![posX, posY].every((n) => Number.isInteger(n) && n >= 0 && n <= 100)) throw new BillingError("La ubicación debe estar entre 0 y 100");
  const r = await db.diningTable.updateMany({ where: { id, tenantId }, data: { posX, posY } });
  if (r.count !== 1) throw new BillingError("Mesa no encontrada");
  void userId;
}

/** Activa o desactiva una mesa. No se puede desactivar con una cuenta abierta. */
export async function setTableActive(tenantId: string, userId: string, id: string, active: boolean) {
  await needPos();
  if (!active) {
    const open = await db.tabInfo.findMany({ where: { tenantId, tableId: id }, select: { accountId: true } });
    if (open.length && (await db.account.count({ where: { tenantId, id: { in: open.map((o) => o.accountId) }, status: "OPEN" } })) > 0) throw new BillingError("La mesa tiene una cuenta abierta: ciérrala o transfiérela antes de desactivarla");
  }
  const r = await db.diningTable.updateMany({ where: { id, tenantId }, data: { isActive: active } });
  if (r.count !== 1) throw new BillingError("Mesa no encontrada");
  await audit({ tenantId, actorId: userId, action: active ? "table.activate" : "table.deactivate", entity: "DiningTable", entityId: id });
}
