import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { posReady } from "@/lib/pos/payments";
import { POS_HINT } from "@/lib/pos/tables";
import { FLOOR_HINT, floorTables, getFloor } from "@/lib/pos/floor";
import { FloorEditor } from "@/components/pos/floor-editor";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";

export const dynamic = "force-dynamic";

export default async function TablesPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  await requireModule("POS");
  const { tenantId } = await requirePermission("pos:manage");
  const { e, ok } = await searchParams;
  const ready = await posReady();
  const floor = ready ? await getFloor(tenantId) : null;
  const tables = ready && floor ? await floorTables(tenantId, floor) : [];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h1 className="text-2xl font-bold">Plano del local</h1>
          <p className="text-sm text-muted-foreground">Arrastra las mesas a su sitio: se ajustan a la cuadrícula y se guardan solas. Una mesa con cuenta abierta no se puede desactivar; las mesas nunca se borran (conservan el historial).</p></div>
        <Link href="/pos" className="text-sm underline">← Cafetería y mesas</Link>
      </div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning">{POS_HINT}.</Alert>}
      {ready && floor && <FloorEditor floor={{ widthCm: floor.widthCm, depthCm: floor.depthCm, gridCm: floor.gridCm }} tables={tables} ready={floor.ready} hint={floor.ready ? null : FLOOR_HINT} />}
    </div>
  );
}
