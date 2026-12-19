import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { BillingError } from "@/lib/billing/errors";
import { tableExists } from "@/lib/db/schema";
import { detectImage } from "@/lib/storage/image";
import { isHex } from "./colors";

/**
 * Marca blanca del establecimiento (V2-12, migración 0035). Sin la migración, o sin fila, la aplicación se ve como PequesSaaS de siempre.
 * El logo se guarda LIGERO en la base (PNG, WebP o JPEG de hasta 150 KB, optimizado en el navegador antes de subir; el tipo se comprueba por los bytes) o como
 * dirección https. La columna logoStorageKey queda lista para pasar a S3/R2 sin cambiar el esquema.
 */
export const BRANDING_HINT = "Falta aplicar la migración 0035 en la base de datos: el logo y los colores propios aún no se pueden guardar";
export const MAX_LOGO_BYTES = 150 * 1024;
export const brandingReady = () => tableExists("TenantBranding");
async function need() { if (!(await brandingReady())) throw new BillingError(BRANDING_HINT); }

export type Branding = { primaryColor: string | null; accentColor: string | null; logo: "bytes" | "url" | null; logoUrl: string | null; version: number };
/** Marca del establecimiento (una lectura por petición). */
export const getBranding = cache(async (tenantId: string): Promise<Branding | null> => {
  if (!(await brandingReady())) return null;
  const b = await db.tenantBranding.findFirst({ where: { tenantId }, select: { primaryColor: true, accentColor: true, logoMime: true, logoUrl: true, updatedAt: true } });
  if (!b) return null;
  return { primaryColor: isHex(b.primaryColor) ? b.primaryColor : null, accentColor: isHex(b.accentColor) ? b.accentColor : null, logo: b.logoMime ? "bytes" : b.logoUrl ? "url" : null, logoUrl: b.logoUrl, version: b.updatedAt.getTime() };
});

export async function getLogoBytes(tenantId: string) {
  if (!(await brandingReady())) return null;
  const b = await db.tenantBranding.findFirst({ where: { tenantId }, select: { logoBytes: true, logoMime: true } });
  return b?.logoBytes && b.logoMime ? { bytes: new Uint8Array(b.logoBytes), mime: b.logoMime } : null;
}

const upsert = (tenantId: string, userId: string, data: Record<string, unknown>) =>
  db.tenantBranding.upsert({ where: { tenantId }, create: { tenantId, updatedById: userId, ...data }, update: { updatedById: userId, ...data } });

export async function saveBrandColors(tenantId: string, userId: string, primary: unknown, accent: unknown) {
  await need();
  const p = String(primary ?? "").trim(), a = String(accent ?? "").trim();
  if (!isHex(p) || (a && !isHex(a))) throw new BillingError("Los colores deben tener el formato #RRGGBB");
  await upsert(tenantId, userId, { primaryColor: p.toLowerCase(), accentColor: a ? a.toLowerCase() : null });
  await audit({ tenantId, actorId: userId, action: "branding.colors", entity: "TenantBranding", entityId: tenantId, metadata: { primary: p, accent: a || null } });
}

export async function saveLogoBytes(tenantId: string, userId: string, bytes: Uint8Array) {
  await need();
  if (bytes.length > MAX_LOGO_BYTES) throw new BillingError(`El logo pesa ${Math.ceil(bytes.length / 1024)} KB: el máximo es 150 KB (usa la optimización automática o una imagen más pequeña)`);
  const kind = detectImage(bytes);
  if (!kind || bytes.length < 16) throw new BillingError("El logo debe ser PNG, WebP o JPEG");
  await upsert(tenantId, userId, { logoBytes: Buffer.from(bytes), logoMime: kind.mime, logoUrl: null, logoStorageKey: null });
  await audit({ tenantId, actorId: userId, action: "branding.logo.upload", entity: "TenantBranding", entityId: tenantId, metadata: { bytes: bytes.length, mime: kind.mime } });
}

export function validateLogoUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  const s = String(raw ?? "").trim();
  let u: URL;
  try { u = new URL(s); } catch { return { ok: false, error: "Dirección del logo no válida" }; }
  if (u.protocol !== "https:") return { ok: false, error: "La dirección del logo debe empezar por https://" };
  if (s.length > 500 || u.username || u.password) return { ok: false, error: "Dirección del logo no válida" };
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(u.hostname) || u.hostname.endsWith(".local") || u.hostname.includes(":")) return { ok: false, error: "La dirección del logo debe ser pública" };
  return { ok: true, url: u.toString() };
}

export async function saveLogoUrl(tenantId: string, userId: string, raw: unknown) {
  await need();
  const v = validateLogoUrl(raw);
  if (!v.ok) throw new BillingError(v.error);
  await upsert(tenantId, userId, { logoUrl: v.url, logoBytes: null, logoMime: null, logoStorageKey: null });
  await audit({ tenantId, actorId: userId, action: "branding.logo.url", entity: "TenantBranding", entityId: tenantId, metadata: { host: new URL(v.url).hostname } });
}

export async function removeLogo(tenantId: string, userId: string) {
  await need();
  await db.tenantBranding.updateMany({ where: { tenantId }, data: { logoBytes: null, logoMime: null, logoUrl: null, logoStorageKey: null, updatedById: userId } });
  await audit({ tenantId, actorId: userId, action: "branding.logo.remove", entity: "TenantBranding", entityId: tenantId });
}

export async function resetBrandColors(tenantId: string, userId: string) {
  await need();
  await db.tenantBranding.updateMany({ where: { tenantId }, data: { primaryColor: null, accentColor: null, updatedById: userId } });
  await audit({ tenantId, actorId: userId, action: "branding.colors.reset", entity: "TenantBranding", entityId: tenantId });
}
