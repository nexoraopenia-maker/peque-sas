"use server";
import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { requireModule, requirePermission } from "@/lib/rbac";
import { tenantHasModule } from "@/lib/plans/modules";
import { BillingError, addSessionExtra, closeEmptyAccount, getOpenSession, settleStandaloneAccount } from "@/lib/billing/service";
import { addLineToAccount } from "@/lib/accounts/board";
import { addEventLine, addStandaloneLine, closeEventAccount, closeEventAccountAndCharge, openStandaloneAccount, voidAccountLine } from "@/lib/accounts/service";
import { parsePayment, promoFromForm } from "@/lib/billing/form";
import { parseSoles } from "@/lib/billing/money";
import { voucherFromForm, toSale } from "@/lib/sunat/form";
import { issueAfterSale } from "@/lib/sunat/service";
import { done, doneOk } from "@/lib/utils/flow";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { LineInput } from "@/lib/accounts/tx";

const text = (f: FormData, k: string, max = 300) => String(f.get(k) ?? "").trim().slice(0, max);
const id = (f: FormData, k: string) => text(f, k, 64).replace(/[^\w-]/g, "");
const ACCOUNTS = "/playground/accounts";
const LIVE = "/playground/live";
const event = (rid: string) => `/reservations/${rid}`;

async function run<T>(back: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (e instanceof BillingError) done(back, e.message); throw e; }
}

/** Arma el cargo desde el formulario: producto del inventario (módulo Inventario) o cargo libre. */
function lineFromForm(f: FormData, modules: unknown, back: string, allowIncluded: boolean): LineInput {
  const included = allowIncluded && f.get("included") === "on";
  const key = text(f, "key", 64) || undefined;
  if (text(f, "mode") === "extra") {
    const cents = parseSoles(text(f, "amount") || "0");
    if (cents === null) done(back, "Importe inválido (máx. 2 decimales)");
    return { kind: "EXTRA", description: text(f, "description", 160), unitPriceCents: cents, quantity: Number(f.get("quantity") || 1), included, idempotencyKey: key };
  }
  if (!tenantHasModule(modules, "INVENTORY")) done(back, "El módulo de inventario no está contratado: usa un cargo libre");
  return { kind: "PRODUCT", productId: id(f, "productId"), quantity: Number(f.get("quantity") || 1), included, idempotencyKey: key };
}

// ---------- Cuentas de apoderado o grupo ----------
export async function openAccountAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("cash:use");
  const kind = text(form, "kind") === "GROUP" ? "GROUP" : "GUARDIAN";
  // El apoderado se identifica por DNI o teléfono (como en cupones y puntos): el id nunca viene del navegador
  const lookup = text(form, "guardian", 20).replace(/\D/g, "");
  let guardianId: string | null = null, label = text(form, "label", 120);
  if (lookup) {
    const g = await db.guardian.findFirst({ where: { tenantId, OR: [{ dni: lookup }, { phoneDigits: lookup }] }, select: { id: true, fullName: true } });
    if (!g) done(ACCOUNTS, "No se encontró un apoderado con ese DNI o teléfono");
    guardianId = g.id; if (!label) label = g.fullName;
  }
  if (kind === "GUARDIAN" && !guardianId) done(ACCOUNTS, "Indica el DNI o teléfono del apoderado, o abre una cuenta de grupo");
  const accountId = await run(ACCOUNTS, () => openStandaloneAccount({ tenantId, userId: user.id, kind, label, guardianId }));
  await audit({ tenantId, actorId: user.id, action: "account.open", entity: "Account", entityId: accountId, metadata: { kind } });
  revalidatePath(ACCOUNTS);
  doneOk(ACCOUNTS, "Cuenta abierta");
}

export async function addAccountLineAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  const input = lineFromForm(form, user.tenant?.modules, ACCOUNTS, false);
  const r = await run(ACCOUNTS, () => addStandaloneLine({ tenantId, userId: user.id, accountId: id(form, "accountId"), input }));
  if (!r.duplicate) await audit({ tenantId, actorId: user.id, action: "account.line.add", entity: "AccountLine", entityId: r.id, metadata: { kind: input.kind } });
  revalidatePath(ACCOUNTS);
  done(ACCOUNTS);
}

/**
 * «Cargar consumo» desde el tablero de cuentas: producto del inventario o cargo libre, a la cuenta de un niño en la ludoteca, de un apoderado, de un grupo o de un evento. El tipo
 * de cuenta lo decide el servidor (nunca el navegador) y de él dependen el módulo y el permiso que se exigen.
 */
export async function chargeAccountAction(form: FormData) {
  const accountId = text(form, "accountId", 80).replace(/[^\w:-]/g, ""), back = text(form, "back", 80) === "caja" ? "/cash-register" : ACCOUNTS;
  const { user, tenantId } = await requirePermission("playground:use");
  const acc = accountId.startsWith("session:") ? { kind: "SESSION" } : await db.account.findFirst({ where: { id: accountId, tenantId }, select: { id: true, kind: true } });
  if (!acc) done(back, "Cuenta no encontrada");
  if (acc.kind === "EVENT") { await requireModule("RESERVATIONS"); await requirePermission("reservations:write"); } else await requireModule("PLAYGROUND");
  const input = lineFromForm(form, user.tenant?.modules, back, false);
  const r = await run(back, () => addLineToAccount({ tenantId, userId: user.id, accountId, input }));
  if (!r.duplicate) await audit({ tenantId, actorId: user.id, action: "account.line.add", entity: "AccountLine", entityId: r.id, metadata: { kind: input.kind, account: r.kind } });
  revalidatePath(ACCOUNTS); revalidatePath(LIVE); revalidatePath("/cash-register"); revalidatePath("/products");
  doneOk(back, "Consumo cargado a la cuenta");
}

export async function settleAccountAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("cash:use");
  const back = text(form, "back", 80) === "caja" ? "/cash-register" : ACCOUNTS;
  const pay = parsePayment(form);
  if ("error" in pay) done(back, pay.error);
  if (!(await getOpenSession(tenantId))) done(back, "No hay un turno de caja abierto: abre el turno para cobrar");
  const accountId = id(form, "accountId");
  const { saleId } = await run(back, () => settleStandaloneAccount({ tenantId, userId: user.id, accountId, pay, idempotencyKey: text(form, "key", 64) || randomUUID(), promo: promoFromForm(form) }));
  await audit({ tenantId, actorId: user.id, action: "account.settle", entity: "Account", entityId: accountId, metadata: { saleId } });
  const warn = await issueAfterSale({ tenantId, userId: user.id, saleId, choice: voucherFromForm(form) });
  revalidatePath(ACCOUNTS); revalidatePath("/cash-register"); revalidatePath("/products");
  toSale(saleId, warn);
}

export async function closeEmptyAccountAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("cash:use");
  const accountId = id(form, "accountId");
  await run(ACCOUNTS, () => closeEmptyAccount({ tenantId, userId: user.id, accountId }));
  await audit({ tenantId, actorId: user.id, action: "account.close.empty", entity: "Account", entityId: accountId });
  revalidatePath(ACCOUNTS);
  doneOk(ACCOUNTS, "Cuenta cerrada sin cobro");
}

// ---------- Anular un cargo (cualquier cuenta abierta) ----------
export async function voidAccountLineAction(form: FormData) {
  const ctx = text(form, "ctx", 10), rid = id(form, "reservationId");
  if (ctx === "event") await requireModule("RESERVATIONS"); else await requireModule("PLAYGROUND");     // la cuenta de un evento pertenece al módulo de reservas; las demás, a ludoteca
  const { user, tenantId } = await requirePermission("cash:use");
  const back = ctx === "live" ? LIVE : ctx === "event" && rid ? event(rid) : ACCOUNTS;
  const lineId = id(form, "lineId");
  await run(back, () => voidAccountLine({ tenantId, userId: user.id, lineId, reason: text(form, "reason", 120) }));
  await audit({ tenantId, actorId: user.id, action: "account.line.void", entity: "AccountLine", entityId: lineId });
  revalidatePath(back); revalidatePath("/products");
  doneOk(back, "Cargo anulado (el stock volvió al inventario)");
}

// ---------- Cuenta de una sesión de ludoteca ----------
export async function addSessionExtraAction(form: FormData) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  const cents = parseSoles(text(form, "amount") || "0");
  if (cents === null) done(LIVE, "Importe inválido (máx. 2 decimales)");
  const r = await run(LIVE, () => addSessionExtra({ tenantId, userId: user.id, sessionId: id(form, "sessionId"), description: text(form, "description", 160), unitPriceCents: cents, quantity: Number(form.get("quantity") || 1), idempotencyKey: text(form, "key", 64) || undefined }));
  if (!r.duplicate) await audit({ tenantId, actorId: user.id, action: "account.line.add", entity: "AccountLine", entityId: r.id, metadata: { kind: "EXTRA", session: true } });
  revalidatePath(LIVE);
  done(LIVE);
}

// ---------- Cuenta maestra de un evento / cumpleaños ----------
export async function addEventLineAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("reservations:write");
  const rid = id(form, "reservationId"), back = event(rid);
  const input = lineFromForm(form, user.tenant?.modules, back, true);
  const r = await run(back, () => addEventLine({ tenantId, userId: user.id, reservationId: rid, input }));
  if (!r.duplicate) await audit({ tenantId, actorId: user.id, action: "account.line.add", entity: "AccountLine", entityId: r.id, metadata: { kind: input.kind, included: input.included === true, reservationId: rid } });
  revalidatePath(back); revalidatePath("/products");
  doneOk(back, input.included ? "Registrado como incluido en el paquete" : "Consumo cargado a la cuenta del evento");
}

/** Cierra la cuenta del evento y consolida los consumos en la reserva; con «cobrar saldo» cobra además todo lo pendiente en un solo pago. */
export async function closeEventAccountAction(form: FormData) {
  await requireModule("RESERVATIONS");
  const { user, tenantId } = await requirePermission("cash:use");
  const rid = id(form, "reservationId"), back = event(rid);
  if (form.get("charge") === "on") {
    const pay = parsePayment(form);
    if ("error" in pay) done(back, pay.error);
    if (!(await getOpenSession(tenantId))) done(back, "No hay un turno de caja abierto: abre el turno para cobrar");
    const r = await run(back, () => closeEventAccountAndCharge({ tenantId, userId: user.id, reservationId: rid, pay, idempotencyKey: text(form, "key", 64) || randomUUID() }));
    await audit({ tenantId, actorId: user.id, action: "account.event.close", entity: "Reservation", entityId: rid, metadata: { chargedCents: r.chargedCents, paidCents: r.paidCents } });
    revalidatePath(back); revalidatePath("/reservations"); revalidatePath("/cash-register");
    if (r.saleId) {
      const warn = await issueAfterSale({ tenantId, userId: user.id, saleId: r.saleId, choice: voucherFromForm(form) });
      toSale(r.saleId, warn);
    }
    doneOk(back, "Cuenta cerrada: no había saldo por cobrar");
  }
  const r = await run(back, () => closeEventAccount({ tenantId, userId: user.id, reservationId: rid }));
  await audit({ tenantId, actorId: user.id, action: "account.event.close", entity: "Reservation", entityId: rid, metadata: { chargedCents: r.chargedCents } });
  revalidatePath(back); revalidatePath("/reservations");
  doneOk(back, "Cuenta cerrada y consolidada en la reserva. El saldo ya incluye los consumos.");
}
