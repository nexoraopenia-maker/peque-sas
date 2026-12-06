"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireSuperAdmin } from "@/lib/rbac";
import { readSession } from "@/lib/auth/session";
import { BillingError } from "@/lib/billing/errors";
import { IMP_COOKIE, endImpersonation, readImpersonation, signImpToken, startImpersonation, type ImpMode } from "@/lib/auth/impersonation";
import { done } from "@/lib/utils/flow";

const text = (f: FormData, k: string) => String(f.get(k) ?? "");
const idOf = (f: FormData, k: string) => text(f, k).replace(/[^\w-]/g, "");

/** Inicia una sesión de soporte: motivo obligatorio, duración y modo elegidos, y confirmación explícita de que todo queda registrado. */
export async function startImpersonationAction(form: FormData) {
  const admin = await requireSuperAdmin();
  const tenantId = idOf(form, "tenantId"), back = `/superadmin/tenants/${tenantId}`;
  if (form.get("ack") !== "on") done(back, "Confirma que entiendes que todo lo que hagas queda registrado");
  let started;
  try {
    started = await startImpersonation({ superAdminId: admin.id, tenantId, userId: idOf(form, "userId"), reason: text(form, "reason"), minutes: Number(text(form, "minutes")), mode: (text(form, "mode") === "WRITE" ? "WRITE" : "READONLY") as ImpMode });
  } catch (e) {
    if (e instanceof BillingError) done(back, e.message);
    throw e;
  }
  const maxAge = Math.max(60, Math.floor((started.expiresAt.getTime() - Date.now()) / 1000));
  (await cookies()).set(IMP_COOKIE, await signImpToken(started.id, (await readSession())?.iat ?? 0, maxAge), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge });
  redirect("/dashboard");
}

/** Termina la sesión de soporte y devuelve al SuperAdmin a la ficha del cliente. Funciona aunque la sesión ya haya vencido. */
export async function endImpersonationAction() {
  const imp = await readImpersonation();
  const jar = await cookies();
  if (!imp) { jar.delete(IMP_COOKIE); redirect("/superadmin/dashboard"); }
  await endImpersonation(imp.id, "MANUAL");
  jar.delete(IMP_COOKIE);
  redirect(`/superadmin/tenants/${imp.tenantId}?ok=${encodeURIComponent("Sesión de soporte terminada")}`);
}
