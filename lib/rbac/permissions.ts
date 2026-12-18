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

export const hasPermission = (role: Role, perm: Permission) => ROLE_PERMISSIONS[role].has(perm);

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
  "pos:use": "POS", "pos:manage": "POS", "pos:authorize": "POS", "kitchen:use": "POS", "menu:manage": "POS",
  "memberships:sell": "MEMBERSHIPS", "memberships:manage": "MEMBERSHIPS",
  "workshops:manage": "WORKSHOPS", "workshops:enroll": "WORKSHOPS", "workshops:run": "WORKSHOPS",
};
/** Permisos del núcleo: no dependen de ningún módulo (lista explícita para que una prueba detecte permisos nuevos sin clasificar). */
export const CORE_PERMISSIONS: Permission[] = ["dashboard:view", "incidents:view", "families:read", "families:write", "cash:use", "cash:authorize", "settings:manage", "settings:limited"];

/** ¿El rol tiene el permiso Y el establecimiento tiene el módulo que lo habilita? (usar en pantallas y rutas; la autorización real es la del servidor) */
export const tenantCan = (role: Role, modules: unknown, perm: Permission) => hasPermission(role, perm) && (!PERMISSION_MODULE[perm] || tenantHasModule(modules, PERMISSION_MODULE[perm]!));
