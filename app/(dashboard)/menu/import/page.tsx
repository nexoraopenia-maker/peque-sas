import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireModule, requirePermission } from "@/lib/rbac";
import { importIndex, photoUsage } from "@/lib/menu/import-service";
import { MenuImporter } from "@/components/menu/admin/menu-importer";
import { Alert } from "@/components/ui/alert";

export const dynamic = "force-dynamic";
export const maxDuration = 120;          // la lectura por foto con IA puede tardar (las Server Actions de la página heredan este tiempo)

export default async function MenuImportPage() {
  await requireModule("MENU");
  const { tenantId } = await requirePermission("menu:manage");
  const [idx, usage] = await Promise.all([importIndex(tenantId), photoUsage(tenantId)]);
  const aiEnabled = !!process.env.ANTHROPIC_API_KEY && usage.perHour > 0 && usage.perDay > 0;
  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <Link href="/menu" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" aria-hidden />Carta digital</Link>
        <h1 className="text-2xl font-bold">Importar carta</h1>
        <p className="text-sm text-muted-foreground">Sube tu carta en Excel o tómale una foto. Antes de guardar verás todo en una tabla para corregirlo.</p>
      </div>
      {!idx.ready ? <Alert tone="warning" data-testid="import-migration-warning">Faltan migraciones de la carta (0031) o del catálogo (0027) en la base de datos: la importación aún no está disponible.</Alert> : (
        <MenuImporter existing={idx.existing} published={idx.published}
          ai={{ enabled: aiEnabled, configured: !!process.env.ANTHROPIC_API_KEY, remainingHour: Math.max(0, usage.perHour - usage.hour), remainingDay: Math.max(0, usage.perDay - usage.day) }} />
      )}
    </div>
  );
}
