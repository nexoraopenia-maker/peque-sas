import { fold } from "@/lib/search/pure";

// Estado comercial de un cliente (lógica pura, sin BD): prueba / activo / vencido / suspendido.
export type ClientState = "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED";
export const STATE_LABEL: Record<ClientState, string> = { TRIAL: "Prueba", ACTIVE: "Activo", EXPIRED: "Vencido", SUSPENDED: "Suspendido" };
export const CLIENT_STATES = Object.keys(STATE_LABEL) as ClientState[];

export type StateInput = {
  status: "ACTIVE" | "SUSPENDED" | "DEMO"; suspensionSource?: string | null; planIsDemo: boolean; planPriceCents: number; demoExpiresAt: Date | null;
  sub: { status: "ACTIVE" | "PAST_DUE" | "CANCELED"; currentPeriodEnd: Date } | null; hasPaidInvoice: boolean; now: Date;
};

/**
 * - Suspendido: el SuperAdmin o el impago lo bloquearon.
 * - Demo: «Prueba» hasta su fecha; después «Vencido».
 * - Plan de pago: «Prueba» mientras no pagó nada y su periodo sigue vigente; «Vencido» si el cobro está vencido (o la prueba terminó sin pagar);
 *   «Activo» si ya pagó. Plan gratuito: siempre «Activo», sin vencimiento.
 */
export function clientState(i: StateInput): { state: ClientState; expiresAt: Date | null; detail: string } {
  if (i.status === "SUSPENDED") return { state: "SUSPENDED", expiresAt: null, detail: i.suspensionSource === "BILLING" ? "Suspendido por impago" : "Suspendido por el SuperAdmin" };
  if (i.planIsDemo || i.status === "DEMO") {
    if (i.demoExpiresAt && i.demoExpiresAt < i.now) return { state: "EXPIRED", expiresAt: i.demoExpiresAt, detail: "Demo vencida" };
    return { state: "TRIAL", expiresAt: i.demoExpiresAt, detail: "Demo" };
  }
  if (i.planPriceCents <= 0 || !i.sub || i.sub.status === "CANCELED") return { state: "ACTIVE", expiresAt: null, detail: "Plan gratuito" };
  if (i.sub.status === "PAST_DUE") return { state: "EXPIRED", expiresAt: i.sub.currentPeriodEnd, detail: "Cobro vencido" };
  if (!i.hasPaidInvoice) return i.sub.currentPeriodEnd > i.now ? { state: "TRIAL", expiresAt: i.sub.currentPeriodEnd, detail: "Periodo de prueba" } : { state: "EXPIRED", expiresAt: i.sub.currentPeriodEnd, detail: "Prueba terminada sin pago" };
  return { state: "ACTIVE", expiresAt: i.sub.currentPeriodEnd, detail: "Al día" };
}

/** ¿El texto de búsqueda coincide con alguno de los campos? (todas las palabras, sin tildes ni mayúsculas) */
export function matchesSearch(q: string, fields: (string | null | undefined)[]): boolean {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = fold(fields.filter(Boolean).join(" "));
  return words.every((w) => hay.includes(w));
}
