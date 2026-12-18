import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { isPermission, type PermissionOverride } from "./permissions";

/** V2-8: sin la migración 0033 no hay excepciones y cada usuario tiene exactamente los permisos de su rol (comportamiento anterior). */
export const userPermissionsReady = () => tableExists("UserPermission");

/** Excepciones vigentes de un usuario. Lo desconocido (un permiso que ya no existe) se descarta. */
export async function loadOverrides(tenantId: string | null, userId: string): Promise<PermissionOverride[]> {
  if (!tenantId || !(await userPermissionsReady())) return [];
  const rows = await db.userPermission.findMany({ where: { tenantId, userId }, select: { permission: true, effect: true } });
  return rows.filter((r) => isPermission(r.permission) && (r.effect === "GRANT" || r.effect === "DENY")).map((r) => ({ permission: r.permission, effect: r.effect as "GRANT" | "DENY" }));
}

/** Excepciones de varios usuarios de un establecimiento en una sola consulta (p. ej. quién puede atender WhatsApp). */
export async function loadOverridesMany(tenantId: string, userIds: string[]): Promise<Map<string, PermissionOverride[]>> {
  const out = new Map<string, PermissionOverride[]>();
  if (userIds.length === 0 || !(await userPermissionsReady())) return out;
  const rows = await db.userPermission.findMany({ where: { tenantId, userId: { in: userIds } }, select: { userId: true, permission: true, effect: true } });
  for (const r of rows) {
    if (!isPermission(r.permission) || (r.effect !== "GRANT" && r.effect !== "DENY")) continue;
    out.set(r.userId, [...(out.get(r.userId) ?? []), { permission: r.permission, effect: r.effect }]);
  }
  return out;
}
