"use server";
import { revalidatePath } from "next/cache";
import { requireModule, requirePermission } from "@/lib/rbac";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { isDateString } from "@/lib/utils/date";
import { done, doneOk } from "@/lib/utils/flow";
import { logDenied } from "@/lib/safety/denied";
import { tenantDb } from "@/lib/db/tenant";
import { authorizedPickupSchema } from "@/lib/validation/schemas";
import { audit } from "@/lib/audit";

type State = { error?: string; ok?: boolean } | undefined;

export async function addAuthorizedPickupAction(_p: State, form: FormData): Promise<State> {
  const { user, tenantId } = await requirePermission("families:write");
  const parsed = authorizedPickupSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Revisa los datos" };
  const tdb = tenantDb(tenantId);
  if (!(await tdb.child.findFirst({ where: { id: parsed.data.childId } }))) return { error: "Menor no válido" };
  const p = await tdb.authorizedPickup.create({ data: { ...parsed.data, createdById: user.id } as never });
  await audit({ tenantId, actorId: user.id, action: "pickup.authorize", entity: "AuthorizedPickup", entityId: p.id });
  revalidatePath("/families");
  return { ok: true };
}

export async function revokeAuthorizedPickupAction(form: FormData) {
  const { user, tenantId } = await requirePermission("families:write");
  const id = String(form.get("id") ?? "");
  const r = await tenantDb(tenantId).authorizedPickup.updateMany({ where: { id }, data: { isActive: false } });
  if (r.count) await audit({ tenantId, actorId: user.id, action: "pickup.revoke", entity: "AuthorizedPickup", entityId: id });
  revalidatePath("/families");
}

const FAMILIES = "/families";

/**
 * Cambia si un apoderado puede recoger al menor. El vínculo se comprueba dentro del establecimiento de la sesión.
 * Es una acción del núcleo (permiso families:write); no hay módulo asociado porque las familias son núcleo.
 */
export async function setCanPickupAction(form: FormData) {
  const { user, tenantId } = await requirePermission("families:write");
  const childId = String(form.get("childId") ?? ""), guardianId = String(form.get("guardianId") ?? ""), allow = form.get("allow") === "1";
  const r = await tenantDb(tenantId).childGuardian.updateMany({ where: { childId, guardianId }, data: { canPickup: allow } });
  if (r.count !== 1) done(FAMILIES, "Vínculo no encontrado");
  await audit({ tenantId, actorId: user.id, action: allow ? "pickup.guardian.allow" : "pickup.guardian.deny", entity: "Child", entityId: childId, metadata: { guardianId } });
  revalidatePath(FAMILIES);
  doneOk(FAMILIES, allow ? "El apoderado puede recoger al menor." : "El apoderado ya no figura entre quienes pueden recoger.");
}

/** Fija (o quita, con el campo vacío) el último día de vigencia de una persona autorizada. */
export async function setPickupValidityAction(form: FormData) {
  const { user, tenantId } = await requirePermission("families:write");
  const id = String(form.get("id") ?? ""), until = String(form.get("validUntil") ?? "").trim();
  if (until && !isDateString(until)) done(FAMILIES, "Fecha no válida");
  if (!(await tableExists("AuthorizedPickupValidity"))) done(FAMILIES, "Falta aplicar la migración 0022 en la base de datos: aún no se pueden fijar vigencias");
  if (!(await tenantDb(tenantId).authorizedPickup.findFirst({ where: { id, isActive: true } }))) done(FAMILIES, "Persona no encontrada");
  if (until) {
    await db.authorizedPickupValidity.upsert({ where: { tenantId_authorizedPickupId: { tenantId, authorizedPickupId: id } }, create: { tenantId, authorizedPickupId: id, validUntil: until, updatedById: user.id }, update: { validUntil: until, updatedById: user.id } });
  } else await db.authorizedPickupValidity.deleteMany({ where: { tenantId, authorizedPickupId: id } });
  await audit({ tenantId, actorId: user.id, action: "pickup.validity", entity: "AuthorizedPickup", entityId: id, metadata: { until: until || null } });
  revalidatePath(FAMILIES);
  doneOk(FAMILIES, until ? `Autorización vigente hasta el ${until}.` : "Autorización sin vencimiento.");
}

/**
 * «Retiro no autorizado»: el personal registra que alguien intentó retirar al menor y no se entregó. Queda en la bitácora inmutable y,
 * si la regla está encendida, avisa al propietario. Se comprueba que la sesión/asistencia siga abierta y sea de este establecimiento.
 */
export async function denyPickupAction(form: FormData) {
  const source = String(form.get("source") ?? ""), refId = String(form.get("refId") ?? "");
  const personName = String(form.get("personName") ?? "").trim().slice(0, 120), note = String(form.get("note") ?? "").trim().slice(0, 300);
  if (source === "PLAYGROUND") {
    await requireModule("PLAYGROUND");
    const { user, tenantId } = await requirePermission("playground:use");
    const s = await tenantDb(tenantId).playgroundSession.findFirst({ where: { id: refId, status: "OPEN" } });
    if (!s) done("/playground/live", "Sesión no encontrada o ya cerrada");
    await logDenied({ tenantId, userId: user.id, childId: s.childId, source: "PLAYGROUND", refId, personName, note: note || "Retiro no autorizado" });
    revalidatePath("/playground/live");
    doneOk("/playground/live", "Retiro denegado registrado. El menor sigue bajo custodia del centro.");
  }
  if (source === "DAYCARE") {
    await requireModule("DAYCARE");
    const { user, tenantId } = await requirePermission("daycare:attendance");
    const a = await tenantDb(tenantId).daycareAttendance.findFirst({ where: { id: refId, status: "PRESENT", checkOutAt: null } });
    if (!a) done("/daycare", "Registro no encontrado o ya con salida");
    await logDenied({ tenantId, userId: user.id, childId: a.childId, source: "DAYCARE", refId, personName, note: note || "Retiro no autorizado" });
    revalidatePath("/daycare");
    doneOk("/daycare", "Retiro denegado registrado. El menor sigue bajo custodia del centro.");
  }
  done("/dashboard", "Origen no válido");
}
