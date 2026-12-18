import "server-only";
import { db } from "@/lib/db";
import { auditChange } from "@/lib/audit";
import { transact } from "@/lib/billing/service";
import { BillingError } from "@/lib/billing/errors";
import { effectivePermissions, isPermission, overrideProblem, type PermissionOverride, type Role } from "./permissions";
import { loadOverrides, userPermissionsReady } from "./overrides";
import { PERMISSION_LABEL } from "./labels";

export const USER_PERMISSIONS_HINT = "Falta aplicar la migración 0033 en la base de datos: los permisos por usuario aún no están disponibles";
export type Desired = Record<string, "DEFAULT" | "GRANT" | "DENY">;
type Actor = { id: string; role: Role; permissionOverrides?: readonly PermissionOverride[] };
const EFFECT_LABEL = { GRANT: "Permitir", DENY: "Quitar" } as const;

export async function userPermissionState(tenantId: string, userId: string) {
  const user = await db.user.findFirst({ where: { id: userId, tenantId }, select: { id: true, name: true, email: true, role: true, isActive: true } });
  if (!user) return null;
  return { user: { ...user, role: user.role as Role }, overrides: await loadOverrides(tenantId, userId), ready: await userPermissionsReady() };
}

/**
 * Reemplaza TODAS las excepciones de permiso de un trabajador por las deseadas (DEFAULT = sin excepción, según su rol). Todo se valida en servidor:
 * establecimiento, que no sea uno mismo ni el propietario, permisos conocidos y concedibles, y que quien concede tenga él mismo ese permiso.
 * Queda auditado con el valor anterior y el nuevo de cada permiso.
 */
export async function setUserPermissions(i: { tenantId: string; actor: Actor; userId: string; desired: Desired }) {
  if (!(await userPermissionsReady())) throw new BillingError(USER_PERMISSIONS_HINT);
  const target = await db.user.findFirst({ where: { id: i.userId, tenantId: i.tenantId }, select: { id: true, role: true } });
  if (!target) throw new BillingError("Trabajador no encontrado");
  if (target.id === i.actor.id) throw new BillingError("No puedes cambiar tus propios permisos");
  const role = target.role as Role;
  const actorHas = effectivePermissions(i.actor.role, i.actor.permissionOverrides);
  const next: PermissionOverride[] = [];
  for (const [permission, effect] of Object.entries(i.desired)) {
    if (effect === "DEFAULT") continue;
    if (effect !== "GRANT" && effect !== "DENY") throw new BillingError("Valor de permiso inválido");
    if (!isPermission(permission)) throw new BillingError("Permiso desconocido");
    const problem = overrideProblem(role, { permission, effect });
    if (problem) throw new BillingError(`${PERMISSION_LABEL[permission]}: ${problem}`);
    if (effect === "GRANT" && !actorHas.has(permission)) throw new BillingError(`No puedes conceder «${PERMISSION_LABEL[permission]}» porque tú no lo tienes`);
    next.push({ permission, effect });
  }
  const before = await loadOverrides(i.tenantId, i.userId);
  const toMap = (list: PermissionOverride[]) => Object.fromEntries(list.map((o) => [o.permission, EFFECT_LABEL[o.effect]]));
  await transact(async (tx) => {
    await tx.userPermission.deleteMany({ where: { tenantId: i.tenantId, userId: i.userId, permission: { notIn: next.map((o) => o.permission) } } });
    for (const o of next) {
      await tx.userPermission.upsert({
        where: { tenantId_userId_permission: { tenantId: i.tenantId, userId: i.userId, permission: o.permission } },
        create: { tenantId: i.tenantId, userId: i.userId, permission: o.permission, effect: o.effect, createdById: i.actor.id },
        update: { effect: o.effect, createdById: i.actor.id },
      });
    }
  });
  const r = await auditChange({ tenantId: i.tenantId, actorId: i.actor.id, action: "user.permissions", entity: "User", entityId: i.userId, before: toMap(before), after: toMap(next) });
  return { changes: r.changes.length };
}
