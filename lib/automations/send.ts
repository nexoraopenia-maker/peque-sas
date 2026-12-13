import "server-only";
import { db } from "@/lib/db";
import { deliver, type Fetch } from "@/lib/whatsapp/service";
import { describeSendFailure } from "@/lib/whatsapp/notify";
import type { TemplateComponent } from "@/lib/whatsapp/graph";
import { claim, markSent, release } from "./store";
import { firstName, type RuleKey } from "./rules";
import type { Msg } from "./messages";

export type Outcome = "SENT" | "ALREADY" | "SKIPPED" | "FAILED";
export type Counts = { sent: number; already: number; skipped: number; failed: number; reasons: Record<string, number>; truncated: boolean };
export const newCounts = (): Counts => ({ sent: 0, already: 0, skipped: 0, failed: 0, reasons: {}, truncated: false });

export function tally(c: Counts, o: Outcome, reason?: string) {
  if (o === "SENT") c.sent++; else if (o === "ALREADY") c.already++; else if (o === "SKIPPED") c.skipped++; else c.failed++;
  if (reason && o !== "SENT" && o !== "ALREADY") c.reasons[reason] = (c.reasons[reason] ?? 0) + 1;
}

/** Resumen corto (sin datos personales) que se muestra en la pantalla de automatizaciones. */
export function summarize(c: Counts): string {
  const top = Object.entries(c.reasons).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([r, n]) => `${r} (${n})`).join("; ");
  return `Enviados ${c.sent}, ya enviados ${c.already}, omitidos ${c.skipped}, fallidos ${c.failed}${top ? ` · ${top}` : ""}${c.truncated ? " · se cortó por tiempo: vuelve a invocar para completar" : ""}`;
}

// Las variables de plantilla no admiten saltos de línea ni espacios repetidos
const clean = (s: string, max = 200) => s.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, max);
const bodyOf = (vars: string[]): TemplateComponent => ({ type: "body", parameters: vars.map((t) => ({ type: "text" as const, text: clean(t) || "-" })) });

// Motivos permanentes de la configuración (se informan como «omitidos»); el resto son fallos reales del envío.
const SKIP_REASONS = new Set(["NOT_CONFIGURED", "INVALID_PHONE", "NO_TEMPLATE", "OUTSIDE_WINDOW"]);

/**
 * Reclama → envía → confirma. Nunca lanza. Sin plantilla se envía texto libre (solo entra dentro de la ventana de 24 h; si no, queda
 * «omitido» con el motivo claro y NO se simula nada). Si el envío falla se libera el reclamo para reintentar.
 */
export async function sendWhatsApp(i: { tenantId: string; ruleKey: RuleKey; targetKey: string; to: string | null | undefined; templateName: string | null; msg: Msg; relatedType: string; relatedId: string; fetchImpl?: Fetch }): Promise<{ outcome: Outcome; reason?: string }> {
  if (!i.to) return { outcome: "SKIPPED", reason: "Sin teléfono registrado" };
  let claimed = false;
  try {
    if (!(await claim(i.tenantId, i.ruleKey, i.targetKey))) return { outcome: "ALREADY" };
    claimed = true;
    const r = await deliver({
      tenantId: i.tenantId, to: i.to, purpose: `AUTO_${i.ruleKey}`, relatedType: i.relatedType, relatedId: i.relatedId, authorKind: "SYSTEM", fetchImpl: i.fetchImpl,
      ...(i.templateName ? { template: { name: i.templateName, components: [bodyOf(i.msg.vars)] } } : { text: i.msg.text }),
    });
    if (r.ok) { await markSent(i.tenantId, i.ruleKey, i.targetKey); return { outcome: "SENT" }; }
    await release(i.tenantId, i.ruleKey, i.targetKey);
    if (r.reason === "DUPLICATE") return { outcome: "ALREADY" };
    return { outcome: SKIP_REASONS.has(r.reason) ? "SKIPPED" : "FAILED", reason: describeSendFailure(r) };
  } catch (e) {
    if (claimed) await release(i.tenantId, i.ruleKey, i.targetKey).catch(() => undefined);
    console.error("[automations] envío falló:", e instanceof Error ? `${e.name}: ${e.message.slice(0, 120)}` : "error desconocido");   // sin datos del menor ni del apoderado
    return { outcome: "FAILED", reason: "Error interno al enviar" };
  }
}

// ---------- Destinatarios ----------
export type Contact = { id: string; name: string; phone: string };
/**
 * Apoderados vinculados a cada menor (verificado por tenant) que tienen teléfono; primero quienes pueden recoger. Máximo «max» por menor
 * para no repartir datos del menor entre más personas de las necesarias. «marketing»: solo con consentimiento vigente (mensajes comerciales).
 */
export async function guardiansByChild(tenantId: string, childIds: string[], o: { marketing: boolean; max?: number }): Promise<Map<string, Contact[]>> {
  const out = new Map<string, Contact[]>();
  if (childIds.length === 0) return out;
  const rows = await db.childGuardian.findMany({
    where: { tenantId, childId: { in: childIds } }, orderBy: [{ canPickup: "desc" }, { guardianId: "asc" }],
    select: { childId: true, guardian: { select: { id: true, fullName: true, phone: true, phoneDigits: true, marketingConsent: true, marketingRevokedAt: true } } },
  });
  for (const r of rows) {
    const g = r.guardian, phone = g.phoneDigits ?? g.phone;
    if (!phone) continue;
    if (o.marketing && !(g.marketingConsent && !g.marketingRevokedAt)) continue;
    const list = out.get(r.childId) ?? [];
    if (list.length < (o.max ?? 2)) { list.push({ id: g.id, name: firstName(g.fullName) || "familia", phone }); out.set(r.childId, list); }
  }
  return out;
}
