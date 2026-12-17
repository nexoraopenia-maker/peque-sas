import { requireModule, requirePermission } from "@/lib/rbac";
import { loadCatalog } from "@/lib/inventory/catalog";
import { listMovements } from "@/lib/inventory/movements";
import { KIND_LABEL, MANUAL_KINDS, type MovementKind } from "@/lib/inventory/movements-pure";
import { registerMovementAction } from "@/actions/inventory";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";
const when = (d: Date) => new Intl.DateTimeFormat("es-PE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Lima" }).format(d);

export default async function MovementsPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; p?: string; k?: string }> }) {
  await requireModule("INVENTORY");
  const { tenantId } = await requirePermission("inventory:manage");
  const { e, ok, p = "", k = "" } = await searchParams;
  const [{ rows: products }, moves] = await Promise.all([loadCatalog(tenantId), listMovements(tenantId, { productId: p || undefined, kind: k || undefined, take: 120 })]);
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Inventario</h1>
      <InventoryNav active="/products/movements" />
      <ErrorBanner message={e} />
      <OkBanner message={ok} />
      <form action={registerMovementAction} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-5" data-testid="movement-form">
        <Field label="Producto o insumo"><Select name="productId" required defaultValue={p}>{products.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.stock} {x.unit})</option>)}</Select></Field>
        <Field label="Tipo de movimiento"><Select name="kind" defaultValue="ENTRY">{MANUAL_KINDS.map((x) => <option key={x} value={x}>{KIND_LABEL[x]}{x === "ADJUSTMENT" ? " (fija el stock)" : ""}</option>)}</Select></Field>
        <Field label="Cantidad"><Input name="quantity" type="number" min="0" max="1000000" required /></Field>
        <Field label="Motivo" hint="Obligatorio en mermas y ajustes."><Input name="reason" maxLength={200} /></Field>
        <div className="flex items-end"><Button disabled={products.length === 0}>Registrar</Button></div>
      </form>
      <form method="get" className="flex flex-wrap items-end gap-2" role="search" aria-label="Filtrar movimientos">
        <Field label="Filtrar por producto"><Select name="p" defaultValue={p}><option value="">Todos</option>{products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
        <Field label="Filtrar por tipo"><Select name="k" defaultValue={k}><option value="">Todos</option>{(Object.keys(KIND_LABEL) as MovementKind[]).map((x) => <option key={x} value={x}>{KIND_LABEL[x]}</option>)}</Select></Field>
        <Button size="sm" variant="outline">Filtrar</Button>
      </form>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="movements">
          <thead className="text-left text-muted-foreground"><tr><th className="p-2">Fecha</th><th>Producto</th><th>Tipo</th><th>Cantidad</th><th>Stock después</th><th>Responsable</th><th>Motivo</th></tr></thead>
          <tbody>
            {moves.map((m) => (
              <tr key={m.id} className="border-t border-border" data-testid="movement-row">
                <td className="p-2 whitespace-nowrap">{when(m.at)}</td><td>{m.product}</td>
                <td>{m.kind ? KIND_LABEL[m.kind as MovementKind] ?? m.kind : m.type === "IN" ? "Entrada" : m.type === "OUT" ? "Salida" : "Ajuste"}</td>
                <td className={m.type === "OUT" ? "text-danger-fg" : m.type === "IN" ? "text-success-fg" : ""}>{m.type === "OUT" ? "−" : m.type === "IN" ? "+" : "="}{m.quantity} {m.unit}</td>
                <td>{m.stockAfter}</td><td>{m.by}</td><td className="max-w-xs truncate" title={m.reason ?? ""}>{m.reason ?? "—"}</td>
              </tr>
            ))}
            {moves.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground">Sin movimientos.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
