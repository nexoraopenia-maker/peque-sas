"use server";
import { revalidatePath } from "next/cache";
import { requireModule, requirePermission } from "@/lib/rbac";
import { done, doneOk } from "@/lib/utils/flow";
import { audit } from "@/lib/audit";
import { IncidentError, editDescription, markParentNotified, saveDetail, sendParentNotice } from "@/lib/incidents/service";
import { cleanDescription, isSeverity, type IncidentKind } from "@/lib/incidents/pure";

const BACK = "/incidents";

/** Cada tipo de incidencia exige su módulo y su permiso (el propietario de un cliente sin guardería no toca las de guardería). */
async function ctx(kind: string) {
  if (kind === "PLAYGROUND") { await requireModule("PLAYGROUND"); return { ...(await requirePermission("playground:use")), kind: "PLAYGROUND" as IncidentKind }; }
  if (kind === "DAYCARE") { await requireModule("DAYCARE"); return { ...(await requirePermission("daycare:attendance")), kind: "DAYCARE" as IncidentKind }; }
  return done(BACK, "Tipo de incidencia no válido");
}
const fail = (e: unknown): never => { if (e instanceof IncidentError) done(BACK, e.message); throw e; };

/** Corrige la descripción (queda el historial), la gravedad y el seguimiento. Nunca se borra una incidencia. */
export async function updateIncidentAction(form: FormData) {
  const { user, tenantId, kind } = await ctx(String(form.get("kind") ?? ""));
  const id = String(form.get("id") ?? "");
  const d = cleanDescription(form.get("description"));
  if (!d.ok) done(BACK, d.error);
  const sev = String(form.get("severity") ?? "");
  try {
    const changed = await editDescription(tenantId, user.id, kind, id, d.text);
    await saveDetail(tenantId, user.id, kind, id, { severity: isSeverity(sev) ? sev : undefined, followUp: String(form.get("followUp") ?? "") });
    // Sin el texto de la incidencia en la auditoría (dato de un menor)
    await audit({ tenantId, actorId: user.id, action: "incident.update", entity: kind === "PLAYGROUND" ? "PlaygroundIncident" : "DaycareIncident", entityId: id, metadata: { descriptionChanged: changed, severity: isSeverity(sev) ? sev : null } });
  } catch (e) { fail(e); }
  revalidatePath(BACK);
  doneOk(BACK, "Incidencia actualizada.");
}

/** «Ya avisé al apoderado» por teléfono o en persona: queda registrado quién y cuándo. */
export async function markIncidentNotifiedAction(form: FormData) {
  const { user, tenantId, kind } = await ctx(String(form.get("kind") ?? ""));
  const id = String(form.get("id") ?? "");
  try { await markParentNotified(tenantId, user.id, kind, id); } catch (e) { fail(e); }
  await audit({ tenantId, actorId: user.id, action: "incident.notified.manual", entity: kind === "PLAYGROUND" ? "PlaygroundIncident" : "DaycareIncident", entityId: id });
  revalidatePath(BACK);
  doneOk(BACK, "Aviso al apoderado registrado.");
}

/** «Avisar por WhatsApp»: exige la regla «Aviso de incidencia al apoderado» encendida; el mensaje no cuenta lo ocurrido. */
export async function sendIncidentNoticeAction(form: FormData) {
  const { user, tenantId, kind } = await ctx(String(form.get("kind") ?? ""));
  const id = String(form.get("id") ?? "");
  let r: Awaited<ReturnType<typeof sendParentNotice>>;
  try { r = await sendParentNotice(tenantId, user.id, kind, id); } catch (e) { return fail(e); }
  await audit({ tenantId, actorId: user.id, action: "incident.notified.whatsapp", entity: kind === "PLAYGROUND" ? "PlaygroundIncident" : "DaycareIncident", entityId: id, metadata: { sent: r.sent } });
  revalidatePath(BACK);
  if (r.failure) done(BACK, `No se pudo avisar por WhatsApp: ${r.failure}`);
  doneOk(BACK, r.sent > 0 ? `Aviso enviado a ${r.sent} apoderado(s) y registrado.` : "El aviso ya se había enviado a los apoderados.");
}
