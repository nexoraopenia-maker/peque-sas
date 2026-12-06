import "server-only";

/**
 * Envío de correo con Resend (API HTTP; sin SDK para no añadir dependencias). Nunca lanza: devuelve un resultado explícito
 * (NOT_CONFIGURED si faltan RESEND_API_KEY / EMAIL_FROM) y NO registra la clave ni el contenido del mensaje (puede llevar enlaces de activación).
 */
export type EmailInput = { to: string; subject: string; text: string; html: string; idempotencyKey?: string };
export type EmailResult = { ok: true } | { ok: false; reason: "NOT_CONFIGURED" | "FAILED"; detail?: string };
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export const emailConfigured = () => Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim());
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function sendEmail(i: EmailInput, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<EmailResult> {
  const key = process.env.RESEND_API_KEY?.trim(), from = process.env.EMAIL_FROM?.trim();
  if (!key || !from) return { ok: false, reason: "NOT_CONFIGURED" };
  try {
    const r = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(i.idempotencyKey ? { "Idempotency-Key": i.idempotencyKey } : {}) },
      body: JSON.stringify({ from, to: [i.to], subject: i.subject, text: i.text, html: i.html }),
      signal: AbortSignal.timeout(10_000),
    });
    if (r.ok) return { ok: true };
    const body = (await r.json().catch(() => null)) as { message?: string } | null;
    return { ok: false, reason: "FAILED", detail: `HTTP ${r.status}${body?.message ? `: ${String(body.message).slice(0, 160)}` : ""}` };
  } catch (e) {
    return { ok: false, reason: "FAILED", detail: e instanceof Error ? e.name : "error de red" };
  }
}

/** Correo de invitación para activar la cuenta del propietario. */
export function inviteEmail(i: { ownerName: string; tenantName: string; link: string; hours: number }): Omit<EmailInput, "to" | "idempotencyKey"> {
  const subject = `Activa tu cuenta de PequesSaaS – ${i.tenantName}`;
  const text = `Hola ${i.ownerName},\n\nCreamos la cuenta de ${i.tenantName} en PequesSaaS. Para activarla y elegir tu contraseña abre este enlace (sirve una sola vez y vence en ${i.hours} horas):\n\n${i.link}\n\nSi no esperabas este mensaje, ignóralo.`;
  const html = `<p>Hola ${escapeHtml(i.ownerName)},</p><p>Creamos la cuenta de <b>${escapeHtml(i.tenantName)}</b> en PequesSaaS. Para activarla y elegir tu contraseña, usa este enlace (sirve una sola vez y vence en ${i.hours} horas):</p><p><a href="${escapeHtml(i.link)}">Activar mi cuenta</a></p><p>Si no esperabas este mensaje, ignóralo.</p>`;
  return { subject, text, html };
}
