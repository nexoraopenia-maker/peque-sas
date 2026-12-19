import "server-only";
import { db } from "@/lib/db";
import { BillingError } from "@/lib/billing/service";

/** ¿Es una cuenta REAL? (no está en estado demo ni tiene un plan de demo). Las demos usan datos ficticios. */
export async function isRealAccount(tenantId: string): Promise<boolean> {
  const t = await db.tenant.findFirst({ where: { id: tenantId }, select: { status: true, plan: { select: { isDemo: true } } } });
  return !!t && t.status !== "DEMO" && !t.plan.isDemo;
}

/**
 * V2-16: lo fiscal es solo de cuentas reales. Una demo puede probar la facturación con el proveedor de prueba (MOCK), pero nunca enviar comprobantes
 * reales a SUNAT con datos ficticios. Se exige al guardar un proveedor real, al probar su conexión y al activar la emisión.
 */
export async function assertRealAccount(tenantId: string, what = "Esta función") {
  if (!(await isRealAccount(tenantId))) throw new BillingError(`${what} solo está disponible en cuentas reales: una demo usa datos ficticios. Usa el proveedor de prueba o convierte la demo en cuenta real.`);
}
