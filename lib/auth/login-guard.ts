import "server-only";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { LOGIN_WINDOW_MS, clientIpFrom, isLoginThrottled, loginKeys, type LoginKeys } from "./throttle";

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("AUTH_SECRET debe tener al menos 32 caracteres");
  return s;
}

export async function loginKeysFor(email: string): Promise<LoginKeys> {
  const h = await headers();
  return loginKeys(clientIpFrom((n) => h.get(n)), email, secret());
}

/** ¿Este intento debe rechazarse antes de comprobar la contraseña? */
export async function loginThrottled(keys: LoginKeys): Promise<boolean> {
  const since = new Date(Date.now() - LOGIN_WINDOW_MS);
  const [ipAccount, ip, account] = await Promise.all([keys.ipAccount, keys.ip, keys.account].map((key) => db.loginAttempt.count({ where: { key, createdAt: { gte: since } } })));
  return isLoginThrottled({ ipAccount: ipAccount!, ip: ip!, account: account! });
}

export async function recordLoginFailure(keys: LoginKeys) {
  await db.loginAttempt.createMany({ data: [keys.ipAccount, keys.ip, keys.account].map((key) => ({ key })) });
  // limpieza oportunista (≈1 de cada 20 fallos) de eventos de más de un día
  if (Math.random() < 0.05) await db.loginAttempt.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 24 * 3600_000) } } });
}

/** Un acceso correcto reinicia solo el contador de esa IP + cuenta. */
export async function clearLoginFailures(keys: LoginKeys) {
  await db.loginAttempt.deleteMany({ where: { key: keys.ipAccount } });
}
