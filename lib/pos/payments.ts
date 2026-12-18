import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { audit } from "@/lib/audit";
import { BillingError } from "@/lib/billing/errors";
import type { Tx } from "@/lib/billing/service";
import { DEFAULT_METHODS, validateMethod, type PaymentMethodDef } from "./payments-pure";

/** Métodos de pago configurables (migración 0028). Sin ella (o sin configurar) rigen los de siempre más Yape y Plin por separado. */
export const posReady = (q?: unknown) => tableExists("PosOrder", q as never);
export const paymentsReady = (q?: unknown) => tableExists("PaymentMethodConfig", q as never);

type Reader = { paymentMethodConfig: Tx["paymentMethodConfig"] };
export async function listMethods(tenantId: string, opts: { includeInactive?: boolean; q?: Reader } = {}): Promise<PaymentMethodDef[]> {
  const q = opts.q ?? db;
  if (!(await paymentsReady(opts.q))) return DEFAULT_METHODS;
  const rows = await q.paymentMethodConfig.findMany({ where: { tenantId, ...(opts.includeInactive ? {} : { isActive: true }) }, orderBy: [{ sortOrder: "asc" }, { code: "asc" }] });
  if (rows.length === 0 && !opts.includeInactive) {
    // nada configurado → lo de siempre; pero si TODO se desactivó a propósito no se vuelve a lo de siempre (se avisa al guardar)
    const any = await q.paymentMethodConfig.count({ where: { tenantId } });
    if (any === 0) return DEFAULT_METHODS;
  }
  if (rows.length === 0 && opts.includeInactive) return DEFAULT_METHODS;
  return rows.map((r) => ({ code: r.code, label: r.label, base: r.base as PaymentMethodDef["base"], requiresReference: r.requiresReference, isActive: r.isActive, sortOrder: r.sortOrder }));
}

/** Crea o edita un método. La primera vez que se configura algo, los métodos por defecto pasan a ser filas propias (para poder editarlos). */
export async function saveMethod(tenantId: string, userId: string, i: { code: string; label: string; base: string; requiresReference: boolean; isActive: boolean }) {
  if (!(await paymentsReady())) throw new BillingError("Falta aplicar la migración 0028 en la base de datos: los métodos de pago configurables aún no están disponibles");
  const v = validateMethod(i);
  if (!v.ok) throw new BillingError(v.error);
  await db.$transaction(async (tx) => {
    if ((await tx.paymentMethodConfig.count({ where: { tenantId } })) === 0) {
      await tx.paymentMethodConfig.createMany({ data: DEFAULT_METHODS.map((m) => ({ tenantId, code: m.code, label: m.label, base: m.base, requiresReference: m.requiresReference, isActive: true, sortOrder: m.sortOrder })) });
    }
    const found = await tx.paymentMethodConfig.findFirst({ where: { tenantId, code: v.code } });
    if (found) {
      await tx.paymentMethodConfig.update({ where: { id: found.id }, data: { label: v.label, base: v.base, requiresReference: i.requiresReference, isActive: i.isActive } });
    } else {
      const max = await tx.paymentMethodConfig.aggregate({ where: { tenantId }, _max: { sortOrder: true } });
      await tx.paymentMethodConfig.create({ data: { tenantId, code: v.code, label: v.label, base: v.base, requiresReference: i.requiresReference, isActive: i.isActive, sortOrder: (max._max.sortOrder ?? 0) + 1 } });
    }
    if ((await tx.paymentMethodConfig.count({ where: { tenantId, isActive: true } })) === 0) throw new BillingError("Debe quedar al menos un método de pago activo");
  });
  await audit({ tenantId, actorId: userId, action: "payment_method.save", entity: "PaymentMethodConfig", entityId: v.code, metadata: { code: v.code, base: v.base, active: i.isActive } });
}
