"use server";
import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";
import { BillingError, getOpenSession } from "@/lib/billing/service";
import { parseSoles } from "@/lib/billing/money";
import { promoFromForm } from "@/lib/billing/form";
import { voucherFromForm, toSale } from "@/lib/sunat/form";
import { issueAfterSale } from "@/lib/sunat/service";
import { done, doneOk } from "@/lib/utils/flow";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { createOrder, advanceOrder, cancelOrder, cancelOrderItem, dispatchOrder } from "@/lib/pos/orders";
import { priceStaffItems } from "@/lib/menu/service";
import { chargeTabTo, chargeTabToTable, closeEmptyTab, mergeTabs, requestBill, settleTab, splitTab, transferTab } from "@/lib/pos/tabs";
import { moveTable, saveTable, setTableActive } from "@/lib/pos/tables";
import { placeNewTable, saveFloor, saveTableGeometry } from "@/lib/pos/floor";
import { paymentsReady, saveMethod } from "@/lib/pos/payments";
import { auditRefund, refundSale, registerCashMovement } from "@/lib/pos/drawer";
import { parsePosPayment } from "@/lib/pos/form";
import { isAreaKey } from "@/lib/pos/areas";
import { isOrderStatus, type ServiceKind } from "@/lib/pos/orders-pure";
import { previewCoupon, type CouponPreview } from "@/lib/pos/coupon-pure";
import { normalizeCouponCode } from "@/lib/marketing/pure";
import { tenantHasModule } from "@/lib/plans/modules";

const text = (f: FormData, k: string, max = 300) => String(f.get(k) ?? "").trim().slice(0, max);
const id = (f: FormData, k: string) => text(f, k, 64).replace(/[^\w-]/g, "");
const POS = "/pos", KITCHEN = "/kitchen", CASH = "/cash-register", CASH_SUMMARY = "/cash-register?vista=resumen";   // V2-22: ingresos y retiros viven en «Resumen y cierre»
const tabUrl = (accountId: string) => `${POS}/tab/${accountId}`;
/** Ruta de retorno del formulario: solo rutas internas (nunca «//otro-sitio» ni esquemas externos). */
const safeBack = (raw: string, fallback: string) => (/^\/(?!\/)[\w\-/.?=&%]*$/.test(raw) ? raw : fallback);

async function run<T>(back: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (e instanceof BillingError) done(back, e.message); throw e; }
}
const refresh = () => { revalidatePath(POS); revalidatePath(KITCHEN); revalidatePath("/products"); };

// ---------- Comandas ----------
/** Lee los ítems de la comanda (JSON del armador de pedidos): producto, cantidad, nota y, en un plato armado, lo elegido (ids y cantidades). El precio lo pone SIEMPRE el servidor. */
function itemsFromForm(f: FormData, back: string) {
  let rows: unknown;
  try { rows = JSON.parse(text(f, "items", 150_000) || "[]"); } catch { done(back, "El pedido no es válido: vuelve a armarlo"); }
  if (!Array.isArray(rows)) done(back, "El pedido no es válido: vuelve a armarlo");
  return rows.map((r: { productId?: unknown; quantity?: unknown; notes?: unknown; selections?: unknown }) => ({ productId: String(r?.productId ?? "").replace(/[^\w-]/g, "").slice(0, 64), quantity: Number(r?.quantity), notes: String(r?.notes ?? "").slice(0, 120) || null, ...(Array.isArray(r?.selections) ? { selections: r.selections } : {}) }));
}

export async function createOrderAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:use");
  const accountId = id(form, "accountId") || null, tableId = id(form, "tableId") || null;
  const kindRaw = text(form, "kind");
  const kind: ServiceKind = kindRaw === "TAKEAWAY" || kindRaw === "COUNTER" ? kindRaw : "TABLE";
  const back = accountId ? tabUrl(accountId) : tableId ? `${POS}?mesa=${tableId}` : POS;
  const raw = itemsFromForm(form, back);
  // «Cargar a cuenta» (1 toque): el valor es «SESSION:<id>» o «EVENT:<id>»; el destino se valida en el servidor contra el establecimiento y los módulos contratados
  const mode = text(form, "mode");
  const [ctype, cid] = text(form, "chargeTo", 90).split(":");
  if (mode === "CHARGE" && !((ctype === "SESSION" || ctype === "EVENT") && cid)) done(back, "Elige el niño o el evento al que se carga el pedido");
  const chargeTo = mode === "CHARGE" ? { type: ctype as "SESSION" | "EVENT", id: String(cid).replace(/[^\w-]/g, "") } : undefined;
  const r = await run(back, async () => createOrder({ tenantId, userId: user.id, accountId, ...(chargeTo ? { chargeTo } : {}), service: accountId ? undefined : { kind, tableId, customerName: text(form, "customer", 60) || null, guests: Number(form.get("guests")) || null }, items: await priceStaffItems(tenantId, raw), notes: text(form, "notes", 200) || null, idempotencyKey: text(form, "key", 80) || randomUUID() }));
  if (!r.duplicate) await audit({ tenantId, actorId: user.id, action: "order.create", entity: "PosOrder", entityId: r.orderId, metadata: { number: r.number, items: raw.length, configured: raw.filter((x) => x.selections !== undefined).length } });
  refresh();
  const msg = r.duplicate ? `Comanda #${r.number} ya registrada` : `Comanda #${r.number} enviada a cocina`;
  // V2-16: «Cargar a cuenta»: la comanda va a cocina y queda en la cuenta del niño o del evento (se cobra una sola vez con su salida o cierre); no pasa por el cobro
  if (r.chargedTo) { revalidatePath("/playground/accounts"); revalidatePath("/playground/live"); doneOk(POS, `Comanda #${r.number} enviada a cocina y cargada a la cuenta de ${r.chargedTo.replace(/^Evento · /, "")}: se cobra con su salida o el cierre`); }
  // Destino tras crear la comanda (orden de precedencia, V2-17 + V2-21): cupón → «Enviar a caja» / «Cobrar ahora» → vuelta a la cola → cuenta.
  // «Enviar a caja» NO cobra: solo abre la cuenta en el cobro; el cobro real es `settleTabAction` (una vez por cuenta). Se usa redirect() para que el mensaje quede ANTES del fragmento «#cobrar».
  const coupon = normalizeCouponCode(text(form, "coupon", 32));
  const toCashier = text(form, "to", 10) === "caja";
  if (toCashier) redirect(`${tabUrl(r.accountId)}?${coupon ? `cupon=${coupon}&` : ""}ok=${encodeURIComponent(msg)}#cobrar`);
  if (coupon) doneOk(`${tabUrl(r.accountId)}?cupon=${coupon}`, msg);   // con un «Cupón 5D» asociado, va directo a la cuenta con el cupón listo en el cobro
  doneOk(text(form, "back", 10) === POS ? POS : tabUrl(r.accountId), msg);   // desde la toma rápida vuelve a la cola
}

export async function advanceOrderAction(form: FormData) {
  const user = await requireModule("POS");
  if (!user.tenantId || !(userCan(user, "kitchen:use") || userCan(user, "pos:use"))) forbidden();      // cocina avanza sus comandas; caja y mozos también
  const tenantId = user.tenantId;
  const back = safeBack(text(form, "back", 200), KITCHEN);
  const expect = text(form, "expect", 20);
  const r = await run(back, () => advanceOrder({ tenantId, userId: user.id, orderId: id(form, "orderId"), expect: isOrderStatus(expect) ? expect : undefined }));
  refresh();
  doneOk(back, `Comanda: ${r.status === "CONFIRMED" ? "confirmada" : r.status === "PREPARING" ? "en preparación" : r.status === "READY" ? "lista" : "entregada"}`);
}

/** Despachar (V2-17): una comanda aceptada pasa a entregada en 1 toque (cocina o moza). */
export async function dispatchOrderAction(form: FormData) {
  const user = await requireModule("POS");
  if (!user.tenantId || !(userCan(user, "kitchen:use") || userCan(user, "pos:use"))) forbidden();
  const tenantId = user.tenantId;
  const back = safeBack(text(form, "back", 200), POS);
  const r = await run(back, () => dispatchOrder({ tenantId, userId: user.id, orderId: id(form, "orderId") }));
  refresh();
  doneOk(back, `Comanda #${r.number} despachada`);
}

/** «Cupón 5D»: vista previa de solo lectura (no consume usos). Requiere el módulo de marketing, igual que el cobro con cupón. */
export async function checkCouponAction(code: string, subtotalCents: number): Promise<CouponPreview> {
  const user = await requireModule("POS");
  const { tenantId } = await requirePermission("pos:use");
  if (!tenantHasModule(user.tenant?.modules, "MARKETING")) return { ok: false, error: "Los cupones requieren el módulo «Marketing y fidelización»" };
  const c = normalizeCouponCode(String(code ?? ""));
  if (!c) return { ok: false, error: "Escribe el código del cupón" };
  const row = await db.coupon.findFirst({ where: { tenantId, code: c } });
  const sub = Number.isSafeInteger(subtotalCents) && subtotalCents > 0 ? subtotalCents : 0;
  return previewCoupon(row ? { ...row, type: row.type as "PERCENTAGE" | "FIXED_CENTS" } : null, sub, new Date());
}

export async function cancelOrderAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:use");
  const back = safeBack(text(form, "back", 200), POS);
  const canAuthorize = userCan(user, "pos:authorize");
  await run(back, () => cancelOrder({ tenantId, userId: user.id, orderId: id(form, "orderId"), reason: text(form, "reason", 120), canAuthorize }));
  refresh();
  doneOk(back, "Comanda cancelada (el inventario volvió al stock)");
}

export async function cancelItemAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:use");
  const back = safeBack(text(form, "back", 200), POS);
  const canAuthorize = userCan(user, "pos:authorize");
  await run(back, () => cancelOrderItem({ tenantId, userId: user.id, itemId: id(form, "itemId"), reason: text(form, "reason", 120), canAuthorize }));
  refresh();
  doneOk(back, "Ítem anulado (el inventario volvió al stock)");
}

// ---------- Cuentas de mesa ----------
export async function requestBillAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:use");
  const accountId = id(form, "accountId");
  await run(tabUrl(accountId), () => requestBill(tenantId, user.id, accountId));
  refresh();
  doneOk(tabUrl(accountId), "Cuenta solicitada");
}

export async function transferTabAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:use");
  const accountId = id(form, "accountId");
  await run(tabUrl(accountId), () => transferTab(tenantId, user.id, accountId, id(form, "tableId")));
  refresh();
  doneOk(tabUrl(accountId), "Cuenta transferida a la otra mesa");
}

export async function splitTabAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:use");
  const accountId = id(form, "accountId");
  const lineIds = form.getAll("lineId").map((v) => String(v).replace(/[^\w-]/g, ""));
  const r = await run(tabUrl(accountId), () => splitTab(tenantId, user.id, accountId, lineIds));
  refresh();
  doneOk(tabUrl(r.accountId), `Cuenta dividida: «${r.label}» se cobra aparte`);
}

export async function mergeTabsAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:use");
  const into = id(form, "accountId");
  const r = await run(tabUrl(into), () => mergeTabs(tenantId, user.id, id(form, "fromId"), into));
  refresh();
  doneOk(tabUrl(into), `Cuentas unidas (${r.lines} cargos pasaron a esta cuenta)`);
}

export async function chargeTabToAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:use");
  const accountId = id(form, "accountId");
  const back = safeBack(text(form, "back", 200), tabUrl(accountId));
  const [type, target] = text(form, "target", 90).split(":");
  if ((type !== "SESSION" && type !== "EVENT" && type !== "TABLE") || !target) done(back, "Elige la cuenta de destino");
  if (type === "TABLE") {            // V2-17: a la cuenta de una mesa
    const t = await run(back, () => chargeTabToTable(tenantId, user.id, accountId, target.replace(/[^\w-]/g, "")));
    refresh();
    doneOk(POS, t.merged ? `Pedido cargado a ${t.label}: se cobra con esa cuenta` : `La cuenta pasó a ${t.label}`);
  }
  const r = await run(back, () => chargeTabTo(tenantId, user.id, accountId, { type, id: target.replace(/[^\w-]/g, "") }));
  refresh(); revalidatePath("/playground/live");
  doneOk(POS, `La cuenta pasó a ${r.label} (${r.lines} cargos); se cobra junto con ${type === "SESSION" ? "la salida del menor" : "el saldo del evento"}`);
}

export async function settleTabAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:use");
  const accountId = id(form, "accountId");
  const pay = parsePosPayment(form);
  if ("error" in pay) done(tabUrl(accountId), pay.error);
  if (!(await getOpenSession(tenantId))) done(tabUrl(accountId), "No hay un turno de caja abierto: abre el turno para cobrar");
  const { saleId } = await run(tabUrl(accountId), () => settleTab({ tenantId, userId: user.id, accountId, pay, idempotencyKey: text(form, "key", 64) || randomUUID(), promo: promoFromForm(form) }));
  await audit({ tenantId, actorId: user.id, action: "tab.settle", entity: "Account", entityId: accountId, metadata: { saleId } });
  const warn = await issueAfterSale({ tenantId, userId: user.id, saleId, choice: voucherFromForm(form) });
  refresh(); revalidatePath(CASH);
  toSale(saleId, warn);
}

export async function closeEmptyTabAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:use");
  const accountId = id(form, "accountId");
  await run(tabUrl(accountId), () => closeEmptyTab(tenantId, user.id, accountId));
  await audit({ tenantId, actorId: user.id, action: "tab.close.empty", entity: "Account", entityId: accountId });
  refresh();
  doneOk(POS, "Cuenta cerrada sin cobro");
}

// ---------- Mesas ----------
export async function saveTableAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:manage");
  const back = "/pos/tables";
  const tid = id(form, "tableId") || undefined;
  const newId = await run(back, () => saveTable(tenantId, user.id, { id: tid, name: form.get("name"), zone: form.get("zone"), capacity: form.get("capacity"), posX: form.get("posX"), posY: form.get("posY"), shape: form.get("shape") }));
  if (!tid && form.get("autoPlace") === "1") await run(back, () => placeNewTable(tenantId, user.id, newId));   // desde el plano: primer hueco libre
  refresh();
  doneOk(back, tid ? "Mesa actualizada" : "Mesa creada");
}

export async function moveTableAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:manage");
  await run("/pos/tables", () => moveTable(tenantId, user.id, id(form, "tableId"), Number(form.get("posX")), Number(form.get("posY"))));
  refresh();
  doneOk("/pos/tables", "Mesa reubicada");
}

export async function toggleTableAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:manage");
  const active = text(form, "active") === "1";
  await run("/pos/tables", () => setTableActive(tenantId, user.id, id(form, "tableId"), active));
  refresh();
  doneOk("/pos/tables", active ? "Mesa activada" : "Mesa desactivada");
}

// ---------- Caja: ingresos, retiros y devoluciones ----------
export async function cashMovementAction(form: FormData) {
  const { user, tenantId } = await requirePermission("cash:authorize");
  const cents = parseSoles(text(form, "amount"));
  if (cents === null) done(CASH_SUMMARY, "Importe inválido (máx. 2 decimales)");
  const type = text(form, "type") === "DEPOSIT" ? "DEPOSIT" : "WITHDRAWAL";
  await run(CASH_SUMMARY, () => registerCashMovement({ tenantId, userId: user.id, authorizedById: user.id, type, amountCents: cents, reason: text(form, "reason", 120), idempotencyKey: text(form, "key", 64) || randomUUID() }));
  revalidatePath(CASH);
  doneOk(CASH_SUMMARY, type === "DEPOSIT" ? "Ingreso de efectivo registrado" : "Retiro de efectivo registrado");
}

export async function refundSaleAction(form: FormData) {
  const { user, tenantId } = await requirePermission("cash:authorize");
  const saleId = id(form, "saleId"), back = `${CASH}/sales/${saleId}`;
  const cents = parseSoles(text(form, "amount"));
  if (cents === null) done(back, "Importe inválido (máx. 2 decimales)");
  const area = text(form, "area");
  const r = await run(back, () => refundSale({ tenantId, userId: user.id, authorizedById: user.id, saleId, methodCode: text(form, "method", 24), amountCents: cents, areaKey: isAreaKey(area) ? area : null, reason: text(form, "reason", 120), idempotencyKey: text(form, "key", 64) || randomUUID() }));
  if (!r.duplicate) await auditRefund(tenantId, user.id, r.id, saleId, cents, user.id);
  revalidatePath(CASH); revalidatePath(back);
  doneOk(back, "Devolución registrada");
}

// ---------- Configuración ----------
export async function savePaymentMethodAction(form: FormData) {
  const { user, tenantId } = await requirePermission("settings:manage");
  const back = "/settings/payments";
  await run(back, () => saveMethod(tenantId, user.id, { code: text(form, "code", 24), label: text(form, "label", 30), base: text(form, "base", 20), requiresReference: form.get("requiresReference") === "on", isActive: form.get("isActive") === "on" }));
  revalidatePath(back);
  doneOk(back, "Método de pago guardado");
}

export async function saveProductAreaAction(form: FormData) {
  await requireModule("INVENTORY");
  const { user, tenantId } = await requirePermission("inventory:manage");
  const back = "/settings/payments";
  const productId = id(form, "productId"), area = text(form, "area");
  if (!isAreaKey(area)) done(back, "Área no válida");
  if (!(await paymentsReady())) done(back, "Falta aplicar la migración 0028 en la base de datos");
  const p = await db.product.findFirst({ where: { id: productId, tenantId }, select: { id: true } });
  if (!p) done(back, "Producto no encontrado");
  await db.productArea.upsert({ where: { tenantId_productId: { tenantId, productId } }, create: { tenantId, productId, areaKey: area }, update: { areaKey: area } });
  await audit({ tenantId, actorId: user.id, action: "product.area", entity: "Product", entityId: productId, metadata: { area } });
  revalidatePath(back);
  doneOk(back, "Área del producto guardada");
}

// ---------- Plano del salón (V2-12) ----------
/** Estado de las acciones del plano: no redirigen, para que el plano muestre «Guardando… / Guardado» sin recargar. */
export type FloorState = { ok: true; message: string } | { ok: false; error: string } | undefined;
const floorFail = (e: unknown): FloorState => { if (e instanceof BillingError) return { ok: false, error: e.message }; throw e; };

/** Arrastrar, rotar o redimensionar una mesa en el plano. */
export async function saveTableGeometryAction(tableId: string, g: { xCm: number; yCm: number; widthCm: number; depthCm: number; rotation: number }): Promise<FloorState> {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:manage");
  try { await saveTableGeometry(tenantId, user.id, String(tableId).replace(/[^\w-]/g, "").slice(0, 64), g); }
  catch (e) { return floorFail(e); }
  // sin revalidar: el plano ya tiene el estado en el cliente y las páginas son dinámicas. Revalidar aquí traía un estado intermedio del servidor que
  // pisaba los movimientos siguientes (teclado o arrastres rápidos)
  return { ok: true, message: "Guardado" };
}

/** Datos de la mesa desde el panel del plano: nombre, zona, capacidad, forma, medidas y rotación. */
export async function saveTablePanelAction(_prev: FloorState, form: FormData): Promise<FloorState> {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:manage");
  const tid = id(form, "tableId");
  try {
    const t = await db.diningTable.findFirst({ where: { id: tid, tenantId }, select: { posX: true, posY: true } });
    if (!t) return { ok: false, error: "Mesa no encontrada" };
    await saveTable(tenantId, user.id, { id: tid, name: form.get("name"), zone: form.get("zone"), capacity: form.get("capacity"), posX: t.posX, posY: t.posY, shape: form.get("shape") });
    await saveTableGeometry(tenantId, user.id, tid, { xCm: form.get("xCm"), yCm: form.get("yCm"), widthCm: form.get("widthCm"), depthCm: form.get("depthCm"), rotation: form.get("rotation") });
  } catch (e) { return floorFail(e); }
  revalidatePath("/pos/tables"); revalidatePath(POS);
  return { ok: true, message: "Mesa guardada" };
}

export async function saveFloorAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("pos:manage");
  await run("/pos/tables", () => saveFloor(tenantId, user.id, { widthCm: Math.round(Number(text(form, "widthM").replace(",", ".")) * 100), depthCm: Math.round(Number(text(form, "depthM").replace(",", ".")) * 100), gridCm: text(form, "gridCm") }));
  revalidatePath("/pos/tables");
  doneOk("/pos/tables", "Medidas del salón guardadas");
}
