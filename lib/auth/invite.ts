import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { retryBusy, type Tx } from "@/lib/billing/service";
import { hashPassword } from "@/lib/auth/password";
import { audit } from "@/lib/audit";

/**
 * Invitaciones de activación (enlace de un solo uso). El token (256 bits aleatorios) se muestra UNA vez; en la base solo está su SHA-256,
 * así que ni una filtración de la base permite activar cuentas. Solo sirve mientras la cuenta no tenga contraseña propia
 * (mustChangePassword = true): una invitación vieja no puede usarse para tomar una cuenta ya configurada.
 */
export const INVITE_TTL_HOURS = 72;
export const MIN_ACTIVATION_PASSWORD = 12;
export const hashInviteToken = (t: string) => createHash("sha256").update(t).digest("hex");
const GENERIC = "El enlace no es válido o ya venció. Pide uno nuevo a quien creó tu cuenta.";

/** Revoca las invitaciones vigentes del usuario y crea una nueva. Devuelve el token en claro (única vez). */
export async function issueInvite(tx: Tx, i: { tenantId: string; userId: string; createdById: string | null; now?: Date }) {
  const now = i.now ?? new Date();
  await tx.userInvite.updateMany({ where: { userId: i.userId, usedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } });
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + INVITE_TTL_HOURS * 3600_000);
  await tx.userInvite.create({ data: { id: randomUUID(), tenantId: i.tenantId, userId: i.userId, tokenHash: hashInviteToken(token), expiresAt, createdById: i.createdById } });
  return { token, expiresAt };
}

async function load(token: string, now: Date) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const inv = await db.userInvite.findUnique({ where: { tokenHash: hashInviteToken(token) }, include: { user: { include: { tenant: { select: { name: true, status: true } } } } } });
  if (!inv || inv.usedAt || inv.expiresAt <= now) return null;
  const u = inv.user;
  if (!u.isActive || !u.mustChangePassword || u.role === "SUPERADMIN" || !u.tenant || u.tenant.status === "SUSPENDED") return null;
  return inv;
}

/** Datos para mostrar en la página de activación (null = enlace inválido; no distingue vencido de inexistente). */
export async function inviteInfo(token: string, now = new Date()) {
  const inv = await load(token, now);
  return inv ? { name: inv.user.name, email: inv.user.email, tenantName: inv.user.tenant!.name } : null;
}

export type Redeem = { ok: true; userId: string; sessionVersion: number; tenantId: string } | { ok: false; error: string };
export async function redeemInvite(token: string, password: string, confirm: string, now = new Date()): Promise<Redeem> {
  if (password.length < MIN_ACTIVATION_PASSWORD || password.length > 100) return { ok: false, error: `La contraseña debe tener entre ${MIN_ACTIVATION_PASSWORD} y 100 caracteres.` };
  if (password !== confirm) return { ok: false, error: "Las contraseñas no coinciden." };
  const inv = await load(token, now);
  if (!inv) return { ok: false, error: GENERIC };
  const passwordHash = await hashPassword(password);
  const out = await retryBusy(() => db.$transaction(async (tx: Tx) => {
    // Un solo canje: la sentencia condicionada gana una sola vez aunque lleguen dos clics a la vez
    const claimed = await tx.userInvite.updateMany({ where: { id: inv.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
    if (claimed.count !== 1) return null;
    return tx.user.update({ where: { id: inv.userId }, data: { passwordHash, mustChangePassword: false, sessionVersion: { increment: 1 }, failedLogins: 0, lockedUntil: null } });
  }, { maxWait: 10_000, timeout: 30_000 }));
  if (!out) return { ok: false, error: GENERIC };
  await audit({ tenantId: inv.tenantId, actorId: inv.userId, action: "auth.invite_redeemed", entity: "User", entityId: inv.userId });
  return { ok: true, userId: out.id, sessionVersion: out.sessionVersion, tenantId: inv.tenantId };
}
