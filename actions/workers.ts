"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/rbac";
import { BillingError } from "@/lib/billing/errors";
import { createUserWithinLimit, setUserActiveWithinLimit } from "@/lib/plans/limits";
import { workerSchema } from "@/lib/validation/schemas";
import { generateTempPassword, hashPassword } from "@/lib/auth/password";
import { audit, auditChange } from "@/lib/audit";
import { DELETE_CONFIRMATION, isDeleteConfirmed, parseNewPassword, workerEditSchema } from "@/lib/workers/pure";
import { WorkerError, removeWorker, resetWorkerPassword, updateWorker } from "@/lib/workers/service";

type State = { error?: string; created?: { email: string; tempPassword: string } } | undefined;

export async function createWorkerAction(_p: State, form: FormData): Promise<State> {
  const { user, tenantId } = await requirePermission("users:manage");
  const parsed = workerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Revisa los datos del formulario" };

  const tempPassword = generateTempPassword();
  let created;
  try {
    // El tope del plan se verifica y el usuario se crea en la misma transacción (sin carreras)
    created = await createUserWithinLimit(tenantId, { ...parsed.data, passwordHash: await hashPassword(tempPassword) });
  } catch (e) {
    if (e instanceof BillingError) return { error: e.message };
    throw e;
  }
  await audit({ tenantId, actorId: user.id, action: "user.create", entity: "User", entityId: created.id, metadata: { role: created.role } });
  revalidatePath("/settings/users");
  // La contraseña temporal se muestra una sola vez; no se almacena en claro.
  return { created: { email: created.email, tempPassword } };
}

export async function setWorkerActiveAction(form: FormData) {
  const { user, tenantId } = await requirePermission("users:manage");
  const id = String(form.get("id") ?? "");
  const active = form.get("active") === "true";
  if (id === user.id) return;
  let changed = false;
  try { changed = await setUserActiveWithinLimit(tenantId, id, active); }
  catch (e) { if (e instanceof BillingError) redirect(`/settings/users?e=${encodeURIComponent(e.message)}`); throw e; }
  if (changed) await auditChange({ tenantId, actorId: user.id, action: active ? "user.activate" : "user.deactivate", entity: "User", entityId: id, before: { isActive: !active }, after: { isActive: active }, always: true });
  revalidatePath("/settings/users");
}

// ---------- V2-20: editar, restablecer contraseña y eliminar ----------
export type WorkerOpState = { error?: string; ok?: string; tempPassword?: string; email?: string } | undefined;
const pageOf = (id: string) => `/settings/users/${id}`;

/** Cambia nombre y correo del trabajador. Solo `users:manage`; el trabajador debe ser de este establecimiento. */
export async function updateWorkerAction(_p: WorkerOpState, form: FormData): Promise<WorkerOpState> {
  const { user, tenantId } = await requirePermission("users:manage");
  const parsed = workerEditSchema.safeParse({ id: form.get("id"), name: form.get("name"), email: form.get("email") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Revisa los datos del formulario" };
  try {
    const r = await updateWorker(tenantId, user.id, parsed.data);
    await auditChange({ tenantId, actorId: user.id, action: "user.update", entity: "User", entityId: parsed.data.id, before: r.before, after: r.after, metadata: { sessionsClosed: r.emailChanged } });
    revalidatePath("/settings/users"); revalidatePath(pageOf(parsed.data.id));
    return { ok: r.emailChanged ? "Datos guardados. Como cambió el correo, sus sesiones abiertas se cerraron: debe entrar con el correo nuevo." : "Datos guardados." };
  } catch (e) {
    if (e instanceof WorkerError) return { error: e.message };
    throw e;
  }
}

/** Restablece la contraseña (indicada o temporal generada). La temporal se muestra una sola vez; obliga a cambiarla y cierra sus sesiones. */
export async function resetWorkerPasswordAction(_p: WorkerOpState, form: FormData): Promise<WorkerOpState> {
  const { user, tenantId } = await requirePermission("users:manage");
  const id = String(form.get("id") ?? "");
  const pw = parseNewPassword(form.get("password"));
  if (!pw.ok) return { error: pw.error };
  try {
    const r = await resetWorkerPassword(tenantId, user.id, id, pw.password);
    await audit({ tenantId, actorId: user.id, action: "user.password_reset", entity: "User", entityId: id, metadata: { generated: pw.password === null, sessionsClosed: true } });   // nunca la contraseña
    revalidatePath(pageOf(id));
    return { ok: "Contraseña restablecida y sesiones anteriores cerradas. Deberá cambiarla al entrar.", email: r.email, tempPassword: r.tempPassword ?? undefined };
  } catch (e) {
    if (e instanceof WorkerError) return { error: e.message };
    throw e;
  }
}

/** Eliminar la cuenta: borrado definitivo si no tiene historial; si lo tiene, baja con el correo liberado. Exige escribir ELIMINAR. */
export async function removeWorkerAction(_p: WorkerOpState, form: FormData): Promise<WorkerOpState> {
  const { user, tenantId } = await requirePermission("users:manage");
  const id = String(form.get("id") ?? "");
  if (!isDeleteConfirmed(form.get("confirm"))) return { error: `Para eliminar escribe ${DELETE_CONFIRMATION} en el recuadro` };
  let r;
  try { r = await removeWorker(tenantId, user.id, id); }
  catch (e) {
    if (e instanceof WorkerError) return { error: e.message };
    throw e;
  }
  await audit({ tenantId, actorId: user.id, action: r.mode === "DELETED" ? "user.delete" : "user.retire", entity: "User", entityId: id, metadata: { mode: r.mode, role: r.role, name: r.name, email: r.previousEmail, linkedTables: r.historyTables.length } });
  revalidatePath("/settings/users");
  redirect(`/settings/users?ok=${encodeURIComponent(r.mode === "DELETED" ? `Cuenta de ${r.name} eliminada definitivamente` : `${r.name} se dio de baja: conserva su historial y su correo ${r.previousEmail} quedó libre`)}`);
}
