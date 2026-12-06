import "server-only";
import { randomUUID } from "node:crypto";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { db } from "@/lib/db";
import { BillingError } from "@/lib/billing/errors";
import { COOKIE, verifyToken } from "./token";
import { tableExists } from "@/lib/db/schema";

/**
 * Impersonación («modo soporte») del SuperAdmin (Fase 4). Reglas:
 *  - La sesión de soporte es una fila en la base de datos (Impersonation): ESA es la autoridad. La cookie `pq_imp` solo guarda su id firmado.
 *  - Está atada a la sesión VIVA del SuperAdmin: si cierra sesión o su sesión vence, la impersonación termina sola.
 *  - Tiene fecha de vencimiento (15, 30 o 60 minutos) y un motivo obligatorio.
 *  - Dos modos: READONLY (solo mirar; cualquier petición que no sea GET se rechaza con 403) y WRITE (también operar).
 *    En ambos, jamás se accede a credenciales ni a lo que comunica o cobra por el cliente: ver IMPERSONATION_DENIED_PERMISSIONS.
 *  - Cada petición hecha durante la sesión queda en ImpersonationEvent; las operaciones que dejan rastro en AuditLog llevan el id de la sesión
 *    y quién impersonaba, de modo que nunca se confunde una acción del SuperAdmin con una del dueño.
 */
export const IMP_COOKIE = "pq_imp";
export const IMP_ALLOWED_MINUTES = [15, 30, 60] as const;
export type ImpMode = "READONLY" | "WRITE";
export type EndReason = "MANUAL" | "EXPIRED" | "SUPERSEDED" | "SESSION_ENDED";

/** Permisos que NUNCA se pueden usar durante una impersonación: credenciales, usuarios, comunicación con los clientes del negocio y facturación. */
export const IMPERSONATION_DENIED_PERMISSIONS = ["users:manage", "whatsapp:configure", "whatsapp:use", "settings:manage", "sunat:manage", "marketing:manage"] as const;

export type ImpersonationInfo = { id: string; tenantId: string; targetUserId: string; superAdminId: string; superAdminName: string; mode: ImpMode; reason: string; startedAt: Date; expiresAt: Date };

function key() {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("AUTH_SECRET debe tener al menos 32 caracteres");
  return new TextEncoder().encode(secret);
}
/** `siat` = emisión de la sesión del SuperAdmin que inició el soporte: la sesión de soporte solo vale mientras ESA sesión siga siendo la actual. */
export const signImpToken = (id: string, siat: number, maxAgeSeconds: number) => new SignJWT({ iid: id, siat, typ: "imp" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${maxAgeSeconds}s`).sign(key());
async function verifyImpToken(token: string | undefined): Promise<{ id: string; siat: number } | null> {
  if (!token) return null;
  try { const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] }); return payload.typ === "imp" && typeof payload.iid === "string" && typeof payload.siat === "number" ? { id: payload.iid, siat: payload.siat } : null; } catch { return null; }
}

async function audit(tenantId: string, actorId: string, action: string, metadata: Record<string, string | number | boolean | null>) {
  await db.auditLog.create({ data: { tenantId, actorId, action, entity: "Impersonation", entityId: String(metadata.impersonationId ?? ""), metadata } });
}

async function assertSuperAdmin(id: string) {
  const u = await db.user.findFirst({ where: { id } });
  if (!u || !u.isActive || u.role !== "SUPERADMIN" || u.tenantId !== null) throw new BillingError("Solo el SuperAdmin puede iniciar una sesión de soporte");
  return u;
}

export type StartInput = { superAdminId: string; tenantId: string; userId: string; reason: string; minutes: number; mode: ImpMode; now?: Date };
/** Inicia una sesión de soporte (no toca cookies: la acción que llama coloca la cookie con `signImpToken`). */
export async function startImpersonation(i: StartInput): Promise<{ id: string; expiresAt: Date }> {
  if (!(await tableExists("Impersonation"))) throw new BillingError("Las sesiones de soporte aún no están disponibles: falta aplicar la migración 0020 en la base de datos");
  const sa = await assertSuperAdmin(i.superAdminId);
  const now = i.now ?? new Date();
  const reason = i.reason.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (reason.length < 10) throw new BillingError("Escribe el motivo de la sesión de soporte (al menos 10 caracteres): quedará registrado");
  if (reason.length > 300) throw new BillingError("El motivo es demasiado largo (máximo 300 caracteres)");
  if (!(IMP_ALLOWED_MINUTES as readonly number[]).includes(i.minutes)) throw new BillingError("Duración no válida: elige 15, 30 o 60 minutos");
  if (i.mode !== "READONLY" && i.mode !== "WRITE") throw new BillingError("Modo no válido");
  const t = await db.tenant.findFirst({ where: { id: i.tenantId } });
  if (!t) throw new BillingError("Establecimiento no encontrado");
  if (t.status === "SUSPENDED") throw new BillingError("El establecimiento está suspendido: reactívalo antes de entrar como cliente");
  if (t.status === "DEMO" && t.demoExpiresAt && t.demoExpiresAt < now) throw new BillingError("La demo está vencida: extiende su vencimiento antes de entrar como cliente");
  const target = await db.user.findFirst({ where: { id: i.userId, tenantId: t.id } });
  if (!target || target.role === "SUPERADMIN") throw new BillingError("Usuario no encontrado en este establecimiento");
  if (!target.isActive) throw new BillingError("Ese usuario está desactivado");
  if (target.mustChangePassword) throw new BillingError("Ese usuario aún no activó su cuenta: no tiene una sesión que ver");
  const id = randomUUID(), expiresAt = new Date(now.getTime() + i.minutes * 60_000);
  await db.$transaction(async (tx) => {
    // Una sola sesión de soporte activa por SuperAdmin: la anterior queda «reemplazada»
    const open = await tx.impersonation.findMany({ where: { superAdminId: sa.id, endedAt: null }, select: { id: true, tenantId: true } });
    for (const o of open) await tx.impersonation.updateMany({ where: { id: o.id, endedAt: null }, data: { endedAt: now, endedReason: "SUPERSEDED" } });
    await tx.impersonation.create({ data: { id, tenantId: t.id, superAdminId: sa.id, targetUserId: target.id, mode: i.mode, reason, startedAt: now, expiresAt } });
    await tx.auditLog.create({ data: { tenantId: t.id, actorId: sa.id, action: "superadmin.impersonation.start", entity: "Impersonation", entityId: id, metadata: { impersonationId: id, mode: i.mode, minutes: i.minutes, reason, targetUserId: target.id, targetEmail: target.email, targetRole: target.role } } });
  });
  return { id, expiresAt };
}

/** Termina la sesión (idempotente: solo la primera vez escribe). Devuelve si realmente la terminó ahora. */
export async function endImpersonation(id: string, reason: EndReason, now = new Date()): Promise<boolean> {
  const r = await db.impersonation.updateMany({ where: { id, endedAt: null }, data: { endedAt: now, endedReason: reason } });
  if (r.count !== 1) return false;
  const row = await db.impersonation.findFirst({ where: { id } });
  if (row) {
    const [views, actions, blocked] = (await Promise.all(["VIEW", "ACTION", "BLOCKED"].map((kind) => db.impersonationEvent.count({ where: { impersonationId: id, kind } })))) as [number, number, number];
    await audit(row.tenantId, row.superAdminId, "superadmin.impersonation.end", { impersonationId: id, endedReason: reason, views, actions, blocked });
  }
  return true;
}

/** La sesión de soporte vigente de esta petición, o null. Valida todo: cookie firmada, fila vigente, SuperAdmin activo y su sesión viva. */
export const readImpersonation = cache(async (): Promise<ImpersonationInfo | null> => {
  const jar = await cookies();
  const raw = jar.get(IMP_COOKIE)?.value;
  if (!raw) return null;                                     // camino rápido: casi todas las peticiones salen aquí sin consultar la base
  const tok = await verifyImpToken(raw);
  if (!tok) return null;
  if (!(await tableExists("Impersonation"))) return null;     // migración 0020 sin aplicar: no hay sesiones de soporte que validar
  const id = tok.id;
  const row = await db.impersonation.findFirst({ where: { id }, include: { superAdmin: { select: { id: true, name: true, isActive: true, role: true, tenantId: true, sessionVersion: true } } } });
  if (!row || row.endedAt) return null;
  const now = new Date();
  if (row.expiresAt <= now) { await endImpersonation(row.id, "EXPIRED", now); return null; }
  // Atada a la sesión VIVA del SuperAdmin
  const s = await verifyToken(jar.get(COOKIE)?.value);
  const sa = row.superAdmin;
  if (!s || !s.sa || s.uid !== sa.id || s.iat !== tok.siat || !sa.isActive || sa.role !== "SUPERADMIN" || sa.tenantId !== null || sa.sessionVersion !== s.sv) { await endImpersonation(row.id, "SESSION_ENDED", now); return null; }
  return { id: row.id, tenantId: row.tenantId, targetUserId: row.targetUserId, superAdminId: sa.id, superAdminName: sa.name, mode: row.mode === "WRITE" ? "WRITE" : "READONLY", reason: row.reason, startedAt: row.startedAt, expiresAt: row.expiresAt };
});

/** Método y ruta de la petición actual (los fija proxy.ts, que sobrescribe cualquier valor que mande el navegador). */
export async function requestInfo(): Promise<{ method: string; path: string; prefetch: boolean }> {
  const h = await headers();
  return { method: (h.get("x-pq-method") ?? "GET").toUpperCase(), path: (h.get("x-pq-path") ?? "/").slice(0, 300), prefetch: h.get("next-router-prefetch") === "1" || h.get("purpose") === "prefetch" };
}

/**
 * Registra la petición actual en la sesión de soporte. Una misma acción del usuario puede pasar dos veces por aquí (la propia acción y el
 * nuevo dibujo de la página), así que un evento idéntico (misma sesión, tipo y ruta) en los últimos 3 segundos no se vuelve a registrar.
 */
const logOnce = cache(async (id: string, tenantId: string, kind: "VIEW" | "ACTION" | "BLOCKED", path: string) => {
  const dup = await db.impersonationEvent.findFirst({ where: { impersonationId: id, kind, path, at: { gte: new Date(Date.now() - 3000) } }, select: { id: true } });
  if (!dup) await db.impersonationEvent.create({ data: { id: randomUUID(), impersonationId: id, tenantId, kind, path } });
});
export async function logImpersonationRequest(imp: ImpersonationInfo, kind: "VIEW" | "ACTION" | "BLOCKED", path: string) {
  await logOnce(imp.id, imp.tenantId, kind, path);
}

/** Datos que `audit()` agrega a toda operación auditada durante una sesión de soporte. */
export async function impersonationAuditMeta(): Promise<Record<string, string>> {
  try { const imp = await readImpersonation(); return imp ? { impersonationId: imp.id, impersonatedBy: imp.superAdminId } : {}; } catch { return {}; }
}

/** Termina todas las sesiones de soporte abiertas de un SuperAdmin (al cerrar su sesión). */
export async function endAllForSuperAdmin(superAdminId: string, reason: EndReason) {
  if (!(await tableExists("Impersonation"))) return;           // nada que cerrar si la tabla aún no existe
  const open = await db.impersonation.findMany({ where: { superAdminId, endedAt: null }, select: { id: true } });
  for (const o of open) await endImpersonation(o.id, reason);
}
