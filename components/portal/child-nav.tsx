import Link from "next/link";
import { getCurrentGuardian } from "@/lib/portal/auth";
import { tenantHasModule } from "@/lib/plans/modules";

const TABS = [["", "Resumen"], ["/history", "Historial"], ["/finances", "Finanzas"], ["/reservations", "Reservas"], ["/memberships", "Membresías"], ["/workshops", "Talleres"]] as const;
const NEEDS = { "/reservations": "RESERVATIONS", "/memberships": "MEMBERSHIPS", "/workshops": "WORKSHOPS" } as const;

export async function ChildNav({ childId, name, active }: { childId: string; name: string; active: string }) {
  // Cada pestaña de un módulo opcional solo aparece si el establecimiento lo tiene contratado
  const g = await getCurrentGuardian();
  const tabs = TABS.filter(([path]) => !(path in NEEDS) || tenantHasModule(g?.tenant.modules, NEEDS[path as keyof typeof NEEDS]));
  return (
    <div className="mb-4 space-y-2">
      <p className="text-sm"><Link href="/parent-portal" className="underline">← Mis hijos</Link></p>
      <h1 className="text-2xl font-bold">{name}</h1>
      <nav className="flex flex-wrap gap-2 text-sm">
        {tabs.map(([path, label]) => (
          <Link key={path} href={`/parent-portal/children/${childId}${path}`} className={`rounded-md border px-3 py-1 ${active === path ? "border-primary bg-accent" : "border-border"}`}>{label}</Link>
        ))}
      </nav>
    </div>
  );
}
