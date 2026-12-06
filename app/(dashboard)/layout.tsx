import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/rbac";
import { db } from "@/lib/db";
import { AppShell } from "@/components/dashboard/app-shell";
import { IdleLogout } from "@/components/dashboard/idle-logout";
import { Alert } from "@/components/ui/alert";
import { idleMinutes } from "@/lib/auth/idle";
import { buildSections } from "@/lib/nav";
import { featureEnabled } from "@/lib/plans/pure";
import { dueInfo } from "@/lib/subscriptions/pure";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  if (user.mustChangePassword) redirect("/change-password");
  if (user.role === "SUPERADMIN" || !user.tenant) redirect("/superadmin/dashboard");
  const t = user.tenant;
  const features = { WHATSAPP: featureEnabled(t, "WHATSAPP"), SUNAT: featureEnabled(t, "SUNAT"), REPORTS: featureEnabled(t, "REPORTS"), AUTOMATIONS: featureEnabled(t, "AUTOMATIONS") };
  const sections = buildSections({ role: user.role, modules: t.modules, features });
  // Aviso de suscripción solo para el propietario (quien puede pagar)
  const sub = user.role === "OWNER" && !t.plan.isDemo ? await db.subscription.findFirst({ where: { tenantId: t.id }, select: { status: true, currentPeriodEnd: true, graceUntil: true } }) : null;
  const due = dueInfo(sub, new Date());
  const collapsed = (await cookies()).get("pq_sidebar")?.value === "collapsed";
  const banner = due && (due.state === "DUE_SOON" || due.state === "PAST_DUE") ? (
    <Alert tone={due.state === "PAST_DUE" ? "danger" : "warning"} className="mb-4">
      {due.state === "PAST_DUE" ? "Tu suscripción está vencida: paga para evitar el bloqueo del acceso." : `Tu suscripción vence en ${Math.max(due.daysLeft, 0)} día(s).`}{" "}
      <Link href="/billing" className="font-medium underline">Ver y pagar</Link>
    </Alert>
  ) : null;
  return (
    <>
      <IdleLogout minutes={idleMinutes(user.role)} />
      <AppShell sections={sections} tenantName={t.name} userName={user.name} role={user.role} defaultCollapsed={collapsed} banner={banner}>{children}</AppShell>
    </>
  );
}
