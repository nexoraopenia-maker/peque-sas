import "server-only";
import { cache } from "react";
import { forbidden, redirect } from "next/navigation";
import { db } from "@/lib/db";
import { readSession } from "@/lib/auth/session";
import { ensureSchemaFlags } from "@/lib/db/schema";
import { IMPERSONATION_DENIED_PERMISSIONS, readImpersonation, requestInfo, logImpersonationRequest } from "@/lib/auth/impersonation";
import { tenantHasModule, type ModuleKey } from "@/lib/plans/modules";
import { featureEnabled, type Feature } from "@/lib/plans/pure";
import { tenantCan, type Permission, type PermissionOverride, type Role } from "./permissions";
import { loadOverrides } from "./overrides";

export class ForbiddenError extends Error {
  constructor(msg = "No autorizado") { super(msg); }
}

/**
 * Usuario autenticado; valida usuario activo, sessionVersion y tenant activo.
 * `allowBilling`: un establecimiento suspendido POR IMPAGO (suspensionSource = BILLING) sigue siendo visible para su propietario,
 * pero solo la pantalla /billing lo pide así; todo lo demás recibe null (acceso bloqueado hasta pagar).
 */
const load = cache(async (allowBilling: boolean) => {
  await ensureSchemaFlags();          // si la base va por detrás del código (módulos sin migrar), se degrada en lugar de romper
  const s = await readSession();
  if (!s) return null;
  // Sesión de soporte (impersonación, Fase 4): el SuperAdmin ve y opera como el usuario elegido, con límites. La cookie de su propia sesión
  // sigue siendo la base (readImpersonation la verifica viva); aquí solo se cambia a quién se carga.
  const imp = await readImpersonation();
  if (imp) {
    const req = await requestInfo();
    const write = req.method !== "GET" && req.method !== "HEAD";
    if (!req.prefetch) await logImpersonationRequest(imp, write ? (imp.mode === "READONLY" ? "BLOCKED" : "ACTION") : "VIEW", req.path);
    if (write && imp.mode === "READONLY") forbidden();      // modo solo lectura: ninguna escritura, ninguna acción
  }
  const user = await db.user.findUnique({ where: { id: imp ? imp.targetUserId : s.uid }, include: { tenant: { include: { plan: true } } } });
  if (!user || !user.isActive) return null;
  if (imp ? user.tenantId !== imp.tenantId || user.role === "SUPERADMIN" : user.sessionVersion !== s.sv) return null;
  if (user.role !== "SUPERADMIN" && user.tenant?.status === "SUSPENDED" && !(allowBilling && user.tenant.suspensionSource === "BILLING")) return null;
  // Demo vencida: se bloquea el acceso (los datos se conservan)
  if (user.role !== "SUPERADMIN" && user.tenant?.status === "DEMO" && user.tenant.demoExpiresAt && user.tenant.demoExpiresAt < new Date()) return null;
  // V2-8: excepciones de permiso de este usuario (se leen en cada petición: un cambio del propietario rige de inmediato)
  return { ...user, permissionOverrides: await loadOverrides(user.tenantId, user.id) };
});

export const getCurrentUser = () => load(false);
/** Sesión de soporte (impersonación) vigente de esta petición, para mostrar el aviso y decidir qué se permite. */
export const getImpersonation = readImpersonation;

/** Bloquea (403) lo que nunca debe hacerse durante una sesión de soporte y deja constancia del intento. */
export async function forbidIfImpersonating() {
  const imp = await readImpersonation();
  if (!imp) return;
  const req = await requestInfo();
  await logImpersonationRequest(imp, "BLOCKED", req.path);   // sin duplicados: el layout y la página pueden pasar por aquí en la misma petición
  forbidden();
}
export const getBillingUser = () => load(true);
export const isBillingLocked = (u: { role: Role; tenant: { status: string; suspensionSource: string | null } | null }) => u.role !== "SUPERADMIN" && u.tenant?.status === "SUSPENDED" && u.tenant.suspensionSource === "BILLING";

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) {
    // Suspendido por impago: el propietario va a pagar; cualquier otro caso, a iniciar sesión
    const b = await getBillingUser();
    if (b && b.role === "OWNER" && isBillingLocked(b)) redirect("/billing");
    redirect("/login");
  }
  return user;
}

/** Pantalla /billing: permite al PROPIETARIO entrar aunque el acceso esté bloqueado por impago. */
export async function requireBillingUser() {
  await forbidIfImpersonating();       // suscripción y pagos del cliente: no durante una sesión de soporte
  const user = await getBillingUser();
  if (!user) redirect("/login");
  if (user.role !== "OWNER" || !user.tenantId) forbidden();
  if (user.mustChangePassword) redirect("/change-password");
  return { user, tenantId: user.tenantId, locked: isBillingLocked(user) };
}

/** La función debe estar incluida en el plan del establecimiento (comprobación en servidor). */
export async function requireFeature(f: Feature) {
  const user = await requireUser();
  if (user.role === "SUPERADMIN" || !user.tenant || !featureEnabled(user.tenant, f)) forbidden();
  return user;
}

/** El tenantId siempre sale de la sesión, nunca del navegador. */
export async function getCurrentTenant() {
  const user = await requireUser();
  if (!user.tenantId || !user.tenant) throw new ForbiddenError("Sin establecimiento");
  return user.tenant;
}

/**
 * Para rutas (route handlers) que devuelven Response en lugar de lanzar: ¿el usuario tiene el permiso por rol Y su establecimiento el módulo?
 * (los route handlers usaban hasPermission, que solo mira el rol).
 */
export function userCan<U extends { role: Role; tenantId: string | null; tenant?: { modules: unknown } | null; permissionOverrides?: readonly PermissionOverride[] }>(user: U, perm: Permission): user is U & { tenantId: string } {
  return user.role !== "SUPERADMIN" && !!user.tenantId && tenantCan(user.role, user.tenant?.modules, perm, user.permissionOverrides);
}

export async function requireRole(...roles: Role[]) {
  const user = await requireUser();
  if (!roles.includes(user.role)) forbidden();
  return user;
}

export async function requirePermission(perm: Permission) {
  const user = await requireUser();
  // Rol Y módulo: sin el módulo que habilita el permiso (Fase 3) el establecimiento recibe 403 aunque el rol lo permita
  if (user.role === "SUPERADMIN" || !user.tenantId || !tenantCan(user.role, user.tenant?.modules, perm, user.permissionOverrides)) forbidden();
  // Credenciales, usuarios, mensajes a clientes y facturación: nunca durante una sesión de soporte
  if ((IMPERSONATION_DENIED_PERMISSIONS as readonly string[]).includes(perm)) await forbidIfImpersonating();
  return { user, tenantId: user.tenantId };
}

/** Verifica que un recurso pertenezca al tenant de la sesión. */
export async function requireTenantAccess(resourceTenantId: string | null | undefined) {
  const user = await requireUser();
  if (!user.tenantId || user.tenantId !== resourceTenantId) forbidden();
  return user;
}

/**
 * Contexto administrativo global. Triple verificación en servidor, por cada página/acción/ruta:
 *  1) rol SUPERADMIN y sin establecimiento (además lo garantizan triggers en la base de datos),
 *  2) la sesión lleva la marca `sa` (solo se emite a un SUPERADMIN al iniciar sesión),
 *  3) contraseña temporal ya cambiada.
 * Cualquier otro usuario (incluido el OWNER de un establecimiento) recibe 403.
 */
export async function requireSuperAdmin() {
  const user = await requireUser();
  const s = await readSession();
  if (user.role !== "SUPERADMIN" || user.tenantId !== null || !s?.sa) forbidden();
  if (user.mustChangePassword) redirect("/change-password");
  return user;
}

/** El módulo debe estar contratado por el establecimiento (comprobación en servidor). */
export async function requireModule(key: ModuleKey) {
  const user = await requireUser();
  if (user.role === "SUPERADMIN" || !tenantHasModule(user.tenant?.modules, key)) forbidden();
  return user;
}
