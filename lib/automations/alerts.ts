import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { loadActive, type Fetch } from "@/lib/whatsapp/service";
import { automationsReady, loadRule } from "./store";
import { firstName, ruleAvailable, ruleDef, type RuleKey } from "./rules";
import { incidentAlertMsg, pickupDeniedMsg, type Msg } from "./messages";
import { sendWhatsApp } from "./send";
import { INCIDENT_TYPE_LABEL, SEVERITY_LABEL, severityAtLeast, type IncidentType, type Severity } from "@/lib/incidents/pure";

const hhmm = (d: Date) => new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);

/**
 * Alertas al PROPIETARIO (teléfono de la configuración de WhatsApp). Se llaman con `after()` después de guardar el hecho: nunca impiden ni
 * retrasan el registro y nunca lanzan. Solo con la regla encendida, los módulos contratados y WhatsApp activo; sin plantilla aprobada, el texto
 * libre solo llega si el propietario escribió en las últimas 24 h (si no, se omite con su motivo; no se simula).
 * Los mensajes no incluyen lo ocurrido: solo menor (primer nombre), tipo y gravedad.
 */
async function ownerAlert(tenantId: string, key: RuleKey, targetKey: string, build: (tenantName: string, child: (id: string) => Promise<string>) => Promise<Msg | null>, related: { type: string; id: string }, fetchImpl?: Fetch, gate?: (params: Record<string, boolean | number | string>) => boolean): Promise<{ sent: number }> {
  try {
    if (!(await automationsReady()) || !(await tableExists("PickupEvent"))) return { sent: 0 };    // 0021/0022 pendientes: sin reglas, sin alertas, sin errores
    const rule = await loadRule(tenantId, key);
    if (!rule?.enabled || (gate && !gate(rule.params))) return { sent: 0 };
    const t = await db.tenant.findFirst({ where: { id: tenantId, status: { in: ["ACTIVE", "DEMO"] } }, select: { name: true, modules: true } });
    if (!t || !ruleAvailable(t.modules, ruleDef(key))) return { sent: 0 };
    const cfg = await loadActive(tenantId);
    if (!cfg?.ownerAlertPhone) return { sent: 0 };
    const msg = await build(t.name, async (id) => firstName((await db.child.findFirst({ where: { id, tenantId }, select: { fullName: true } }))?.fullName ?? "") || "un menor");
    if (!msg) return { sent: 0 };
    const r = await sendWhatsApp({ tenantId, ruleKey: key, targetKey, to: cfg.ownerAlertPhone, templateName: rule.templateName, msg, relatedType: related.type, relatedId: related.id, fetchImpl });
    return { sent: r.outcome === "SENT" ? 1 : 0 };
  } catch (e) {
    console.error("[automations] alerta al propietario falló:", key, e instanceof Error ? e.name : "error");
    return { sent: 0 };
  }
}

export const notifyPickupDenied = (i: { tenantId: string; eventId: string; childId: string; personName: string | null; at?: Date; fetchImpl?: Fetch }) =>
  ownerAlert(i.tenantId, "PICKUP_DENIED_ALERT", i.eventId, async (tenant, child) =>
    pickupDeniedMsg({ tenant, child: await child(i.childId), person: i.personName?.trim() || "una persona no identificada", time: hhmm(i.at ?? new Date()) }),
  { type: "PickupEvent", id: i.eventId }, i.fetchImpl);

export const notifyIncidentAlert = (i: { tenantId: string; kind: "PLAYGROUND" | "DAYCARE"; incidentId: string; childId: string; type: IncidentType; severity: Severity; fetchImpl?: Fetch }) =>
  ownerAlert(i.tenantId, "INCIDENT_ALERT", `${i.kind}:${i.incidentId}`, async (tenant, child) =>
    incidentAlertMsg({ tenant, child: await child(i.childId), type: INCIDENT_TYPE_LABEL[i.type], severity: SEVERITY_LABEL[i.severity].toLowerCase() }),
  { type: i.kind === "PLAYGROUND" ? "PlaygroundIncident" : "DaycareIncident", id: i.incidentId }, i.fetchImpl, (p) => severityAtLeast(i.severity, p.minSeverity === "MEDIUM" ? "MEDIUM" : "HIGH"));
