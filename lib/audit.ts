import "server-only";
import { db } from "@/lib/db";
import { impersonationAuditMeta } from "@/lib/auth/impersonation";

/**
 * Registra operaciones sensibles. No incluir datos personales de menores en metadata.
 * Durante una sesión de soporte (impersonación) agrega el id de la sesión y quién impersonaba: el actor sigue siendo el usuario cuya vista se
 * usa, pero queda explícito que fue el SuperAdmin quien operó (fuera de una petición web no agrega nada).
 */
export async function audit(p: {
  tenantId: string | null;
  actorId: string | null;
  action: string;
  entity?: string;
  entityId?: string;
  metadata?: Record<string, string | number | boolean | null>;
}) {
  const extra = await impersonationAuditMeta();
  await db.auditLog.create({ data: { ...p, metadata: Object.keys(extra).length || p.metadata ? { ...(p.metadata ?? {}), ...extra } : undefined } });
}
