import { formatSoles } from "@/lib/billing/money";
import { dmy, periodLabel, tuitionSituation, type TuitionKind } from "./rules";

/**
 * Mensajes de cada regla (PURO). «vars» son las variables de la plantilla de Meta, en orden; «text» es el texto libre de respaldo
 * (solo se entrega si el apoderado escribió en las últimas 24 h; sin plantilla aprobada, WhatsApp no deja iniciar la conversación).
 * Datos mínimos: solo el primer nombre del menor, nunca documentos, notas libres ni datos médicos.
 */
export type Msg = { vars: string[]; text: string };

export const entryExitMsg = (i: { guardian: string; child: string; kind: "ENTRY" | "EXIT"; time: string; tenant: string }): Msg => {
  const verb = i.kind === "ENTRY" ? "ingresó" : "salió";
  return { vars: [i.guardian, i.child, verb, i.time, i.tenant], text: `Hola ${i.guardian}, ${i.child} ${verb} ${i.kind === "ENTRY" ? "a" : "de"} ${i.tenant} a las ${i.time}.` };
};

export const dailyReportMsg = (i: { guardian: string; child: string; summary: string; tenant: string }): Msg =>
  ({ vars: [i.guardian, i.child, i.summary, i.tenant], text: `Hola ${i.guardian}, resumen de hoy de ${i.child} en ${i.tenant}: ${i.summary}.` });

export const tuitionMsg = (i: { guardian: string; child: string; period: string; amountCents: number; dueDate: string; kind: TuitionKind; offset: number }): Msg => {
  const sit = tuitionSituation(i.kind, i.offset), amount = formatSoles(i.amountCents), due = dmy(i.dueDate), per = periodLabel(i.period);
  return { vars: [i.guardian, i.child, per, amount, due, sit], text: `Hola ${i.guardian}, la mensualidad de ${i.child} (${per}) por ${amount} ${sit} (${due}).` };
};

export const birthdayMsg = (i: { guardian: string; child: string; tenant: string }): Msg =>
  ({ vars: [i.guardian, i.child, i.tenant], text: `Hola ${i.guardian}, ¡${i.child} cumple años hoy! Desde ${i.tenant} le deseamos un día muy feliz.` });

export const surveyMsg = (i: { contact: string; service: string; tenant: string; url: string }): Msg => {
  const tail = i.url || "responde a este mensaje";
  return { vars: [i.contact, i.service, i.tenant, tail], text: `Hola ${i.contact}, gracias por elegir ${i.tenant} para su ${i.service}. ¿Cómo estuvo todo? ${i.url ? `Cuéntanos aquí: ${i.url}` : "Responde a este mensaje."}` };
};

export const timeAlertMsg = (i: { recipient: string; child: string; minutes: number; bracelet: string; tenant: string }): Msg =>
  ({ vars: [i.recipient, i.child, String(i.minutes), i.bracelet, i.tenant], text: `Hola ${i.recipient}, a ${i.child} (pulsera ${i.bracelet}) le quedan ${i.minutes} min en ${i.tenant}.` });

export const pickupDeniedMsg = (i: { tenant: string; child: string; person: string; time: string }): Msg =>
  ({ vars: [i.tenant, i.child, i.person, i.time], text: `Alerta en ${i.tenant}: se denegó el retiro de ${i.child} a ${i.person} a las ${i.time}. Revisa la bitácora de retiros.` });

export const incidentAlertMsg = (i: { tenant: string; child: string; type: string; severity: string }): Msg =>
  ({ vars: [i.tenant, i.child, i.type, i.severity], text: `Alerta en ${i.tenant}: incidencia ${i.type} (${i.severity}) de ${i.child}. Revisa Incidencias.` });

/** No cuenta lo ocurrido (dato de un menor por WhatsApp): invita a llamar o a ver el portal. */
export const incidentNoticeMsg = (i: { guardian: string; child: string; type: string; tenant: string }): Msg =>
  ({ vars: [i.guardian, i.child, i.type, i.tenant], text: `Hola ${i.guardian}, hubo una incidencia (${i.type}) con ${i.child} en ${i.tenant}. Te contamos los detalles por llamada o en el portal.` });

// ---------- Correo semanal al propietario ----------
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export type WeeklyData = { tenant: string; from: string; to: string; incomeCents: number; expensesCents: number; profitCents: number; salesCount: number; receivableCents: number };

/** Distingue ingresos, gastos y utilidad (no mezcla cobros con utilidad). Sin datos de menores. */
export function weeklyEmail(d: WeeklyData): { subject: string; text: string; html: string } {
  const rows: [string, string][] = [
    ["Ingresos", formatSoles(d.incomeCents)], ["Gastos", formatSoles(d.expensesCents)], ["Utilidad", formatSoles(d.profitCents)],
    ["Ventas registradas", String(d.salesCount)], ["Por cobrar (reservas con saldo)", formatSoles(d.receivableCents)],
  ];
  const range = `${dmy(d.from)} al ${dmy(d.to)}`;
  const subject = `Resumen semanal de ${d.tenant} (${range})`;
  const text = `Resumen semanal de ${d.tenant}\nSemana del ${range} (hora de Lima)\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nDetalle y exportación en la sección Reportes de PequesSaaS.\nPuedes apagar este correo en Configuración › Automatizaciones.`;
  const html = `<p><b>Resumen semanal de ${esc(d.tenant)}</b><br>Semana del ${esc(range)} (hora de Lima)</p><table cellpadding="6" style="border-collapse:collapse">${rows.map(([k, v]) => `<tr><td style="border-bottom:1px solid #ddd">${esc(k)}</td><td style="border-bottom:1px solid #ddd;text-align:right"><b>${esc(v)}</b></td></tr>`).join("")}</table><p>Detalle y exportación en la sección Reportes de PequesSaaS. Puedes apagar este correo en Configuración › Automatizaciones.</p>`;
  return { subject, text, html };
}
