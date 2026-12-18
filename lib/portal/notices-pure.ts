import { daysBetween, type MembershipState } from "@/lib/memberships/pure";

/**
 * Avisos del portal de padres (V2-7). Se CALCULAN al abrir la página a partir de datos reales: no hay una tabla de avisos ni envíos
 * programados (no se envía nada por WhatsApp ni por correo desde aquí). Función pura: no consulta la base.
 */
export type NoticeLevel = "danger" | "warn" | "info";
export type Notice = { id: string; level: NoticeLevel; text: string; href?: string };

export type NoticeInput = {
  today: string;
  memberships: { id: string; planName: string; state: MembershipState; endsOn: string | null; visitsLeft: number | null; minutesLeft: number | null; creditLeftCents: number | null }[];
  nextSessions: { id: string; workshopName: string; date: string; startTime: string }[];
  pendingWorkshops: { id: string; workshopName: string; priceCents: number }[];
  overdueInvoices: { count: number; cents: number };
};

const ORDER: Record<NoticeLevel, number> = { danger: 0, warn: 1, info: 2 };
const soles = (c: number) => `S/ ${(c / 100).toFixed(2)}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** Margen para avisar que el saldo de una membresía está por acabarse. */
export const LOW_VISITS = 1, LOW_MINUTES = 30, EXPIRED_NOTICE_DAYS = 30;

export function buildNotices(i: NoticeInput, base = ""): Notice[] {
  const out: Notice[] = [];
  if (i.overdueInvoices.count > 0) out.push({ id: "invoices-overdue", level: "danger", text: `Tienes ${plural(i.overdueInvoices.count, "mensualidad vencida", "mensualidades vencidas")} por ${soles(i.overdueInvoices.cents)}. El pago se realiza en el establecimiento.`, href: `${base}/finances` });
  for (const m of i.memberships) {
    const href = `${base}/memberships`;
    if (m.state === "PENDING") out.push({ id: `m-${m.id}-pending`, level: "warn", text: `La membresía «${m.planName}» tiene el pago pendiente: aún no se puede usar.`, href });
    else if (m.state === "EXPIRING" && m.endsOn) { const d = daysBetween(i.today, m.endsOn); out.push({ id: `m-${m.id}-expiring`, level: "warn", text: `La membresía «${m.planName}» vence ${d <= 0 ? "hoy" : d === 1 ? "mañana" : `en ${d} días`} (${m.endsOn}).`, href }); }
    else if (m.state === "EXPIRED" && m.endsOn && daysBetween(m.endsOn, i.today) <= EXPIRED_NOTICE_DAYS) out.push({ id: `m-${m.id}-expired`, level: "danger", text: `La membresía «${m.planName}» venció el ${m.endsOn}. Pide la renovación en el establecimiento.`, href });
    else if (m.state === "USED_UP") out.push({ id: `m-${m.id}-usedup`, level: "warn", text: `La membresía «${m.planName}» ya no tiene saldo.`, href });
    if (m.state === "ACTIVE" || m.state === "EXPIRING") {
      if (m.visitsLeft !== null && m.visitsLeft > 0 && m.visitsLeft <= LOW_VISITS) out.push({ id: `m-${m.id}-lowvisits`, level: "info", text: `A «${m.planName}» le ${m.visitsLeft === 1 ? "queda 1 visita" : `quedan ${m.visitsLeft} visitas`}.`, href });
      if (m.minutesLeft !== null && m.minutesLeft > 0 && m.minutesLeft <= LOW_MINUTES) out.push({ id: `m-${m.id}-lowminutes`, level: "info", text: `A «${m.planName}» le quedan ${m.minutesLeft} minutos.`, href });
    }
  }
  for (const p of i.pendingWorkshops) out.push({ id: `w-${p.id}-pay`, level: "warn", text: `El taller «${p.workshopName}» tiene un pago pendiente de ${soles(p.priceCents)}.`, href: `${base}/workshops` });
  for (const s of i.nextSessions) {
    const d = daysBetween(i.today, s.date);
    if (d === 0 || d === 1) out.push({ id: `s-${s.id}`, level: "info", text: `Taller «${s.workshopName}» ${d === 0 ? "hoy" : "mañana"} a las ${s.startTime}.`, href: `${base}/workshops` });
  }
  return out.sort((a, b) => ORDER[a.level] - ORDER[b.level]);
}
