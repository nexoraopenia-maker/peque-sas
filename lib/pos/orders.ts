import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { BillingError, transact, type Tx } from "@/lib/billing/service";
import { addLineTx, voidLineTx } from "@/lib/accounts/tx";
import { NEXT, ORDER_LABEL, cancelNeedsAuthorization, canDispatch, canTransition, dispatchSteps, isFinal, laneOf, validateNote, validateReason, waitMinutes, type OrderStatus, type QueueLane, type ServiceKind } from "./orders-pure";
import { chargedCents } from "@/lib/accounts/pure";
import { sellableProducts } from "@/lib/inventory/catalog";
import { needPos } from "./tables";
import { tableExists } from "@/lib/db/schema";
import { composeItemNote, freeNoteOf, type ConfiguredItem } from "@/lib/menu/order-rows";
import { posReady } from "./payments";
import { chargeTabToTx, loadOpenTab, openTabTx, type ChargeTarget } from "./tabs";

/**
 * Comandas (migración 0028). Una comanda es una ronda de pedido sobre la cuenta de una mesa, de «para llevar» o de mostrador.
 * Flujo: RECEIVED → CONFIRMED → PREPARING → READY → DELIVERED (o CANCELLED con motivo; con autorización si ya estaba en preparación).
 * El inventario se descuenta AL CONFIRMAR (los cargos de la cuenta, con el motor de recetas, una sola vez por cargo) y se devuelve al cancelar o anular.
 * Cada cambio de estado es una actualización condicionada al estado anterior: dos cocineros no pueden avanzar la misma comanda a la vez.
 */
/** `configured`: plato armado en el configurador, ya validado y valorizado por el servidor (ver `priceStaffItems`); sin él se cobra el precio del producto. */
export type NewItem = { productId: string; quantity: number; notes?: string | null; configured?: ConfiguredItem };
const MAX_ITEMS = 40;
const isUnique = (e: unknown) => /UNIQUE|constraint/i.test(e instanceof Error ? e.message : "");
const STAMP: Partial<Record<OrderStatus, "confirmedAt" | "preparingAt" | "readyAt" | "deliveredAt">> = { CONFIRMED: "confirmedAt", PREPARING: "preparingAt", READY: "readyAt", DELIVERED: "deliveredAt" };

async function event(tx: Tx, tenantId: string, orderId: string, from: OrderStatus | null, to: OrderStatus, userId: string | null, note?: string | null) {
  await tx.posOrderEvent.create({ data: { tenantId, orderId, fromStatus: from, toStatus: to, userId, note: note ?? null } });
}

/** Número correlativo por establecimiento, asignado en la MISMA sentencia que inserta la comanda (sin carreras). */
export async function insertOrder(tx: Tx, p: { id: string; tenantId: string; accountId: string; source: string; notes: string | null; key: string; userId: string | null }) {
  const now = new Date().toISOString();
  await tx.$executeRaw`INSERT INTO "PosOrder" ("id","tenantId","number","accountId","source","status","notes","idempotencyKey","createdById","createdAt","updatedAt")
    SELECT ${p.id}, ${p.tenantId}, COALESCE(MAX("number"), 0) + 1, ${p.accountId}, ${p.source}, 'RECEIVED', ${p.notes}, ${p.key}, ${p.userId}, ${now}, ${now} FROM "PosOrder" WHERE "tenantId" = ${p.tenantId}`;
  return tx.posOrder.findFirstOrThrow({ where: { id: p.id, tenantId: p.tenantId } });
}

/** Confirma una comanda recibida: carga sus ítems a la cuenta (descuenta inventario) y la deja CONFIRMED. Todo o nada. */
export async function confirmOrderTx(tx: Tx, p: { tenantId: string; userId: string; orderId: string }) {
  const order = await tx.posOrder.findFirst({ where: { id: p.orderId, tenantId: p.tenantId } });
  if (!order) throw new BillingError("Comanda no encontrada");
  if (order.status !== "RECEIVED") throw new BillingError("La comanda ya fue confirmada o cancelada");
  const { acc } = await loadOpenTab(tx, p.tenantId, order.accountId);
  const items = await tx.posOrderItem.findMany({ where: { tenantId: p.tenantId, orderId: order.id, accountLineId: null }, orderBy: { createdAt: "asc" } });
  const withOptions = items.length > 0 && (await tableExists("PosOrderItemOption", tx as never));
  for (const it of items) {
    // Plato armado en el configurador (V2-6): precio ya calculado por el servidor al recibir el pedido y consumo de las opciones elegidas
    const opts = withOptions ? await tx.posOrderItemOption.findMany({ where: { tenantId: p.tenantId, itemId: it.id } }) : [];
    const product = await tx.product.findFirst({ where: { id: it.productId, tenantId: p.tenantId }, select: { priceCents: true } });
    const consume = new Map<string, number>();
    for (const o of opts) if (!o.isRemoval && o.consumeProductId && o.consumeQty > 0) consume.set(o.consumeProductId, (consume.get(o.consumeProductId) ?? 0) + o.consumeQty);
    const configured = opts.length > 0 || (product && product.priceCents !== it.unitPriceCents) ? { unitPriceCents: it.unitPriceCents, consumptions: [...consume].map(([productId, quantity]) => ({ productId, quantity })) } : undefined;
    const line = await addLineTx(tx, { tenantId: p.tenantId, userId: p.userId, account: acc, input: { kind: "PRODUCT", productId: it.productId, quantity: it.quantity, idempotencyKey: `ord:${it.id}`, ...(configured ? { configured } : {}) } });
    const u = await tx.posOrderItem.updateMany({ where: { id: it.id, tenantId: p.tenantId, accountLineId: null }, data: { accountLineId: line.id } });
    if (u.count !== 1) throw new BillingError("La comanda cambió mientras se confirmaba");
  }
  const r = await tx.posOrder.updateMany({ where: { id: order.id, tenantId: p.tenantId, status: "RECEIVED" }, data: { status: "CONFIRMED", confirmedAt: new Date() } });
  if (r.count !== 1) throw new BillingError("La comanda ya fue confirmada o cancelada");
  await event(tx, p.tenantId, order.id, "RECEIVED", "CONFIRMED", p.userId);
}

export type CreateOrderInput = {
  tenantId: string; userId: string; items: NewItem[]; idempotencyKey: string; notes?: string | null;
  accountId?: string | null;
  service?: { kind: ServiceKind; tableId?: string | null; customerName?: string | null; guests?: number | null };
  /** false = queda RECIBIDA (por ejemplo un pedido que llega por QR) hasta que el personal la confirme */
  confirm?: boolean; source?: "POS" | "QR";
  /**
   * «Cargar a cuenta» (V2-16): la comanda va a la cocina y sus ítems quedan en la cuenta de un menor con sesión abierta o de un evento, en la MISMA transacción (si algo falla no
   * queda nada a medias). No se genera ninguna venta: el consumo se cobra una sola vez, con la salida o el cierre del evento. Solo para pedidos nuevos (para llevar o mostrador).
   */
  chargeTo?: ChargeTarget;
};

/**
 * Registra una comanda. Sobre una cuenta existente (`accountId`), sobre la cuenta abierta de una mesa (`service.tableId`; si la mesa tiene varias cuentas hay que elegir una)
 * o abriendo una cuenta nueva (para llevar / mostrador / mesa libre). Idempotente por clave: un doble envío no duplica la comanda ni el descuento de inventario.
 */
export async function createOrder(i: CreateOrderInput): Promise<{ orderId: string; number: number; accountId: string; duplicate: boolean; chargedTo: string | null }> {
  await needPos();
  const key = i.idempotencyKey.trim();
  if (key.length < 8 || key.length > 80) throw new BillingError("Clave de operación inválida");
  if (!Array.isArray(i.items) || i.items.length === 0) throw new BillingError("Agrega al menos un producto a la comanda");
  if (i.items.length > MAX_ITEMS) throw new BillingError(`Máximo ${MAX_ITEMS} productos por comanda`);
  for (const it of i.items) {
    if (!it.productId || !Number.isSafeInteger(it.quantity) || it.quantity < 1 || it.quantity > 1000) throw new BillingError("Cantidad inválida (1 a 1000)");
    if (it.configured && (!Number.isSafeInteger(it.configured.unitPriceCents) || it.configured.unitPriceCents < 0 || it.configured.options.length > 60)) throw new BillingError("El plato armado no es válido: vuelve a armarlo");
  }
  const notes = validateNote(i.notes, 200);
  if (i.chargeTo && (i.accountId || i.service?.kind === "TABLE")) throw new BillingError("«Cargar a cuenta» solo aplica a pedidos para llevar o de mostrador; una mesa o cuenta existente se pasa desde su cuenta");
  if (i.chargeTo && i.confirm === false) throw new BillingError("Un pedido por confirmar no se puede cargar a una cuenta");
  try {
    return await transact(async (tx) => {
      const dup = await tx.posOrder.findFirst({ where: { tenantId: i.tenantId, idempotencyKey: key } });
      if (dup) return { orderId: dup.id, number: dup.number, accountId: dup.accountId, duplicate: true, chargedTo: null };
      let accountId = i.accountId ?? null;
      if (accountId) await loadOpenTab(tx, i.tenantId, accountId);
      else {
        const svc = i.service ?? { kind: "COUNTER" as ServiceKind };
        if (svc.kind === "TABLE") {
          if (!svc.tableId) throw new BillingError("Elige la mesa");
          const infos = await tx.tabInfo.findMany({ where: { tenantId: i.tenantId, tableId: svc.tableId }, select: { accountId: true } });
          const open = infos.length ? await tx.account.findMany({ where: { tenantId: i.tenantId, id: { in: infos.map((x) => x.accountId) }, status: "OPEN", kind: "GROUP" }, select: { id: true } }) : [];
          if (open.length > 1) throw new BillingError("La mesa tiene varias cuentas abiertas: elige a cuál va la comanda");
          accountId = open[0]?.id ?? (await openTabTx(tx, { tenantId: i.tenantId, userId: i.userId, kind: "TABLE", tableId: svc.tableId, customerName: svc.customerName, guests: svc.guests })).accountId;
        } else accountId = (await openTabTx(tx, { tenantId: i.tenantId, userId: i.userId, kind: svc.kind, customerName: svc.customerName, guests: svc.guests })).accountId;
      }
      // productos del establecimiento y vendibles (la cuenta lo vuelve a comprobar al confirmar, junto con el stock)
      const prods = await tx.product.findMany({ where: { tenantId: i.tenantId, id: { in: i.items.map((x) => x.productId) }, isActive: true } });
      const byId = new Map(prods.map((p) => [p.id, p]));
      for (const it of i.items) if (!byId.has(it.productId)) throw new BillingError("Producto no válido");
      const order = await insertOrder(tx, { id: randomUUID(), tenantId: i.tenantId, accountId, source: i.source ?? "POS", notes, key, userId: i.userId });
      await event(tx, i.tenantId, order.id, null, "RECEIVED", i.userId);
      const lines = i.items.map((it) => { const p = byId.get(it.productId)!; const id = randomUUID(); return { id, cfg: it.configured, data: { id, tenantId: i.tenantId, orderId: order.id, productId: p.id, description: p.name.slice(0, 160), quantity: it.quantity, unitPriceCents: it.configured ? it.configured.unitPriceCents : p.priceCents, notes: it.configured ? composeItemNote(it.configured.summary, it.notes) : validateNote(it.notes) } }; });
      await tx.posOrderItem.createMany({ data: lines.map((l) => l.data) });
      const optionRows = lines.flatMap((l) => (l.cfg?.options ?? []).map((o) => ({ tenantId: i.tenantId, itemId: l.id, optionId: o.optionId, groupName: o.groupName, name: o.name, quantity: o.quantity, priceCents: o.priceCents, isRemoval: o.isRemoval, placement: o.placement, consumeProductId: o.consumeProductId, consumeQty: o.consumeQty })));
      if (optionRows.length > 0) {
        if (!(await tableExists("PosOrderItemOption", tx as never))) throw new BillingError("Falta aplicar la migración 0031: los platos armados aún no están disponibles");
        await tx.posOrderItemOption.createMany({ data: optionRows });
      }
      if (i.confirm !== false) await confirmOrderTx(tx, { tenantId: i.tenantId, userId: i.userId, orderId: order.id });
      const moved = i.chargeTo ? await chargeTabToTx(tx, { tenantId: i.tenantId, userId: i.userId, accountId: accountId!, target: i.chargeTo }) : null;
      // la cocina ve a quién va el pedido («Mostrador · → Mateo»): el origen queda en la propia comanda aunque la cuenta de pedido ya se haya cerrado
      if (moved) await tx.tabInfo.updateMany({ where: { tenantId: i.tenantId, accountId: accountId! }, data: { customerName: `→ ${moved.label}`.slice(0, 60) } });
      return { orderId: order.id, number: order.number, accountId: moved?.destId ?? accountId!, duplicate: false, chargedTo: moved?.label ?? null };
    });
  } catch (e) {
    if (isUnique(e)) {          // otra solicitud con la misma clave ganó la carrera
      const dup = await db.posOrder.findFirst({ where: { tenantId: i.tenantId, idempotencyKey: key } });
      if (dup) return { orderId: dup.id, number: dup.number, accountId: dup.accountId, duplicate: true, chargedTo: null };
    }
    throw e;
  }
}

/** Avanza una comanda al SIGUIENTE estado del flujo (recibida → confirmada → en preparación → lista → entregada). */
export async function advanceOrder(i: { tenantId: string; userId: string; orderId: string; expect?: OrderStatus }) {
  await needPos();
  return transact(async (tx) => {
    const o = await tx.posOrder.findFirst({ where: { id: i.orderId, tenantId: i.tenantId } });
    if (!o) throw new BillingError("Comanda no encontrada");
    const from = o.status as OrderStatus;
    if (i.expect && i.expect !== from) throw new BillingError(`La comanda ya está «${ORDER_LABEL[from]}»: actualiza la pantalla`);
    const to = NEXT[from];
    if (!to || !canTransition(from, to)) throw new BillingError(`Una comanda «${ORDER_LABEL[from]}» ya no avanza`);
    if (from === "RECEIVED") { await confirmOrderTx(tx, { tenantId: i.tenantId, userId: i.userId, orderId: o.id }); return { status: "CONFIRMED" as OrderStatus }; }
    const stamp = STAMP[to]!;
    const r = await tx.posOrder.updateMany({ where: { id: o.id, tenantId: i.tenantId, status: from }, data: { status: to, [stamp]: new Date() } });
    if (r.count !== 1) throw new BillingError("Otra persona ya cambió el estado de esta comanda: actualiza la pantalla");
    await event(tx, i.tenantId, o.id, from, to, i.userId);
    return { status: to };
  });
}

/**
 * Despacha (V2-17): lleva una comanda ya aceptada (confirmada, en preparación o lista) a ENTREGADA en un solo toque. Registra cada paso que faltaba
 * con su hora (el historial, la cocina y los reportes siguen completos) y cada paso está condicionado al anterior: dos personas no despachan dos veces.
 */
export async function dispatchOrder(i: { tenantId: string; userId: string; orderId: string }) {
  await needPos();
  return transact(async (tx) => {
    const o = await tx.posOrder.findFirst({ where: { id: i.orderId, tenantId: i.tenantId } });
    if (!o) throw new BillingError("Comanda no encontrada");
    let from = o.status as OrderStatus;
    if (from === "RECEIVED") throw new BillingError("Primero confirma el pedido QR");
    if (!canDispatch(from)) throw new BillingError(`Una comanda «${ORDER_LABEL[from]}» ya no se despacha`);
    const now = new Date();
    for (const to of dispatchSteps(from)) {
      const r = await tx.posOrder.updateMany({ where: { id: o.id, tenantId: i.tenantId, status: from }, data: { status: to, [STAMP[to]!]: now } });
      if (r.count !== 1) throw new BillingError("Otra persona ya despachó esta comanda: actualiza la pantalla");
      await event(tx, i.tenantId, o.id, from, to, i.userId, "Despachado desde la cola");
      from = to;
    }
    return { number: o.number, status: from };
  });
}

/** Devuelve las líneas vigentes de una comanda y comprueba que su cuenta siga abierta (si ya se cobró, se corrige con una devolución). */
async function activeLines(tx: Tx, tenantId: string, orderId: string) {
  const items = await tx.posOrderItem.findMany({ where: { tenantId, orderId, accountLineId: { not: null } } });
  const lines = items.length ? await tx.accountLine.findMany({ where: { tenantId, id: { in: items.map((x) => x.accountLineId!) }, voidedAt: null } }) : [];
  const accounts = lines.length ? await tx.account.findMany({ where: { tenantId, id: { in: [...new Set(lines.map((l) => l.accountId))] } } }) : [];
  if (accounts.some((a) => a.status !== "OPEN")) throw new BillingError("La cuenta de esta comanda ya se cobró: corrige con una devolución desde Caja");
  return { items, lines };
}

/**
 * Cancela una comanda con motivo. Devuelve al inventario lo descontado (anulando sus cargos). Si ya estaba en preparación o lista exige la AUTORIZACIÓN de un
 * administrador (`canAuthorize`); una comanda entregada no se cancela (se corrige con una devolución).
 */
export async function cancelOrder(i: { tenantId: string; userId: string; orderId: string; reason: unknown; canAuthorize: boolean }) {
  await needPos();
  const why = validateReason(i.reason);
  if (!why.ok) throw new BillingError(why.error);
  const r = await transact(async (tx) => {
    const o = await tx.posOrder.findFirst({ where: { id: i.orderId, tenantId: i.tenantId } });
    if (!o) throw new BillingError("Comanda no encontrada");
    const from = o.status as OrderStatus;
    if (isFinal(from)) throw new BillingError(from === "DELIVERED" ? "La comanda ya fue entregada: corrige con una devolución desde Caja" : "La comanda ya estaba cancelada");
    if (cancelNeedsAuthorization(from) && !i.canAuthorize) throw new BillingError("La comanda ya está en preparación: la cancelación necesita la autorización de un administrador");
    const { lines } = await activeLines(tx, i.tenantId, o.id);
    for (const l of lines) await voidLineTx(tx, { tenantId: i.tenantId, userId: i.userId, lineId: l.id, reason: `Comanda #${o.number} cancelada: ${why.reason}`.slice(0, 120) });
    const u = await tx.posOrder.updateMany({ where: { id: o.id, tenantId: i.tenantId, status: from }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: i.userId, cancelReason: why.reason, authorizedById: cancelNeedsAuthorization(from) ? i.userId : null } });
    if (u.count !== 1) throw new BillingError("Otra persona ya cambió el estado de esta comanda: actualiza la pantalla");
    await event(tx, i.tenantId, o.id, from, "CANCELLED", i.userId, why.reason);
    return { number: o.number, from };
  });
  await audit({ tenantId: i.tenantId, actorId: i.userId, action: "order.cancel", entity: "PosOrder", entityId: i.orderId, metadata: { number: r.number, from: r.from, authorized: cancelNeedsAuthorization(r.from) } });
}

/** Anula UN ítem de una comanda (devuelve su inventario). Si era el último vigente, la comanda se cancela. Misma regla de autorización que cancelar. */
export async function cancelOrderItem(i: { tenantId: string; userId: string; itemId: string; reason: unknown; canAuthorize: boolean }) {
  await needPos();
  const why = validateReason(i.reason);
  if (!why.ok) throw new BillingError(why.error);
  return transact(async (tx) => {
    const it = await tx.posOrderItem.findFirst({ where: { id: i.itemId, tenantId: i.tenantId } });
    if (!it) throw new BillingError("Ítem no encontrado");
    const o = await tx.posOrder.findFirstOrThrow({ where: { id: it.orderId, tenantId: i.tenantId } });
    const from = o.status as OrderStatus;
    if (isFinal(from)) throw new BillingError("La comanda ya no admite cambios");
    if (cancelNeedsAuthorization(from) && !i.canAuthorize) throw new BillingError("La comanda ya está en preparación: anular un ítem necesita la autorización de un administrador");
    if (!it.accountLineId) throw new BillingError("La comanda aún no está confirmada: cancélala completa");
    await voidLineTx(tx, { tenantId: i.tenantId, userId: i.userId, lineId: it.accountLineId, reason: `Ítem de la comanda #${o.number}: ${why.reason}`.slice(0, 120) });
    const left = await tx.posOrderItem.findMany({ where: { tenantId: i.tenantId, orderId: o.id, accountLineId: { not: null } }, select: { accountLineId: true } });
    const live = left.length ? await tx.accountLine.count({ where: { tenantId: i.tenantId, id: { in: left.map((x) => x.accountLineId!) }, voidedAt: null } }) : 0;
    await event(tx, i.tenantId, o.id, from, from, i.userId, `Ítem anulado: ${it.description} ×${it.quantity} — ${why.reason}`.slice(0, 200));
    if (live === 0) {
      const u = await tx.posOrder.updateMany({ where: { id: o.id, tenantId: i.tenantId, status: from }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: i.userId, cancelReason: "Todos los ítems anulados", authorizedById: cancelNeedsAuthorization(from) ? i.userId : null } });
      if (u.count === 1) await event(tx, i.tenantId, o.id, from, "CANCELLED", i.userId, "Todos los ítems anulados");
    }
    return { orderId: o.id, cancelled: live === 0 };
  });
}

// ---------- Pantalla de cocina ----------
/** Lo elegido en cada plato armado, en texto corto para cocina y comanda: lo quitado primero («Sin …»), luego cantidades y mitades. Vacío si la 0031 no está aplicada. */
export async function optionTexts(tenantId: string, itemIds: string[]): Promise<(itemId: string) => { text: string; isRemoval: boolean }[]> {
  const opts = itemIds.length && (await tableExists("PosOrderItemOption")) ? await db.posOrderItemOption.findMany({ where: { tenantId, itemId: { in: itemIds } } }) : [];
  return (itemId) => opts.filter((o) => o.itemId === itemId).sort((a, b) => Number(b.isRemoval) - Number(a.isRemoval)).map((o) => ({ text: `${o.name}${!o.isRemoval && o.quantity > 1 ? ` ×${o.quantity}` : ""}${o.placement ? ` (${o.placement === "LEFT" ? "mitad izq." : "mitad der."})` : ""}`, isRemoval: o.isRemoval }));
}
/** Nota que cocina debe leer: la del plato tal cual, o —si es un plato armado— solo la nota libre del mozo (el resumen ya sale en la lista de opciones). */
export const kitchenNote = (notes: string | null, hasOptions: boolean) => (hasOptions ? freeNoteOf(notes) : notes);
export type KitchenCard = {
  id: string; number: number; status: OrderStatus; source: string; createdAt: Date; sinceAt: Date; waitMin: number; notes: string | null;
  place: string; serviceKind: ServiceKind | null;
  /** Nombre de la cuenta (niño o evento) a la que se cargó el pedido con «Cargar a cuenta»; null si es un pedido de mesa, para llevar o de mostrador que se cobra aparte */
  chargedTo?: string | null;
  items: { id: string; description: string; quantity: number; notes: string | null; options: { text: string; isRemoval: boolean }[] }[];
};
export const KITCHEN_STATUSES: OrderStatus[] = ["RECEIVED", "CONFIRMED", "PREPARING", "READY"];

/** Comandas activas para cocina (las canceladas y entregadas no aparecen). Los ítems anulados no se muestran. */
export async function kitchenBoard(tenantId: string, now = new Date()): Promise<KitchenCard[]> {
  if (!(await posReady())) return [];
  const orders = await db.posOrder.findMany({ where: { tenantId, status: { in: KITCHEN_STATUSES } }, orderBy: { createdAt: "asc" }, take: 120 });
  if (orders.length === 0) return [];
  const [items, infos] = await Promise.all([
    db.posOrderItem.findMany({ where: { tenantId, orderId: { in: orders.map((o) => o.id) } }, orderBy: { createdAt: "asc" } }),
    db.tabInfo.findMany({ where: { tenantId, accountId: { in: [...new Set(orders.map((o) => o.accountId))] } } }),
  ]);
  const optsOf = await optionTexts(tenantId, items.map((x) => x.id));
  const lineIds = items.map((x) => x.accountLineId).filter((x): x is string => !!x);
  const voided = new Set((lineIds.length ? await db.accountLine.findMany({ where: { tenantId, id: { in: lineIds }, voidedAt: { not: null } }, select: { id: true } }) : []).map((l) => l.id));
  const tableIds = [...new Set(infos.map((x) => x.tableId).filter((x): x is string => !!x))];
  const tables = tableIds.length ? await db.diningTable.findMany({ where: { tenantId, id: { in: tableIds } }, select: { id: true, name: true } }) : [];
  return orders.map((o) => {
    const info = infos.find((x) => x.accountId === o.accountId);
    const table = info?.tableId ? tables.find((t) => t.id === info.tableId) : null;
    const kind = (info?.serviceKind ?? null) as ServiceKind | null;
    // Un pedido de la carta QR sin mesa se recoge en el local: «Para llevar» (la tarjeta lleva además la insignia «QR» y el nombre del cliente)
    const place = kind === "TABLE" ? `Mesa ${table?.name ?? "?"}` : kind === "TAKEAWAY" ? "Para llevar" : kind === "COUNTER" ? "Mostrador" : kind === "QR" ? "Para llevar" : "—";
    const since = o.status === "RECEIVED" ? o.createdAt : (o.status === "CONFIRMED" ? o.confirmedAt : o.status === "PREPARING" ? o.preparingAt : o.readyAt) ?? o.createdAt;
    const who = info?.customerName ? ` · ${info.customerName}` : "";
    return { id: o.id, number: o.number, status: o.status as OrderStatus, source: o.source, createdAt: o.createdAt, sinceAt: since, waitMin: waitMinutes(o.createdAt, now), notes: o.notes,
      place: place + who, serviceKind: kind, chargedTo: info?.customerName?.startsWith("→") ? info.customerName.slice(1).trim() : null, items: items.filter((x) => x.orderId === o.id && !(x.accountLineId && voided.has(x.accountLineId))).map((x) => ({ id: x.id, description: x.description, quantity: x.quantity, notes: x.notes, options: optsOf(x.id) })) };
  });
}

export async function orderForPrint(tenantId: string, orderId: string) {
  if (!(await posReady())) return null;
  const o = await db.posOrder.findFirst({ where: { id: orderId, tenantId } });
  if (!o) return null;
  const board = (await kitchenBoard(tenantId)).find((c) => c.id === orderId);
  if (board) return { tenant: await db.tenant.findFirst({ where: { id: tenantId }, select: { name: true } }), card: board };
  const items = await db.posOrderItem.findMany({ where: { tenantId, orderId } });
  const optsOfPrint = await optionTexts(tenantId, items.map((x) => x.id));
  const info = await db.tabInfo.findFirst({ where: { tenantId, accountId: o.accountId } });
  const table = info?.tableId ? await db.diningTable.findFirst({ where: { id: info.tableId, tenantId } }) : null;
  return { tenant: await db.tenant.findFirst({ where: { id: tenantId }, select: { name: true } }), card: { id: o.id, number: o.number, status: o.status as OrderStatus, source: o.source, createdAt: o.createdAt, sinceAt: o.createdAt, waitMin: 0, notes: o.notes,
    place: table ? `Mesa ${table.name}` : info?.serviceKind === "TAKEAWAY" ? "Para llevar" : "Mostrador", serviceKind: (info?.serviceKind ?? null) as ServiceKind | null, items: items.map((x) => ({ id: x.id, description: x.description, quantity: x.quantity, notes: x.notes, options: optsOfPrint(x.id) })) } satisfies KitchenCard };
}

/** Productos que se pueden pedir ahora (disponibles y con stock o ingredientes), con su categoría, para el armador de comandas. */
export async function orderProducts(tenantId: string) {
  const rows = await sellableProducts(tenantId);
  return rows
    .filter((r) => (r.stockMode === "RECIPE" ? (r.makeable ?? 0) > 0 : r.stock > 0))
    .map((r) => ({ id: r.id, name: r.name, priceCents: r.priceCents, category: r.categoryName, categorySort: r.categorySort, stock: r.stockMode === "RECIPE" ? null : r.stock, makeable: r.stockMode === "RECIPE" ? r.makeable ?? 0 : null }));
}

/** Cola simplificada (V2-17): las comandas activas en 2 listas, con la cuenta a la que pertenecen (abierta o ya cobrada) y su total, para cobrar o cargar en 1 toque. */
export type QueueCard = KitchenCard & { lane: QueueLane; accountId: string; tableId: string | null; accountLabel: string; accountOpen: boolean; accountTotalCents: number; orderTotalCents: number };
export async function orderQueue(tenantId: string, now = new Date()): Promise<QueueCard[]> {
  const cards = await kitchenBoard(tenantId, now);
  if (cards.length === 0) return [];
  const orders = await db.posOrder.findMany({ where: { tenantId, id: { in: cards.map((c) => c.id) } }, select: { id: true, accountId: true } });
  const accIds = [...new Set(orders.map((o) => o.accountId))];
  const [accounts, lines, items, infos] = await Promise.all([
    db.account.findMany({ where: { tenantId, id: { in: accIds } }, select: { id: true, label: true, status: true } }),
    db.accountLine.findMany({ where: { tenantId, accountId: { in: accIds }, voidedAt: null } }),
    db.posOrderItem.findMany({ where: { tenantId, orderId: { in: cards.map((c) => c.id) } }, select: { id: true, orderId: true, quantity: true, unitPriceCents: true } }),
    db.tabInfo.findMany({ where: { tenantId, accountId: { in: accIds } }, select: { accountId: true, tableId: true } }),
  ]);
  return cards.flatMap((c) => {
    const lane = laneOf(c.status);
    const accountId = orders.find((o) => o.id === c.id)?.accountId;
    const acc = accounts.find((a) => a.id === accountId);
    if (!lane || !acc) return [];
    const shown = new Set(c.items.map((x) => x.id));        // los ítems anulados no cuentan
    const orderTotalCents = items.filter((x) => x.orderId === c.id && shown.has(x.id)).reduce((n, x) => n + x.unitPriceCents * x.quantity, 0);
    return [{ ...c, lane, accountId: acc.id, tableId: infos.find((x) => x.accountId === acc.id)?.tableId ?? null, accountLabel: acc.label, accountOpen: acc.status === "OPEN", accountTotalCents: chargedCents(lines.filter((l) => l.accountId === acc.id)), orderTotalCents }];
  });
}
