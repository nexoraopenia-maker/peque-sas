import { requireSuperAdmin } from "@/lib/rbac";
import { listPlans } from "@/lib/superadmin/service";
import { ClientForm } from "./form";
import { moduleSet, sortModules } from "@/lib/plans/modules";

export const dynamic = "force-dynamic";
export default async function NewClientPage() {
  const admin = await requireSuperAdmin();
  const plans = (await listPlans(admin.id)).filter((p) => !p.isDemo);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-bold">Nuevo cliente</h1>
      <p className="text-sm text-muted-foreground">Crea un establecimiento real. El propietario recibe un enlace para elegir su propia contraseña: tú nunca la conoces. Para demostraciones con datos ficticios usa «Nueva demo».</p>
      <ClientForm plans={plans.map((p) => ({ id: p.id, name: p.name, priceCents: p.priceCents, modules: sortModules(moduleSet(p.modules)) }))} />
    </div>
  );
}
