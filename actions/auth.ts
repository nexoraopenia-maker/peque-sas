"use server";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/auth/password";
import { cookies } from "next/headers";
import { createSession, destroySession, readSession } from "@/lib/auth/session";
import { IMP_COOKIE, endAllForSuperAdmin, endImpersonation, readImpersonation } from "@/lib/auth/impersonation";
import { loginSchema } from "@/lib/validation/auth";
import { clearLoginFailures, loginKeysFor, loginThrottled, recordLoginFailure } from "@/lib/auth/login-guard";
import { THROTTLED_MESSAGE } from "@/lib/auth/throttle";

const GENERIC = "Credenciales inválidas";

/** Pasos accesorios (p. ej. cerrar sesiones de soporte): si fallan, se registra el error (sin datos) y se sigue; jamás impiden entrar o salir. */
async function safely(fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) { console.error("[auth] paso accesorio falló:", e instanceof Error ? `${e.name}: ${e.message.slice(0, 160)}` : "error desconocido"); }
}
// Hash bcrypt (coste 12) de una contraseña aleatoria descartada: se compara cuando el usuario no existe o está inactivo para que
// la respuesta tarde lo mismo y no revele qué correos existen.
const DUMMY_HASH = "$2b$12$HXZOOyWSEi4vGXLiZ7hNXemiBGMyHTqEo831Srw2zZ.u49qkyUNO.";

export async function loginAction(_prev: { error?: string } | undefined, form: FormData) {
  const parsed = loginSchema.safeParse({ email: form.get("email"), password: form.get("password") });
  const email = parsed.success ? parsed.data.email : String(form.get("email") ?? "").slice(0, 200);
  const keys = await loginKeysFor(email);
  // Límite ANTES de comprobar la contraseña (incluye correos inexistentes: no se revela si la cuenta existe)
  if (await loginThrottled(keys)) return { error: THROTTLED_MESSAGE };
  if (!parsed.success) { await recordLoginFailure(keys); return { error: GENERIC }; }

  const user = await db.user.findUnique({ where: { email: parsed.data.email }, include: { tenant: { select: { status: true, demoExpiresAt: true, suspensionSource: true } } } });
  const valid = await verifyPassword(parsed.data.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !user.isActive || !valid) { await recordLoginFailure(keys); return { error: GENERIC }; }

  // Tras validar la contraseña (no revela nada a quien no la conoce): avisar si el establecimiento no puede operar
  if (user.role !== "SUPERADMIN" && user.tenant) {
    if (user.tenant.status === "SUSPENDED") {
      // Impago: solo el propietario puede entrar (a /billing) para regularizar el pago
      if (user.tenant.suspensionSource === "BILLING") {
        if (user.role !== "OWNER") return { error: "La suscripción de este establecimiento está vencida. El propietario debe regularizar el pago para reactivar el acceso." };
      } else return { error: "El acceso de este establecimiento está suspendido. Contacta a soporte." };
    }
    if (user.tenant.status === "DEMO" && user.tenant.demoExpiresAt && user.tenant.demoExpiresAt < new Date()) return { error: "La demostración de este establecimiento venció. Contacta a soporte." };
  }
  await clearLoginFailures(keys);
  // Un SuperAdmin que inicia sesión no arrastra sesiones de soporte de una sesión anterior
  if (user.role === "SUPERADMIN") { await safely(() => endAllForSuperAdmin(user.id, "SESSION_ENDED")); (await cookies()).delete(IMP_COOKIE); }
  await db.auditLog.create({ data: { tenantId: user.tenantId, actorId: user.id, action: "auth.login" } });
  await createSession({ uid: user.id, sv: user.sessionVersion, sa: user.role === "SUPERADMIN" && user.tenantId === null });
  redirect(user.role === "SUPERADMIN" ? "/superadmin/dashboard" : user.tenant?.status === "SUSPENDED" ? "/billing" : "/dashboard");
}

export async function logoutAction() {
  // Durante una sesión de soporte, «cerrar sesión» solo termina el soporte y devuelve al SuperAdmin a su panel (no cierra su propia sesión)
  const imp = await readImpersonation();
  if (imp) {
    await endImpersonation(imp.id, "MANUAL");
    (await cookies()).delete(IMP_COOKIE);
    redirect(`/superadmin/tenants/${imp.tenantId}`);
  }
  const s = await readSession();
  if (s?.sa) await safely(() => endAllForSuperAdmin(s.uid, "SESSION_ENDED"));
  await destroySession();
  redirect("/login");
}

/** Cierre automático por inactividad: vuelve al login explicando el motivo. */
export async function idleLogoutAction() {
  const s = await readSession();
  if (s?.sa) await safely(() => endAllForSuperAdmin(s.uid, "SESSION_ENDED"));
  await destroySession();
  redirect("/login?motivo=inactividad");
}
