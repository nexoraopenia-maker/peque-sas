import { requireSuperAdmin } from "@/lib/rbac";
import { DemoForm } from "./form";
import { addDays } from "@/lib/reservations/calendar";
import { limaDate } from "@/lib/utils/date";

export const dynamic = "force-dynamic";
export default async function NewDemoPage() {
  await requireSuperAdmin();
  const d = addDays(limaDate(), 14);          // vencimiento por omisión: 14 días (hora de Lima)
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-bold">Nueva cuenta demo</h1>
      <p className="text-sm text-muted-foreground">Crea un establecimiento de prueba con datos FICTICIOS (familias, productos de POS, tarifas de ludoteca, cuponeras, espacios y empleados) para demostraciones. Nunca uses datos reales de clientes.</p>
      <DemoForm defaultExpiry={d} />
    </div>
  );
}
