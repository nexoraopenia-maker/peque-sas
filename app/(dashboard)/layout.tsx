import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getImpersonation, requireUser } from "@/lib/rbac";
import { ImpersonationBanner } from "@/components/dashboard/impersonation-banner";
import { db } from "@/lib/db";
import { AppShell } from "@/components/dashboard/app-shell";
import { IdleLogout } from "@/components/dashboard/idle-logout";
import { Alert } from "@/components/ui/alert";
import { idleMinutes } from "@/lib/auth/idle";
import { buildSections, homePath } from "@/lib/nav";
import { featureEnabled } from "@/lib/plans/pure";
import { dueInfo } from "@/lib/subscriptions/pure";
import { getBranding } from "@/lib/branding/service";
import { brandCss, brandTheme } from "@/lib/branding/colors";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  if (user.mustChangePassword) redirect("/change-password");
  if (user.role === "SUPERADMIN" || !user.tenant) redirect("/superadmin/dashboard");
  const t = user.tenant;
  const features = { WHATSAPP: featureEnabled(t, "WHATSAPP"), SUNAT: featureEnabled(t, "SUNAT"), REPORTS: featureEnabled(t, "REPORTS"), AUTOMATIONS: featureEnabled(t, "AUTOMATIONS") };
  const navCtx = { role: user.role, modules: t.modules, features, overrides: user.permissionOverrides };
  const sections = buildSections(navCtx);
  // Aviso de suscripción solo para el propietario (quien puede pagar)
  const sub = user.role === "OWNER" && !t.plan.isDemo ? await db.subscription.findFirst({ where: { tenantId: t.id }, select: { status: true, currentPeriodEnd: true, graceUntil: true } }) : null;
  const due = dueInfo(sub, new Date());
  const imp = await getImpersonation();
  const collapsed = (await cookies()).get("pq_sidebar")?.value === "collapsed";
  // Marca blanca (V2-12): colores con contraste AA garantizado y logo propio; sin marca, la apariencia de siempre
  const brand = await getBranding(t.id).catch(() => null);
  const css = brand?.primaryColor ? brandCss(brandTheme(brand.primaryColor, brand.accentColor)) : "";
  const logoSrc = brand?.logo === "bytes" ? `/branding/logo?v=${brand.version}` : brand?.logo === "url" ? brand.logoUrl : null;
  // V2-16: una DEMO se distingue siempre de una cuenta real (sus datos son ficticios y no deben mezclarse con caja ni comprobantes reales)
  const demo = t.status === "DEMO" || t.plan.isDemo ? (
    <Alert tone="info" className="mb-4" data-testid="demo-banner">
      <b>Cuenta de demostración.</b> Los datos son ficticios: no se emiten comprobantes reales a SUNAT y nada de esto cuenta en reportes ni métricas de cuentas reales.
    </Alert>
  ) : null;
  const dueBanner = due && (due.state === "DUE_SOON" || due.state === "PAST_DUE") ? (
    <Alert tone={due.state === "PAST_DUE" ? "danger" : "warning"} className="mb-4">
      {due.state === "PAST_DUE" ? "Tu suscripción está vencida: paga para evitar el bloqueo del acceso." : `Tu suscripción vence en ${Math.max(due.daysLeft, 0)} día(s).`}{" "}
      <Link href="/billing" className="font-medium underline">Ver y pagar</Link>
    </Alert>
  ) : null;
  const banner = demo || dueBanner ? <>{demo}{dueBanner}</> : null;
  return (
    <div className={imp ? "[--imp-h:3rem] md:[--imp-h:3.25rem]" : undefined}>
      {css && <style data-testid="brand-css">{css}</style>}
      {imp && <ImpersonationBanner tenantName={t.name} userName={user.name} role={user.role} mode={imp.mode} expiresAt={imp.expiresAt.toISOString()} superAdminName={imp.superAdminName} />}
      {!imp && <IdleLogout minutes={idleMinutes(user.role)} />}
      <AppShell sections={sections} tenantName={t.name} userName={user.name} role={user.role} defaultCollapsed={collapsed} banner={banner} logoSrc={logoSrc} home={homePath(navCtx)}>{children}</AppShell>
    </div>
  );
}
