"use server";
import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { requirePermission, requireModule, userCan } from "@/lib/rbac";
import { BillingError, closeCashSession, getOpenSession, openCashSession, posSale } from "@/lib/billing/service";
import { parsePosPayment } from "@/lib/pos/form";
import { chargeTabTo, settleTab } from "@/lib/pos/tabs";
import { cajaUrl, chargedMessage, settledMessage } from "@/lib/pos/caja-pure";
import { tableOpenCount, tabTable } from "@/lib/pos/caja";
import { voucherFromForm, toSale } from "@/lib/sunat/form";
import { issueAfterSale } from "@/lib/sunat/service";
import { parsePayment, promoFromForm } from "@/lib/billing/form";
import { parseSoles } from "@/lib/billing/money";
import { done } from "@/lib/utils/flow";
import { audit } from "@/lib/audit";
import { notifyCashAlert } from "@/lib/whatsapp/notify";

const BACK = "/cash-register";
const SUMMARY = "/cash-register?vista=resumen";   // V2-22: el cierre y el arqueo viven en «Resumen y cierre»

export async function openCashAction(form: FormData) {
  const { user, tenantId } = await requirePermission("cash:use");
  const cents = parseSoles(String(form.get("opening") ?? "0") || "0");
  if (cents === null) done(BACK, "Sencillo inválido");
  try {
    const s = await openCashSession(tenantId, user.id, cents);
    await audit({ tenantId, actorId: user.id, action: "cash.open", entity: "CashRegisterSession", entityId: s.id, metadata: { openingCents: cents } });
  } catch (e) {
    if (e instanceof BillingError) done(BACK, e.message);
    throw e;
  }
  revalidatePath(BACK);
  done(BACK);
}

export async function closeCashAction(form: FormData) {
  const { user, tenantId } = await requirePermission("cash:use");
  const declared = parseSoles(String(form.get("declared") ?? ""));
  if (declared === null) done(SUMMARY, "Indica el efectivo contado (S/, máx. 2 decimales)");
  try {
    const r = await closeCashSession(tenantId, user.id, declared);
    await audit({ tenantId, actorId: user.id, action: "cash.close", entity: "CashRegisterSession", entityId: r.sessionId, metadata: { differenceCents: r.differenceCents } });
    // Aviso al propietario si el descuadre supera S/ 5.00. El cierre ya está guardado: un fallo del aviso NUNCA lo deshace (queda registrado en el historial de WhatsApp)
    await notifyCashAlert({ tenantId, sessionId: r.sessionId, differenceCents: r.differenceCents, expectedCents: r.expectedCashCents, declaredCents: r.declaredCashCents }).catch(() => undefined);
  } catch (e) {
    if (e instanceof BillingError) done(SUMMARY, e.message);
    throw e;
  }
  revalidatePath(BACK);
  done(SUMMARY);
}

export async function posSaleAction(form: FormData) {
  await requireModule("INVENTORY");
  const { user, tenantId } = await requirePermission("cash:use");
  const pay = parsePayment(form);
  if ("error" in pay) done(BACK, pay.error);
  const quantity = Number(form.get("quantity"));
  let saleId: string;
  try {
    ({ saleId } = await posSale({
      tenantId, userId: user.id, pay, idempotencyKey: String(form.get("key") ?? ""),
      lines: [{ productId: String(form.get("productId") ?? ""), quantity }],
      promo: promoFromForm(form),
    }));
    await audit({ tenantId, actorId: user.id, action: "sale.pos", entity: "Sale", entityId: saleId });
  } catch (e) {
    if (e instanceof BillingError) done(BACK, e.message);
    throw e;
  }
  const warn = await issueAfterSale({ tenantId, userId: user.id, saleId, choice: voucherFromForm(form) });
  revalidatePath(BACK);
  toSale(saleId, warn);
}

// ---------- V2-22: cobrar mesas y pedidos desde Caja ----------
const idOf = (f: FormData, k: string) => String(f.get(k) ?? "").trim().slice(0, 64).replace(/[^\w-]/g, "");
const refresh = () => { revalidatePath(BACK); revalidatePath("/pos"); revalidatePath("/kitchen"); revalidatePath("/products"); revalidatePath("/playground/live"); };

/**
 * Cobra una cuenta de mesa o pedido desde Caja. Es el MISMO cobro que `settleTabAction` de Cafetería (`settleTab`: una sola venta por cuenta, cuenta y venta se cierran juntas
 * en una transacción, clave de operación): lo que cambia es adónde vuelve. Como el estado de la mesa se deriva de sus cuentas abiertas, al cerrarse la cuenta la mesa queda
 * «Disponible» (si no tiene otra cuenta abierta). La mesa se lee de la cuenta en el servidor, nunca del formulario.
 */
export async function settleFromCashAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("cash:use");
  if (!userCan(user, "pos:use")) forbidden();
  const accountId = idOf(form, "accountId");
  const ctx = await tabTable(tenantId, accountId);
  const back = cajaUrl(ctx?.tableId ? { mesa: ctx.tableId } : ctx ? { pedido: accountId } : {});
  const pay = parsePosPayment(form);
  if ("error" in pay) done(back, pay.error);
  if (!(await getOpenSession(tenantId))) done(back, "No hay un turno de caja abierto: abre el turno para cobrar");
  let saleId: string;
  try {
    ({ saleId } = await settleTab({ tenantId, userId: user.id, accountId, pay, idempotencyKey: String(form.get("key") ?? "").slice(0, 64) || randomUUID(), promo: promoFromForm(form) }));
  } catch (e) {
    if (e instanceof BillingError) done(back, e.message);   // p. ej. «Cuenta no encontrada o ya cerrada»: otro cajero la cobró antes (nunca se cobra dos veces)
    throw e;
  }
  await audit({ tenantId, actorId: user.id, action: "tab.settle", entity: "Account", entityId: accountId, metadata: { saleId, via: "cash-register" } });
  const warn = await issueAfterSale({ tenantId, userId: user.id, saleId, choice: voucherFromForm(form) });
  const table = ctx?.tableId ? await tableOpenCount(tenantId, ctx.tableId) : null;
  refresh();
  redirect(cajaUrl({ ok: settledMessage(ctx?.label ?? "Cuenta", table), venta: saleId, ...(warn ? { e: warn } : {}) }));
}

/** Pasa toda la cuenta de una mesa o pedido a la cuenta de un menor con sesión abierta (se cobra con su salida) o a un evento. La cuenta de mesa se cierra sin cobro: la mesa queda disponible. */
export async function chargeFromCashAction(form: FormData) {
  await requireModule("POS");
  const { user, tenantId } = await requirePermission("cash:use");
  if (!userCan(user, "pos:use")) forbidden();
  const accountId = idOf(form, "accountId");
  const ctx = await tabTable(tenantId, accountId);
  const back = cajaUrl(ctx?.tableId ? { mesa: ctx.tableId } : ctx ? { pedido: accountId } : {});
  const [type, target] = String(form.get("target") ?? "").slice(0, 90).split(":");
  if ((type !== "SESSION" && type !== "EVENT") || !target) done(back, "Elige la cuenta de destino");
  let r: { label: string; lines: number };
  try {
    r = await chargeTabTo(tenantId, user.id, accountId, { type, id: target.replace(/[^\w-]/g, "") });
  } catch (e) {
    if (e instanceof BillingError) done(back, e.message);
    throw e;
  }
  const table = ctx?.tableId ? await tableOpenCount(tenantId, ctx.tableId) : null;
  refresh();
  redirect(cajaUrl({ ok: chargedMessage(r.label, r.lines, table) }));
}
