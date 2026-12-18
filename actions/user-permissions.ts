"use server";
import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/rbac";
import { BillingError } from "@/lib/billing/errors";
import { setUserPermissions, type Desired } from "@/lib/rbac/user-permissions";

type State = { error?: string; ok?: string } | undefined;

/** Solo quien puede gestionar trabajadores (el propietario). El establecimiento sale de la sesión, nunca del formulario. */
export async function saveUserPermissionsAction(userId: string, _p: State, form: FormData): Promise<State> {
  const { user, tenantId } = await requirePermission("users:manage");
  const desired: Desired = {};
  for (const [k, v] of form.entries()) if (k.startsWith("perm:")) desired[k.slice(5)] = String(v) as Desired[string];
  try {
    const r = await setUserPermissions({ tenantId, actor: user, userId, desired });
    revalidatePath(`/settings/users/${userId}/permissions`); revalidatePath("/settings/users");
    return { ok: r.changes ? `Permisos guardados (${r.changes} cambio${r.changes === 1 ? "" : "s"}). Rigen desde la próxima pantalla del trabajador.` : "Sin cambios." };
  } catch (e) {
    if (e instanceof BillingError) return { error: e.message };
    throw e;
  }
}
