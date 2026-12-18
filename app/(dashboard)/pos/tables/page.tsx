import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { posReady } from "@/lib/pos/payments";
import { POS_HINT, listTables } from "@/lib/pos/tables";
import { saveTableAction, toggleTableAction } from "@/actions/pos";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";
const SHAPE = { SQUARE: "Cuadrada", ROUND: "Redonda", RECT: "Rectangular" } as const;

function TableFields({ t }: { t?: { name: string; zone: string | null; capacity: number; posX: number; posY: number; shape: string } }) {
  return (
    <>
      <Field label="Nombre o número"><Input name="name" required maxLength={30} defaultValue={t?.name ?? ""} className="w-28" /></Field>
      <Field label="Zona (salón, terraza…)"><Input name="zone" maxLength={30} defaultValue={t?.zone ?? ""} className="w-36" /></Field>
      <Field label="Capacidad (personas)"><Input name="capacity" type="number" min={1} max={50} defaultValue={t?.capacity ?? 4} className="w-24" /></Field>
      <Field label="Posición horizontal (0–100)"><Input name="posX" type="number" min={0} max={100} defaultValue={t?.posX ?? 10} className="w-28" /></Field>
      <Field label="Posición vertical (0–100)"><Input name="posY" type="number" min={0} max={100} defaultValue={t?.posY ?? 10} className="w-28" /></Field>
      <Field label="Forma"><Select name="shape" defaultValue={t?.shape ?? "SQUARE"} className="w-36">{Object.entries(SHAPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
    </>
  );
}

export default async function TablesPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  await requireModule("POS");
  const { tenantId } = await requirePermission("pos:manage");
  const { e, ok } = await searchParams;
  const ready = await posReady();
  const tables = await listTables(tenantId, true);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Mesas del local</h1><Link href="/pos" className="text-sm underline">← Cafetería y mesas</Link></div>
      <p className="text-sm text-muted-foreground">Define tus mesas y dónde se ven en el mapa (en porcentaje del plano: 0 es la esquina superior izquierda y 100 la inferior derecha). Una mesa con cuenta abierta no se puede desactivar; las mesas nunca se borran para conservar el historial de las comandas.</p>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning">{POS_HINT}.</Alert>}
      {ready && (
        <>
          <form action={saveTableAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-4" data-testid="new-table-form"><TableFields /><Button>Crear mesa</Button></form>
          <div className="overflow-x-auto"><div className="relative h-72 min-w-[36rem] rounded-lg border border-border bg-muted/30" aria-label="Vista previa del mapa">
            {tables.filter((t) => t.isActive).map((t) => <span key={t.id} style={{ left: `${t.posX}%`, top: `${t.posY}%` }} className={`absolute flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center border-2 border-border bg-card text-xs font-bold ${t.shape === "ROUND" ? "rounded-full" : "rounded-md"} ${t.shape === "RECT" ? "w-20" : ""}`}>{t.name}</span>)}
          </div></div>
          <ul className="space-y-2">
            {tables.map((t) => (
              <li key={t.id} className="space-y-2 rounded-lg border border-border p-3" data-testid="table-row">
                <form action={saveTableAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="tableId" value={t.id} /><TableFields t={t} /><Button size="sm" variant="outline">Guardar mesa {t.name}</Button></form>
                <form action={toggleTableAction} className="flex items-center gap-2 text-sm"><input type="hidden" name="tableId" value={t.id} /><input type="hidden" name="active" value={t.isActive ? "0" : "1"} /><span className="text-muted-foreground">{t.isActive ? "Activa" : "Desactivada"}</span><Button size="sm" variant="outline">{t.isActive ? `Desactivar mesa ${t.name}` : `Activar mesa ${t.name}`}</Button></form>
              </li>
            ))}
            {tables.length === 0 && <li className="text-sm text-muted-foreground">Aún no hay mesas.</li>}
          </ul>
        </>
      )}
    </div>
  );
}
