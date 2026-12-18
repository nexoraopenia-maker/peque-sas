import "server-only";
import { db } from "@/lib/db";
import { impersonationAuditMeta } from "@/lib/auth/impersonation";
import { tableExists } from "@/lib/db/schema";
import { diffFields, type FieldChange } from "@/lib/audit-pure";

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
  const row = await db.auditLog.create({ select: { id: true }, data: { ...p, metadata: Object.keys(extra).length || p.metadata ? { ...(p.metadata ?? {}), ...extra } : undefined } });
  return row.id;
}

/**
 * V2-8: operación auditada CON el detalle de qué cambió (valor anterior y nuevo por campo). Los secretos y los datos de salud de menores se
 * enmascaran (ver `lib/audit-pure.ts`). Si no hay diferencias no se registra nada (a menos que `always`). Sin la migración 0033 registra solo el evento.
 */
export async function auditChange(p: {
  tenantId: string; actorId: string | null; action: string; entity: string; entityId?: string;
  before: Record<string, unknown> | null; after: Record<string, unknown> | null; always?: boolean; metadata?: Record<string, string | number | boolean | null>;
}): Promise<{ id: string | null; changes: FieldChange[] }> {
  const changes = diffFields(p.before, p.after);
  if (changes.length === 0 && !p.always) return { id: null, changes };
  const id = await audit({ tenantId: p.tenantId, actorId: p.actorId, action: p.action, entity: p.entity, entityId: p.entityId, metadata: { ...(p.metadata ?? {}), fields: changes.length } });
  if (changes.length > 0 && (await tableExists("AuditDiff"))) {
    await db.auditDiff.createMany({ data: changes.map((c) => ({ tenantId: p.tenantId, auditLogId: id, entity: p.entity, entityId: p.entityId ?? null, field: c.field, beforeValue: c.before, afterValue: c.after })) });
  }
  return { id, changes };
}
