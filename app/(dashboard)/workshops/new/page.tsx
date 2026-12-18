import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { db } from "@/lib/db";
import { saveWorkshopAction } from "@/actions/workshops";
import { WorkshopFields } from "@/components/workshops/workshop-form";
import { ErrorBanner } from "@/components/dashboard/banner";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export default async function NewWorkshopPage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  await requireModule("WORKSHOPS");
  const { tenantId } = await requirePermission("workshops:manage");
  const { e } = await searchParams;
  const staff = await db.user.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="text-2xl font-bold">Nuevo taller</h1><Link href="/workshops" className="text-sm underline">← Talleres</Link></div>
      <ErrorBanner message={e} />
      <form action={saveWorkshopAction} className="space-y-3 rounded-lg border border-border p-4" data-testid="workshop-form"><WorkshopFields staff={staff} /><Button>Crear taller</Button></form>
    </div>
  );
}
