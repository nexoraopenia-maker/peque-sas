import "server-only";
import { db } from "@/lib/db";
import { BillingError, retryBusy, type Tx } from "@/lib/billing/service";
import { isModuleKey, moduleSet, storedModules, diffModules, explainChange, moduleLabel, type ModuleKey } from "@/lib/plans/modules";
import { matchTemplate } from "@/lib/plans/templates";
import { assertSuperAdmin } from "./service";

/**
 * Módulos por cliente (Fase 3). Reglas:
 *  - Solo un SuperAdmin activo y global puede cambiarlos (se vuelve a verificar en la base, como en el resto del servicio).
 *  - Las dependencias («Mensualidades requiere Guardería», «Automatizaciones requiere WhatsApp») se validan SIEMPRE en el servidor.
 *  - Cada módulo activado o desactivado deja UNA fila de auditoría (`superadmin.module.enable|disable`) con quién, cuándo y de dónde vino el
 *    cambio (panel, plan, alta). El cambio rige desde la siguiente petición del cliente: la lista se lee en cada solicitud (no hay caché).
 *  - Desactivar un módulo NO borra datos: solo bloquea el acceso; al volver a activarlo todo sigue ahí.
 */
const TX = { maxWait: 10_000, timeout: 30_000 } as const;
export type ModuleSource = "panel" | "plan" | "alta" | "demo";

/** Fila de auditoría por módulo cambiado (se usa dentro de la transacción que cambia los módulos). */
export async function auditModuleChanges(tx: Pick<Tx, "auditLog">, i: { tenantId: string; actorId: string; before: Iterable<ModuleKey>; after: Iterable<ModuleKey>; source: ModuleSource }) {
  const { enabled, disabled } = diffModules(i.before, i.after);
  const template = matchTemplate(i.after);
  const rows = [...enabled.map((m) => ["superadmin.module.enable", m] as const), ...disabled.map((m) => ["superadmin.module.disable", m] as const)];
  if (rows.length === 0) return;
  await tx.auditLog.createMany({ data: rows.map(([action, module]) => ({ tenantId: i.tenantId, actorId: i.actorId, action, entity: "Tenant", entityId: i.tenantId, metadata: { module, label: moduleLabel(module), source: i.source, template } })) });
}

/** Cambia los módulos del cliente a `modules` (conjunto final deseado). Devuelve lo que se activó y lo que se desactivó. */
export async function setTenantModules(i: { actorId: string; tenantId: string; modules: unknown; source?: ModuleSource }): Promise<{ enabled: ModuleKey[]; disabled: ModuleKey[] }> {
  await assertSuperAdmin(i.actorId);
  if (!Array.isArray(i.modules)) throw new BillingError("Lista de módulos inválida");
  const unknown = i.modules.filter((m) => !isModuleKey(m));
  if (unknown.length) throw new BillingError("Hay módulos desconocidos en la solicitud");
  const after = new Set(i.modules as ModuleKey[]);
  return retryBusy(() => db.$transaction(async (tx: Tx) => {
    const t = await tx.tenant.findFirst({ where: { id: i.tenantId }, select: { id: true, modules: true } });
    if (!t) throw new BillingError("Establecimiento no encontrado");
    const before = moduleSet(t.modules);
    const errors = explainChange(before, after);
    if (errors.length) throw new BillingError(errors.join(" "));
    const diff = diffModules(before, after);
    if (diff.enabled.length === 0 && diff.disabled.length === 0) throw new BillingError("No hay cambios que guardar");
    await tx.tenant.updateMany({ where: { id: t.id }, data: { modules: storedModules(after) as never } });
    await auditModuleChanges(tx, { tenantId: t.id, actorId: i.actorId, before, after, source: i.source ?? "panel" });
    return diff;
  }, TX));
}

export type ModuleEvent = { at: Date; actor: string; action: "enable" | "disable"; module: string; label: string; source: string };

/** Historial de módulos de un cliente (más reciente primero): quién activó o desactivó qué y cuándo. */
export async function getModuleHistory(actorId: string, tenantId: string, limit = 60): Promise<ModuleEvent[]> {
  await assertSuperAdmin(actorId);
  const rows = await db.auditLog.findMany({ where: { tenantId, action: { in: ["superadmin.module.enable", "superadmin.module.disable"] } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit, select: { createdAt: true, action: true, actorId: true, metadata: true } });
  const actors = await db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))] } }, select: { id: true, name: true, email: true } });
  const who = new Map(actors.map((a) => [a.id, `${a.name} (${a.email})`]));
  return rows.map((r) => {
    const m = (r.metadata ?? {}) as { module?: string; label?: string; source?: string };
    return { at: r.createdAt, actor: (r.actorId && who.get(r.actorId)) || "—", action: r.action.endsWith("enable") ? "enable" : "disable", module: m.module ?? "?", label: m.label ?? m.module ?? "?", source: m.source ?? "panel" };
  });
}
