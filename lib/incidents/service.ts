import "server-only";
import { db } from "@/lib/db";
import { tenantDb } from "@/lib/db/tenant";
import { tableExists } from "@/lib/db/schema";
import { limaDate } from "@/lib/utils/date";
import { retryBusy, type Tx } from "@/lib/billing/service";
import { firstName } from "@/lib/automations/rules";
import { incidentNoticeMsg } from "@/lib/automations/messages";
import { guardiansByChild, sendWhatsApp } from "@/lib/automations/send";
import { loadRule } from "@/lib/automations/store";
import { ruleAvailable, ruleDef } from "@/lib/automations/rules";
import type { Fetch } from "@/lib/whatsapp/service";
import { loadActive } from "@/lib/whatsapp/service";
import { INCIDENT_TYPE_LABEL, severityOf, type IncidentKind, type IncidentType, type Severity } from "./pure";

/**
 * Incidencias de ludoteca y guardería con gravedad, aviso al apoderado e historial de ediciones. Los datos nuevos viven en tablas de la
 * migración 0022: sin ella, las incidencias siguen listándose (gravedad «Leve», sin aviso registrado) y las acciones nuevas explican qué falta.
 */
export class IncidentError extends Error {}
export const detailReady = () => tableExists("IncidentDetail");
const MIGRATION_HINT = "Falta aplicar la migración 0022 en la base de datos: esta función aún no está disponible";

export type IncidentRow = {
  kind: IncidentKind; id: string; childId: string; childName: string; type: IncidentType; description: string; at: Date; date: string;
  severity: Severity; notifiedAt: Date | null; notifyMethod: "WHATSAPP" | "MANUAL" | null; followUp: string | null; revisions: number;
};

async function find(tenantId: string, kind: IncidentKind, id: string) {
  const tdb = tenantDb(tenantId);
  const r = kind === "PLAYGROUND" ? await tdb.playgroundIncident.findFirst({ where: { id } }) : await tdb.daycareIncident.findFirst({ where: { id } });
  if (!r) throw new IncidentError("Incidencia no encontrada");
  return r as { id: string; childId: string; type: IncidentType; description: string; createdAt: Date };
}

/** Lista unificada (las más recientes primero) de los tipos pedidos, siempre dentro del establecimiento. */
export async function listIncidents(tenantId: string, kinds: IncidentKind[], o: { severity?: Severity; pendingNotice?: boolean; limit?: number } = {}): Promise<IncidentRow[]> {
  const limit = Math.min(o.limit ?? 100, 200);
  const raw: { kind: IncidentKind; id: string; childId: string; type: IncidentType; description: string; createdAt: Date; date: string }[] = [];
  if (kinds.includes("PLAYGROUND")) for (const r of await db.playgroundIncident.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: limit })) raw.push({ kind: "PLAYGROUND", id: r.id, childId: r.childId, type: r.type, description: r.description, createdAt: r.createdAt, date: limaDate(r.createdAt) });
  if (kinds.includes("DAYCARE")) for (const r of await db.daycareIncident.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: limit })) raw.push({ kind: "DAYCARE", id: r.id, childId: r.childId, type: r.type, description: r.description, createdAt: r.createdAt, date: r.date });
  const ready = await detailReady();
  const ids = raw.map((r) => r.id);
  const [children, details, revs, daycareNotified] = await Promise.all([
    db.child.findMany({ where: { tenantId, id: { in: [...new Set(raw.map((r) => r.childId))] } }, select: { id: true, fullName: true } }),
    ready ? db.incidentDetail.findMany({ where: { tenantId, incidentId: { in: ids } } }) : Promise.resolve([]),
    ready ? db.incidentRevision.groupBy({ by: ["kind", "incidentId"], where: { tenantId, incidentId: { in: ids } }, _count: { _all: true } }) : Promise.resolve([]),
    kinds.includes("DAYCARE") ? db.daycareIncident.findMany({ where: { tenantId, id: { in: ids }, parentNotified: true }, select: { id: true } }) : Promise.resolve([]),
  ]);
  const name = new Map(children.map((c) => [c.id, c.fullName]));
  const det = new Map(details.map((d) => [`${d.kind}:${d.incidentId}`, d]));
  const rv = new Map(revs.map((r) => [`${r.kind}:${r.incidentId}`, r._count._all]));
  const declared = new Set(daycareNotified.map((d) => d.id));       // casilla «se avisó» del formulario anterior
  const rows: IncidentRow[] = raw.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map((r) => {
    const d = det.get(`${r.kind}:${r.id}`);
    return { kind: r.kind, id: r.id, childId: r.childId, childName: name.get(r.childId) ?? "—", type: r.type, description: r.description, at: r.createdAt, date: r.date, severity: severityOf(d?.severity),
      notifiedAt: d?.parentNotifiedAt ?? null, notifyMethod: (d?.parentNoticeMethod as "WHATSAPP" | "MANUAL" | null) ?? (r.kind === "DAYCARE" && declared.has(r.id) ? "MANUAL" : null), followUp: d?.followUp ?? null, revisions: rv.get(`${r.kind}:${r.id}`) ?? 0 };
  });
  return rows.filter((r) => (!o.severity || r.severity === o.severity) && (!o.pendingNotice || (!r.notifiedAt && !r.notifyMethod))).slice(0, limit);
}

/** Guarda (o corrige) la gravedad y el seguimiento. Sin la migración no hay dónde guardarlos: se omite sin error. */
export async function saveDetail(tenantId: string, userId: string, kind: IncidentKind, incidentId: string, v: { severity?: Severity; followUp?: string | null }): Promise<boolean> {
  if (!(await detailReady())) return false;
  await db.incidentDetail.upsert({
    where: { tenantId_kind_incidentId: { tenantId, kind, incidentId } },
    create: { tenantId, kind, incidentId, severity: v.severity ?? "LOW", followUp: v.followUp?.trim().slice(0, 500) || null, updatedById: userId },
    update: { ...(v.severity ? { severity: v.severity } : {}), ...(v.followUp !== undefined ? { followUp: v.followUp?.trim().slice(0, 500) || null } : {}), updatedById: userId },
  });
  return true;
}

/** Edita la descripción guardando ANTES la versión anterior en el historial inmutable (misma transacción). Nunca se borra una incidencia. */
export async function editDescription(tenantId: string, userId: string, kind: IncidentKind, id: string, description: string): Promise<boolean> {
  if (!(await detailReady())) throw new IncidentError(MIGRATION_HINT);
  const cur = await find(tenantId, kind, id);
  if (cur.description === description) return false;
  await retryBusy(() => db.$transaction(async (tx: Tx) => {
    await tx.incidentRevision.create({ data: { tenantId, kind, incidentId: id, previousDescription: cur.description, editedById: userId } });
    const r = kind === "PLAYGROUND"
      ? await tx.playgroundIncident.updateMany({ where: { id, tenantId, description: cur.description }, data: { description } })
      : await tx.daycareIncident.updateMany({ where: { id, tenantId, description: cur.description }, data: { description } });
    if (r.count !== 1) throw new IncidentError("La incidencia cambió mientras la editabas: vuelve a abrirla");
  }));
  return true;
}

async function markNotified(tenantId: string, userId: string, kind: IncidentKind, id: string, method: "WHATSAPP" | "MANUAL") {
  const now = new Date();
  await db.incidentDetail.upsert({
    where: { tenantId_kind_incidentId: { tenantId, kind, incidentId: id } },
    create: { tenantId, kind, incidentId: id, parentNotifiedAt: now, parentNotifiedById: userId, parentNoticeMethod: method, updatedById: userId },
    update: { parentNotifiedAt: now, parentNotifiedById: userId, parentNoticeMethod: method, updatedById: userId },
  });
  if (kind === "DAYCARE") await db.daycareIncident.updateMany({ where: { id, tenantId }, data: { parentNotified: true } });   // el portal ya lee esta casilla
}

/** «Ya avisé al apoderado» (llamada o en persona): queda registrado quién y cuándo. */
export async function markParentNotified(tenantId: string, userId: string, kind: IncidentKind, id: string) {
  if (!(await detailReady())) throw new IncidentError(MIGRATION_HINT);
  await find(tenantId, kind, id);
  await markNotified(tenantId, userId, kind, id, "MANUAL");
}

/**
 * «Avisar por WhatsApp»: exige la regla INCIDENT_PARENT_NOTICE encendida (y el módulo de Automatizaciones). El mensaje NO cuenta lo ocurrido.
 * Idempotente por incidencia y apoderado. Devuelve cuántos apoderados recibieron el aviso o el motivo por el que no salió.
 */
export async function sendParentNotice(tenantId: string, userId: string, kind: IncidentKind, id: string, fetchImpl?: Fetch): Promise<{ sent: number; failure?: string }> {
  if (!(await detailReady())) throw new IncidentError(MIGRATION_HINT);
  const inc = await find(tenantId, kind, id);
  const rule = await loadRule(tenantId, "INCIDENT_PARENT_NOTICE");
  const t = await db.tenant.findFirst({ where: { id: tenantId }, select: { name: true, modules: true } });
  if (!rule?.enabled || !t || !ruleAvailable(t.modules, ruleDef("INCIDENT_PARENT_NOTICE"))) throw new IncidentError("El aviso por WhatsApp no está habilitado: enciéndelo en Configuración › Automatizaciones");
  if (!(await loadActive(tenantId))) throw new IncidentError("WhatsApp no está configurado o activo");
  const child = await db.child.findFirst({ where: { id: inc.childId, tenantId }, select: { fullName: true } });
  const gs = (await guardiansByChild(tenantId, [inc.childId], { marketing: false })).get(inc.childId) ?? [];
  if (!child || gs.length === 0) return { sent: 0, failure: "El menor no tiene apoderado con teléfono registrado" };
  let sent = 0, already = 0, failure: string | undefined;
  for (const g of gs) {
    const r = await sendWhatsApp({ tenantId, ruleKey: "INCIDENT_PARENT_NOTICE", targetKey: `${kind}:${id}:${g.id}`, to: g.phone, templateName: rule.templateName,
      msg: incidentNoticeMsg({ guardian: g.name, child: firstName(child.fullName), type: INCIDENT_TYPE_LABEL[inc.type], tenant: t.name }), relatedType: kind === "PLAYGROUND" ? "PlaygroundIncident" : "DaycareIncident", relatedId: id, fetchImpl });
    if (r.outcome === "SENT") sent++; else if (r.outcome === "ALREADY") already++; else failure = r.reason;
  }
  if (sent > 0) await markNotified(tenantId, userId, kind, id, "WHATSAPP");
  return { sent, failure: sent + already === 0 ? failure ?? "No se pudo enviar" : undefined };
}
