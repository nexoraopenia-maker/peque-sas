import { createHmac } from "node:crypto";

/**
 * Límite de intentos de inicio de sesión (lógica pura, sin BD, para poder probarla).
 *
 * Diseño (corrige el bloqueo "solo por cuenta", con el que cualquiera podía dejar fuera a otro usuario):
 *  - por IP + correo: 5 fallos / 15 min  → frena la fuerza bruta contra una cuenta desde un mismo origen, sin afectar al dueño legítimo
 *    que entra desde otra IP;
 *  - por IP: 20 fallos / 15 min          → frena el "password spraying" (probar muchas cuentas);
 *  - por cuenta (todas las IP): 60 fallos / 15 min → freno de último recurso contra ataques distribuidos. Es un umbral alto a propósito:
 *    bloquear a alguien exige ≥ 60 intentos fallidos en 15 minutos, y el bloqueo expira solo.
 * Los intentos con correos inexistentes también cuentan, así la respuesta no revela qué correos existen.
 */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LIMITS = { ipAccount: 5, ip: 20, account: 60 } as const;
export const THROTTLED_MESSAGE = "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";

export type LoginKeys = { ipAccount: string; ip: string; account: string };
export type LoginCounts = { ipAccount: number; ip: number; account: number };

const h = (secret: string, v: string) => createHmac("sha256", secret).update(v).digest("hex").slice(0, 40);

export function loginKeys(ip: string, email: string, secret: string): LoginKeys {
  const e = email.trim().toLowerCase().slice(0, 200);
  return { ipAccount: `la:${h(secret, `${ip}|${e}`)}`, ip: `li:${h(secret, ip)}`, account: `lc:${h(secret, e)}` };
}

export function isLoginThrottled(c: LoginCounts): boolean {
  return c.ipAccount >= LOGIN_LIMITS.ipAccount || c.ip >= LOGIN_LIMITS.ip || c.account >= LOGIN_LIMITS.account;
}

/** IP del cliente según las cabeceras que Vercel fija en el borde (no son manipulables desde el navegador). */
export function clientIpFrom(get: (name: string) => string | null | undefined): string {
  const xff = get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = xff || get("x-real-ip")?.trim() || "unknown";
  return ip.slice(0, 64);
}
