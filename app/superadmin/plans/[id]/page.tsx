import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "@/lib/rbac";
import { db } from "@/lib/db";
import { assertSuperAdmin } from "@/lib/superadmin/service";
import { moduleSet, sortModules } from "@/lib/plans/modules";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Badge } from "@/components/ui/badge";
import { PlanEditForm } from "./edit-form";

export const dynamic = "force-dynamic";

export default async function PlanEditPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const admin = await requireSuperAdmin();
  await assertSuperAdmin(admin.id);
  const { id } = await params, q = await searchParams;
  const plan = await db.plan.findFirst({ where: { id: id.replace(/[^\w-]/g, "") } });
  if (!plan) notFound();
  const tenants = await db.tenant.findMany({ where: { planId: plan.id }, select: { id: true, name: true, status: true }, orderBy: { name: "asc" } });
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <p className="text-sm"><Link href="/superadmin/dashboard#planes" className="underline">← Planes</Link></p>
      <div className="flex flex-wrap items-center gap-2"><h1 className="text-2xl font-bold">Editar plan</h1>{plan.isDemo ? <Badge tone="warning">Demo</Badge> : <Badge tone="success">Real</Badge>}</div>
      <ErrorBanner message={q.e} /><OkBanner message={q.ok} />
      <p className="text-sm text-muted-foreground">Los cambios se aplican a los {tenants.length} establecimiento(s) que usan este plan. No se borra ningún dato: si se desactiva un módulo, sus datos se conservan y vuelven al reactivarlo.</p>
      {tenants.length > 0 && <p className="text-sm">Lo usan: {tenants.map((t, i) => <span key={t.id}>{i ? ", " : ""}<Link href={`/superadmin/tenants/${t.id}`} className="underline">{t.name}</Link></span>)}</p>}
      <PlanEditForm plan={{ id: plan.id, name: plan.name, priceCents: plan.priceCents, billingPeriodDays: plan.billingPeriodDays, maxUsers: plan.maxUsers, storageMb: plan.storageMb, botMonthlyReplies: plan.botMonthlyReplies, modules: sortModules(moduleSet(plan.modules)) }} />
    </div>
  );
}
