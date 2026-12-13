import "server-only";
import { db } from "@/lib/db";
import { limaDate } from "@/lib/utils/date";
import { addDays } from "@/lib/reservations/calendar";
import { SERVICE_LABEL } from "@/lib/reservations/status";
import { loadActive, type Fetch } from "@/lib/whatsapp/service";
import { sendEmail, emailConfigured, type FetchLike } from "@/lib/email/resend";
import { getReport } from "@/lib/reports/service";
import { automationsReady, claim, markSent, purgeOldRuns, recordRun, release, type RuleRow } from "./store";
import { daySummary, firstName, isBirthdayOn, paramsOf, ruleAvailable, ruleDef, rulesForSlot, timeAlertDue, tuitionTargets, weeklyWindow, type RuleKey, type Slot } from "./rules";
import { birthdayMsg, dailyReportMsg, surveyMsg, timeAlertMsg, tuitionMsg, weeklyEmail } from "./messages";
import { guardiansByChild, newCounts, sendWhatsApp, summarize, tally, type Contact, type Counts } from "./send";

/**
 * Ejecutores de las automatizaciones por franja (Vercel Hobby: un cron diario por franja) y de la alerta de tiempo (FREQUENT).
 * Reglas comunes:
 *  - Solo corren en establecimientos con la regla ENCENDIDA y los módulos necesarios (Automatizaciones + WhatsApp + los de la regla).
 *  - Cada aviso se reclama antes de enviarse (idempotente): repetir el cron o invocarlo a mano no duplica nada.
 *  - Sin plantilla aprobada ni ventana de 24 h abierta, el aviso se omite con su motivo; jamás se simula un envío.
 *  - Una regla que falla no detiene a las demás ni a otros establecimientos. Hay un presupuesto de tiempo: si se agota, lo pendiente
 *    queda para la siguiente invocación (los reclamos hacen que lo ya enviado no se repita).
 */
export type RunOptions = { now?: Date; fetchImpl?: Fetch; emailFetch?: FetchLike; budgetMs?: number };
type Ctx = { tenantId: string; tenantName: string; rule: RuleRow; today: string; now: Date; fetchImpl?: Fetch; emailFetch?: FetchLike; deadline: number };
type Enabled = { tenantId: string; tenantName: string; modules: unknown; rule: RuleRow };

const timeLeft = (c: { deadline: number }) => Date.now() < c.deadline;
const unique = <T>(a: T[]) => [...new Set(a)];

/** Reglas ENCENDIDAS de estas claves en establecimientos no suspendidos. */
async function enabledRules(keys: RuleKey[]): Promise<Enabled[]> {
  const rows = await db.automationRule.findMany({
    where: { enabled: true, ruleKey: { in: keys }, tenant: { status: { in: ["ACTIVE", "DEMO"] } } },
    include: { tenant: { select: { id: true, name: true, modules: true } } }, orderBy: { tenantId: "asc" },
  });
  return rows.map((r) => ({
    tenantId: r.tenantId, tenantName: r.tenant.name, modules: r.tenant.modules,
    rule: { key: r.ruleKey as RuleKey, enabled: true, templateName: r.templateName, params: paramsOf(r.ruleKey as RuleKey, r.params), lastRunAt: r.lastRunAt, lastSummary: r.lastSummary },
  }));
}

/** ¿WhatsApp está configurado y activo? Si no, se omite toda la regla con un solo motivo (en vez de miles de fallos iguales). */
async function whatsappReady(c: Ctx, counts: Counts): Promise<boolean> {
  if (await loadActive(c.tenantId)) return true;
  tally(counts, "SKIPPED", "WhatsApp no está configurado o activo");
  return false;
}

// ---------- Reporte diario de guardería (tarde) ----------
async function dailyReport(c: Ctx): Promise<Counts> {
  const counts = newCounts();
  if (!(await whatsappReady(c, counts))) return counts;
  const atts = await db.daycareAttendance.findMany({ where: { tenantId: c.tenantId, date: c.today, status: "PRESENT" }, select: { childId: true }, take: 300 });
  const ids = unique(atts.map((a) => a.childId));
  if (ids.length === 0) return counts;
  const [children, logs, incidents, guardians] = await Promise.all([
    db.child.findMany({ where: { tenantId: c.tenantId, id: { in: ids } }, select: { id: true, fullName: true } }),
    // solo lo que la escuela marcó como visible para los padres
    db.daycareLog.findMany({ where: { tenantId: c.tenantId, date: c.today, childId: { in: ids }, visibleToParents: true }, select: { childId: true, kind: true, subtype: true, occurredAt: true, endedAt: true } }),
    db.daycareIncident.findMany({ where: { tenantId: c.tenantId, date: c.today, childId: { in: ids } }, select: { childId: true } }),
    guardiansByChild(c.tenantId, ids, { marketing: false }),
  ]);
  for (const ch of children) {
    if (!timeLeft(c)) { counts.truncated = true; break; }
    const mine = logs.filter((l) => l.childId === ch.id), inc = incidents.filter((i) => i.childId === ch.id).length;
    if (mine.length === 0 && inc === 0) { tally(counts, "SKIPPED", "Sin registros del día"); continue; }
    const summary = daySummary(mine, inc);
    for (const g of guardians.get(ch.id) ?? []) {
      const r = await sendWhatsApp({ tenantId: c.tenantId, ruleKey: "DAILY_PARENT_REPORT", targetKey: `${c.today}:${ch.id}:${g.id}`, to: g.phone, templateName: c.rule.templateName,
        msg: dailyReportMsg({ guardian: g.name, child: firstName(ch.fullName), summary, tenant: c.tenantName }), relatedType: "Child", relatedId: ch.id, fetchImpl: c.fetchImpl });
      tally(counts, r.outcome, r.reason);
    }
    if ((guardians.get(ch.id) ?? []).length === 0) tally(counts, "SKIPPED", "Sin apoderado con teléfono");
  }
  return counts;
}

// ---------- Recordatorio de mensualidad (mañana) ----------
async function tuition(c: Ctx): Promise<Counts> {
  const counts = newCounts();
  if (!(await whatsappReady(c, counts))) return counts;
  const p = c.rule.params as { daysBefore: number; onDue: boolean; overdueAfterDays: number };
  for (const t of tuitionTargets(c.today, p)) {
    const invoices = await db.daycareInvoice.findMany({ where: { tenantId: c.tenantId, status: "PENDING", dueDate: t.dueDate }, select: { id: true, childId: true, period: true, amountCents: true, dueDate: true }, take: 300 });
    if (invoices.length === 0) continue;
    const ids = unique(invoices.map((i) => i.childId));
    const [children, guardians] = await Promise.all([db.child.findMany({ where: { tenantId: c.tenantId, id: { in: ids } }, select: { id: true, fullName: true } }), guardiansByChild(c.tenantId, ids, { marketing: false })]);
    const name = new Map(children.map((x) => [x.id, x.fullName]));
    for (const inv of invoices) {
      if (!timeLeft(c)) { counts.truncated = true; return counts; }
      const gs = guardians.get(inv.childId) ?? [];
      if (gs.length === 0) { tally(counts, "SKIPPED", "Sin apoderado con teléfono"); continue; }
      for (const g of gs) {
        const r = await sendWhatsApp({ tenantId: c.tenantId, ruleKey: "TUITION_REMINDER", targetKey: `${inv.id}:${t.kind}:${g.id}`, to: g.phone, templateName: c.rule.templateName,
          msg: tuitionMsg({ guardian: g.name, child: firstName(name.get(inv.childId) ?? ""), period: inv.period, amountCents: inv.amountCents, dueDate: inv.dueDate, kind: t.kind, offset: t.offset }),
          relatedType: "DaycareInvoice", relatedId: inv.id, fetchImpl: c.fetchImpl });
        tally(counts, r.outcome, r.reason);
      }
    }
  }
  return counts;
}

// ---------- Saludo de cumpleaños (mañana; mensaje comercial: exige consentimiento) ----------
async function birthdays(c: Ctx): Promise<Counts> {
  const counts = newCounts();
  if (!(await whatsappReady(c, counts))) return counts;
  const kids = (await db.child.findMany({ where: { tenantId: c.tenantId, birthDate: { not: null } }, select: { id: true, fullName: true, birthDate: true }, take: 5000 }))
    .filter((k) => k.birthDate && isBirthdayOn(k.birthDate, c.today));
  if (kids.length === 0) return counts;
  const guardians = await guardiansByChild(c.tenantId, kids.map((k) => k.id), { marketing: true });
  for (const k of kids) {
    if (!timeLeft(c)) { counts.truncated = true; break; }
    const gs = guardians.get(k.id) ?? [];
    if (gs.length === 0) { tally(counts, "SKIPPED", "Sin apoderado con consentimiento y teléfono"); continue; }
    for (const g of gs) {
      const r = await sendWhatsApp({ tenantId: c.tenantId, ruleKey: "BIRTHDAY_GREETING", targetKey: `${c.today.slice(0, 4)}:${k.id}:${g.id}`, to: g.phone, templateName: c.rule.templateName,
        msg: birthdayMsg({ guardian: g.name, child: firstName(k.fullName), tenant: c.tenantName }), relatedType: "Child", relatedId: k.id, fetchImpl: c.fetchImpl });
      tally(counts, r.outcome, r.reason);
    }
  }
  return counts;
}

// ---------- Encuesta después del evento (mañana; comercial: exige consentimiento) ----------
async function surveys(c: Ctx): Promise<Counts> {
  const counts = newCounts();
  if (!(await whatsappReady(c, counts))) return counts;
  const url = String(c.rule.params.surveyUrl ?? "");
  const reservations = await db.reservation.findMany({ where: { tenantId: c.tenantId, status: "COMPLETED", date: addDays(c.today, -1) }, select: { id: true, serviceType: true, childId: true, contactName: true, contactPhone: true }, take: 200 });
  if (reservations.length === 0) return counts;
  const byChild = await guardiansByChild(c.tenantId, unique(reservations.flatMap((r) => (r.childId ? [r.childId] : []))), { marketing: true });
  // Reservas sin menor: se busca al apoderado por el teléfono de contacto (últimos 9 dígitos) y se exige el mismo consentimiento
  const digits = unique(reservations.filter((r) => !r.childId && r.contactPhone).map((r) => r.contactPhone!.replace(/\D/g, "").slice(-9)).filter((d) => d.length === 9));
  const byPhone = new Map<string, Contact>();
  if (digits.length) for (const g of await db.guardian.findMany({ where: { tenantId: c.tenantId, phoneDigits: { in: digits }, marketingConsent: true, marketingRevokedAt: null }, select: { id: true, fullName: true, phoneDigits: true } })) if (g.phoneDigits) byPhone.set(g.phoneDigits, { id: g.id, name: firstName(g.fullName) || "familia", phone: g.phoneDigits });
  for (const r of reservations) {
    if (!timeLeft(c)) { counts.truncated = true; break; }
    const gs = r.childId ? byChild.get(r.childId) ?? [] : (() => { const g = byPhone.get((r.contactPhone ?? "").replace(/\D/g, "").slice(-9)); return g ? [g] : []; })();
    if (gs.length === 0) { tally(counts, "SKIPPED", "Sin apoderado con consentimiento y teléfono"); continue; }
    for (const g of gs) {
      const out = await sendWhatsApp({ tenantId: c.tenantId, ruleKey: "POST_EVENT_SURVEY", targetKey: `${r.id}:${g.id}`, to: g.phone, templateName: c.rule.templateName,
        msg: surveyMsg({ contact: g.name, service: SERVICE_LABEL[r.serviceType], tenant: c.tenantName, url }), relatedType: "Reservation", relatedId: r.id, fetchImpl: c.fetchImpl });
      tally(counts, out.outcome, out.reason);
    }
  }
  return counts;
}

// ---------- Reporte semanal al propietario (lunes por la mañana; por correo) ----------
async function weekly(c: Ctx): Promise<Counts | null> {
  const w = weeklyWindow(c.today);
  if (!w) return null;                                              // no es lunes: nada que hacer (y no se anota un resumen vacío)
  const counts = newCounts();
  if (!emailConfigured()) { tally(counts, "SKIPPED", "Correo transaccional no configurado (Resend)"); return counts; }
  const owners = await db.user.findMany({ where: { tenantId: c.tenantId, role: "OWNER", isActive: true }, select: { id: true, email: true } });
  if (owners.length === 0) { tally(counts, "SKIPPED", "Sin propietario activo"); return counts; }
  const rep = await getReport(c.tenantId, w.from, w.to, "DAY");
  const mail = weeklyEmail({ tenant: c.tenantName, from: w.from, to: w.to, incomeCents: rep.income.totalCents, expensesCents: rep.expenses.totalCents, profitCents: rep.profitCents, salesCount: rep.income.salesCount, receivableCents: rep.receivableCents });
  for (const o of owners) {
    const key = `${w.from}:${o.id}`;
    try {
      if (!(await claim(c.tenantId, "WEEKLY_OWNER_REPORT", key))) { tally(counts, "ALREADY"); continue; }
      const r = await sendEmail({ to: o.email, ...mail, idempotencyKey: `weekly-${c.tenantId}-${key}` }, c.emailFetch);
      if (r.ok) { await markSent(c.tenantId, "WEEKLY_OWNER_REPORT", key); tally(counts, "SENT"); }
      else { await release(c.tenantId, "WEEKLY_OWNER_REPORT", key); tally(counts, "FAILED", r.reason === "NOT_CONFIGURED" ? "Correo no configurado" : "El proveedor de correo rechazó el envío"); }
    } catch { await release(c.tenantId, "WEEKLY_OWNER_REPORT", key).catch(() => undefined); tally(counts, "FAILED", "Error interno al enviar"); }
  }
  return counts;
}

const HANDLERS: Partial<Record<RuleKey, (c: Ctx) => Promise<Counts | null>>> = {
  DAILY_PARENT_REPORT: dailyReport, TUITION_REMINDER: tuition, BIRTHDAY_GREETING: birthdays, POST_EVENT_SURVEY: surveys, WEEKLY_OWNER_REPORT: weekly,
};

export type RunSummary = { slot: Slot | "frequent"; date: string; skipped?: "MIGRATION_0021_PENDING"; tenants: number; results: { tenantId: string; rule: RuleKey; summary: string }[] };

/** Cron diario: «morning» (mensualidades, cumpleaños, encuestas, reporte semanal) o «evening» (reporte diario de guardería). */
export async function runSlot(slot: Slot, o: RunOptions = {}): Promise<RunSummary> {
  const now = o.now ?? new Date(), today = limaDate(now);
  if (!(await automationsReady())) return { slot, date: today, skipped: "MIGRATION_0021_PENDING", tenants: 0, results: [] };
  const deadline = Date.now() + (o.budgetMs ?? 50_000);
  const all = await enabledRules(rulesForSlot(slot).map((r) => r.key));
  const out: RunSummary = { slot, date: today, tenants: new Set(all.map((a) => a.tenantId)).size, results: [] };
  for (const e of all) {
    const def = ruleDef(e.rule.key);
    if (!ruleAvailable(e.modules, def)) continue;                     // módulo/plan no contratado: nada que hacer
    if (Date.now() >= deadline) { out.results.push({ tenantId: e.tenantId, rule: e.rule.key, summary: "Pendiente: se agotó el tiempo de esta ejecución" }); continue; }
    try {
      const counts = await HANDLERS[e.rule.key]?.({ tenantId: e.tenantId, tenantName: e.tenantName, rule: e.rule, today, now, fetchImpl: o.fetchImpl, emailFetch: o.emailFetch, deadline });
      if (!counts) continue;
      const summary = summarize(counts);
      await recordRun(e.tenantId, e.rule.key, summary);
      out.results.push({ tenantId: e.tenantId, rule: e.rule.key, summary });
    } catch (err) {
      console.error("[automations] regla falló:", e.rule.key, err instanceof Error ? err.name : "error");   // sin datos de personas
      const summary = "Error interno: revisa los registros del servidor";
      await recordRun(e.tenantId, e.rule.key, summary).catch(() => undefined);
      out.results.push({ tenantId: e.tenantId, rule: e.rule.key, summary });
    }
  }
  if (slot === "morning") await purgeOldRuns(now).catch(() => undefined);
  return out;
}

// ---------- Alerta «faltan N minutos» (frecuente: Vercel Pro o invocación externa/manual) ----------
export async function runTimeAlerts(o: RunOptions = {}): Promise<RunSummary> {
  const now = o.now ?? new Date(), today = limaDate(now);
  if (!(await automationsReady())) return { slot: "frequent", date: today, skipped: "MIGRATION_0021_PENDING", tenants: 0, results: [] };
  const deadline = Date.now() + (o.budgetMs ?? 50_000);
  const all = await enabledRules(["TIME_ALERT"]);
  const out: RunSummary = { slot: "frequent", date: today, tenants: all.length, results: [] };
  for (const e of all) {
    if (!ruleAvailable(e.modules, ruleDef("TIME_ALERT"))) continue;
    const c: Ctx = { tenantId: e.tenantId, tenantName: e.tenantName, rule: e.rule, today, now, fetchImpl: o.fetchImpl, deadline };
    const counts = newCounts();
    try {
      const cfg = await loadActive(e.tenantId);
      if (!cfg) { tally(counts, "SKIPPED", "WhatsApp no está configurado o activo"); }
      else {
        const p = e.rule.params as { recipient: "GUARDIAN" | "INTERNAL"; internalPhone: string; windowMinutes: number };
        const open = await db.playgroundSession.findMany({ where: { tenantId: e.tenantId, status: "OPEN" }, select: { id: true, childId: true, braceletCode: true, checkInAt: true, contractedMinutes: true }, take: 500 });
        const due = open.map((s) => ({ s, t: timeAlertDue(s, now, p.windowMinutes) })).filter((x) => x.t.due);
        if (due.length > 0) {
          const ids = unique(due.map((x) => x.s.childId));
          const [kids, guardians] = await Promise.all([db.child.findMany({ where: { tenantId: e.tenantId, id: { in: ids } }, select: { id: true, fullName: true } }), p.recipient === "GUARDIAN" ? guardiansByChild(e.tenantId, ids, { marketing: false }) : Promise.resolve(new Map<string, Contact[]>())]);
          const name = new Map(kids.map((k) => [k.id, firstName(k.fullName)]));
          const internalPhone = p.internalPhone || cfg.ownerAlertPhone || "";
          for (const { s, t } of due) {
            if (!timeLeft(c)) { counts.truncated = true; break; }
            const targets: Contact[] = p.recipient === "INTERNAL" ? (internalPhone ? [{ id: "INTERNAL", name: "equipo", phone: internalPhone }] : []) : guardians.get(s.childId) ?? [];
            if (targets.length === 0) { tally(counts, "SKIPPED", p.recipient === "INTERNAL" ? "Sin teléfono del equipo configurado" : "Sin apoderado con teléfono"); continue; }
            for (const g of targets) {
              // la clave incluye los minutos contratados: si amplían el tiempo, la sesión puede volver a avisar al acercarse el nuevo final
              const r = await sendWhatsApp({ tenantId: e.tenantId, ruleKey: "TIME_ALERT", targetKey: `${s.id}:${s.contractedMinutes}:${g.id}`, to: g.phone, templateName: e.rule.templateName,
                msg: timeAlertMsg({ recipient: g.name, child: name.get(s.childId) ?? "el menor", minutes: t.minutesLeft, bracelet: s.braceletCode, tenant: e.tenantName }), relatedType: "PlaygroundSession", relatedId: s.id, fetchImpl: o.fetchImpl });
              tally(counts, r.outcome, r.reason);
            }
          }
        }
      }
      const summary = summarize(counts);
      if (counts.sent + counts.failed + counts.skipped + counts.already > 0) await recordRun(e.tenantId, "TIME_ALERT", summary);
      out.results.push({ tenantId: e.tenantId, rule: "TIME_ALERT", summary });
    } catch (err) {
      console.error("[automations] alerta de tiempo falló:", err instanceof Error ? err.name : "error");
      out.results.push({ tenantId: e.tenantId, rule: "TIME_ALERT", summary: "Error interno: revisa los registros del servidor" });
    }
  }
  return out;
}

