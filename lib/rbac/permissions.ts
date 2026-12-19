// Lógica pura (sin acceso a BD) para poder probarla.
import type { ModuleKey } from "@/lib/plans/modules";
import { tenantHasModule } from "@/lib/plans/modules";

export type Role = "SUPERADMIN" | "OWNER" | "ADMIN" | "RECEPTION" | "TEACHER";

export type Permission =
  | "dashboard:view"
  | "families:read" | "families:write"
  | "cash:use"
  | "reservations:read" | "reservations:write" | "refunds:manage"
  | "playground:use" | "playground:extend" | "capacity:override"
  | "teacherboard:use"
  | "whatsapp:use" | "whatsapp:configure"
  | "automations:manage"
  | "incidents:view"
  | "settings:manage" | "settings:limited"
  | "users:manage"
  | "inventory:manage"
  | "daycare:manage"
  | "daycare:attendance"
  | "coupons:view"
  | "coupons:manage"
  | "marketing:manage"
  | "loyalty:configure"
  | "expenses:record"
  | "expenses:manage"
  | "reports:view"
  | "sunat:issue" | "sunat:manage"
  | "pos:use" | "pos:manage" | "pos:authorize" | "kitchen:use" | "menu:manage"
  | "memberships:sell" | "memberships:manage"
  | "workshops:manage" | "workshops:enroll" | "workshops:run"
  | "cash:authorize";

const R = (...p: Permission[]) => new Set<Permission>(p);

// SUPERADMIN opera en un contexto separado: no hereda permisos de tenant.
export const ROLE_PERMISSIONS: Record<Role, Set<Permission>> = {
  SUPERADMIN: R(),
  OWNER: R("dashboard:view", "incidents:view", "families:read", "families:write", "cash:use", "reservations:read", "reservations:write", "refunds:manage",
    "playground:use", "playground:extend", "capacity:override", "teacherboard:use", "whatsapp:use", "whatsapp:configure", "automations:manage", "settings:manage", "settings:limited", "users:manage", "inventory:manage", "daycare:manage", "daycare:attendance", "coupons:view", "coupons:manage", "marketing:manage", "loyalty:configure", "expenses:record", "expenses:manage", "reports:view", "sunat:issue", "sunat:manage",
    "pos:use", "pos:manage", "pos:authorize", "kitchen:use", "menu:manage", "cash:authorize", "memberships:sell", "memberships:manage", "workshops:manage", "workshops:enroll", "workshops:run"),
  ADMIN: R("dashboard:view", "incidents:view", "families:read", "families:write", "cash:use", "reservations:read", "reservations:write", "refunds:manage",
    "playground:use", "playground:extend", "capacity:override", "teacherboard:use", "whatsapp:use", "settings:limited", "inventory:manage", "daycare:manage", "daycare:attendance", "coupons:view", "coupons:manage", "marketing:manage", "loyalty:configure", "expenses:record", "expenses:manage", "reports:view", "sunat:issue", "sunat:manage",
    "pos:use", "pos:manage", "pos:authorize", "kitchen:use", "menu:manage", "cash:authorize", "memberships:sell", "memberships:manage", "workshops:manage", "workshops:enroll", "workshops:run"),
  RECEPTION: R("dashboard:view", "incidents:view", "families:read", "families:write", "cash:use", "reservations:read", "reservations:write",
    "playground:use", "playground:extend", "whatsapp:use", "daycare:manage", "daycare:attendance", "coupons:view", "expenses:record", "sunat:issue", "pos:use", "kitchen:use", "memberships:sell", "workshops:enroll", "workshops:run"),
  TEACHER: R("dashboard:view", "incidents:view", "families:read", "reservations:read", "teacherboard:use", "playground:use", "daycare:attendance", "workshops:run"),
};

/**
 * V2-8 — Excepciones de permiso por usuario. Sobre lo que da el rol: DENY quita un permiso y GRANT añade uno. Reglas (en código, no en la base):
 * el OWNER no tiene excepciones, SUPERADMIN tampoco, y estos permisos NO se pueden conceder a nadie porque son de administración del establecimiento.
 */
export type PermissionOverride = { permission: string; effect: "GRANT" | "DENY" };
export const NEVER_GRANTABLE: readonly Permission[] = ["users:manage", "settings:manage"];
export const OVERRIDE_EXEMPT_ROLES: readonly Role[] = ["SUPERADMIN", "OWNER"];
export const ALL_PERMISSIONS: readonly Permission[] = [...new Set(Object.values(ROLE_PERMISSIONS).flatMap((s) => [...s]))].sort() as Permission[];
export const isPermission = (p: string): p is Permission => (ALL_PERMISSIONS as readonly string[]).includes(p);

/** ¿Es válida esta excepción para este rol? (permiso conocido; sin excepciones para OWNER/SUPERADMIN; sin conceder permisos de administración) */
export function overrideProblem(role: Role, o: PermissionOverride): string | null {
  if (OVERRIDE_EXEMPT_ROLES.includes(role)) return "El propietario conserva todos sus permisos; no admite excepciones";
  if (!isPermission(o.permission)) return "Permiso desconocido";
  if (o.effect === "GRANT" && NEVER_GRANTABLE.includes(o.permission)) return "Ese permiso solo lo tiene el propietario y no se puede conceder";
  if (o.effect === "GRANT" && ROLE_PERMISSIONS[role].has(o.permission)) return "El rol ya incluye ese permiso";
  if (o.effect === "DENY" && !ROLE_PERMISSIONS[role].has(o.permission)) return "El rol no incluye ese permiso: no hay nada que quitar";
  return null;
}

/** Permisos efectivos: los del rol, más las concesiones y menos las restricciones válidas (una excepción inválida se ignora: nunca da más acceso por error). */
export function effectivePermissions(role: Role, overrides: readonly PermissionOverride[] = []): Set<Permission> {
  const set = new Set(ROLE_PERMISSIONS[role]);
  for (const o of overrides) {
    if (overrideProblem(role, o) !== null) continue;
    if (o.effect === "GRANT") set.add(o.permission as Permission); else set.delete(o.permission as Permission);
  }
  return set;
}

export const hasPermission = (role: Role, perm: Permission, overrides?: readonly PermissionOverride[]) => (overrides?.length ? effectivePermissions(role, overrides) : ROLE_PERMISSIONS[role]).has(perm);

/**
 * Módulo que habilita cada permiso (Fase 3). Un permiso sin módulo pertenece al NÚCLEO (siempre activo): dashboard, familias, caja y ajustes
 * propios. `requirePermission` exige este módulo en el servidor, así que toda página, acción o ruta que ya autoriza por permiso queda
 * bloqueada con 403 cuando el establecimiento no tiene el módulo, además de hacerlo el rol.
 */
export const PERMISSION_MODULE: Partial<Record<Permission, ModuleKey>> = {
  "reservations:read": "RESERVATIONS", "reservations:write": "RESERVATIONS", "refunds:manage": "RESERVATIONS",
  "playground:use": "PLAYGROUND", "playground:extend": "PLAYGROUND", "capacity:override": "PLAYGROUND",
  "teacherboard:use": "TEACHER_BOARD",
  "whatsapp:use": "WHATSAPP", "whatsapp:configure": "WHATSAPP",
  "automations:manage": "AUTOMATIONS",
  "users:manage": "STAFF",
  "inventory:manage": "INVENTORY",
  "daycare:manage": "DAYCARE", "daycare:attendance": "DAYCARE",
  "coupons:view": "MARKETING", "coupons:manage": "MARKETING", "marketing:manage": "MARKETING", "loyalty:configure": "MARKETING",
  "expenses:record": "EXPENSES", "expenses:manage": "EXPENSES",
  "reports:view": "REPORTS",
  "sunat:issue": "SUNAT", "sunat:manage": "SUNAT",
  "pos:use": "POS", "pos:manage": "POS", "pos:authorize": "POS", "kitchen:use": "KITCHEN", "menu:manage": "MENU",
  "memberships:sell": "MEMBERSHIPS", "memberships:manage": "MEMBERSHIPS",
  "workshops:manage": "WORKSHOPS", "workshops:enroll": "WORKSHOPS", "workshops:run": "WORKSHOPS",
};
/** Permisos del núcleo: no dependen de ningún módulo (lista explícita para que una prueba detecte permisos nuevos sin clasificar). */
export const CORE_PERMISSIONS: Permission[] = ["dashboard:view", "incidents:view", "families:read", "families:write", "cash:use", "cash:authorize", "settings:manage", "settings:limited"];

/** ¿El rol tiene el permiso Y el establecimiento tiene el módulo que lo habilita? (usar en pantallas y rutas; la autorización real es la del servidor) */
export const tenantCan = (role: Role, modules: unknown, perm: Permission, overrides?: readonly PermissionOverride[]) => hasPermission(role, perm, overrides) && (!PERMISSION_MODULE[perm] || tenantHasModule(modules, PERMISSION_MODULE[perm]!));
