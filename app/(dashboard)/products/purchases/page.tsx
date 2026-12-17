import { randomUUID } from "node:crypto";
import { requireModule, requirePermission } from "@/lib/rbac";
import { formatSoles } from "@/lib/billing/money";
import { loadCatalog } from "@/lib/inventory/catalog";
import { listPurchases, listSuppliers } from "@/lib/inventory/purchases";
import { inventoryReady } from "@/lib/inventory/ledger";
import { createSupplierAction, registerPurchaseAction } from "@/actions/inventory";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";
const LINES = 5;
const day = (d: Date) => new Intl.DateTimeFormat("es-PE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Lima" }).format(d);

export default async function PurchasesPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  await requireModule("INVENTORY");
  const { tenantId } = await requirePermission("inventory:manage");
  const { e, ok } = await searchParams;
  const ready = await inventoryReady();
  const [suppliers, purchases, { rows: products }] = await Promise.all([listSuppliers(tenantId), listPurchases(tenantId), loadCatalog(tenantId)]);
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Inventario</h1>
      <InventoryNav active="/products/purchases" />
      <ErrorBanner message={e} />
      <OkBanner message={ok} />
      {!ready && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg">Falta aplicar la migración <b>0027</b>: las compras y los proveedores aún no están disponibles.</p>}
      <section className="space-y-2" data-testid="suppliers">
        <h2 className="text-lg font-semibold">Proveedores</h2>
        <ul className="flex flex-wrap gap-2 text-sm">{suppliers.map((s) => <li key={s.id} className="rounded-full border border-border px-3 py-1">{s.name}{s.phone ? ` · ${s.phone}` : ""}</li>)}{suppliers.length === 0 && <li className="text-muted-foreground">Aún no hay proveedores.</li>}</ul>
        <form action={createSupplierAction} className="flex flex-wrap items-end gap-2"><Field label="Nuevo proveedor"><Input name="name" required maxLength={80} /></Field><Field label="Teléfono"><Input name="phone" maxLength={30} /></Field><Button size="sm" variant="outline" disabled={!ready}>Crear proveedor</Button></form>
      </section>
      <section className="space-y-2" data-testid="purchase-form">
        <h2 className="text-lg font-semibold">Registrar compra</h2>
        <p className="text-sm text-muted-foreground">Cada línea entra al inventario como movimiento «Compra» y actualiza el costo promedio del producto. Una compra registrada no se edita: si hubo un error, se corrige con un ajuste.</p>
        <form action={registerPurchaseAction} className="space-y-3 rounded-lg border border-border p-4">
          <input type="hidden" name="key" value={randomUUID()} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Proveedor"><Select name="supplierId" defaultValue=""><option value="">Sin proveedor</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
            <Field label="Comprobante o referencia"><Input name="reference" maxLength={60} /></Field>
            <Field label="Notas"><Input name="notes" maxLength={300} /></Field>
          </div>
          {Array.from({ length: LINES }, (_, i) => (
            <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_8rem_10rem]">
              <Field label={`Producto ${i + 1}`}><Select name="productId" defaultValue=""><option value="">— {i === 0 ? "elegir" : "opcional"} —</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.stock} {p.unit})</option>)}</Select></Field>
              <Field label={`Cantidad ${i + 1}`}><Input name="quantity" type="number" min="1" max="1000000" /></Field>
              <Field label={`Costo por unidad ${i + 1} (S/)`}><Input name="unitCost" inputMode="decimal" /></Field>
            </div>
          ))}
          <Button disabled={!ready || products.length === 0}>Registrar compra</Button>
        </form>
      </section>
      <section className="space-y-2" data-testid="purchase-list">
        <h2 className="text-lg font-semibold">Compras recientes</h2>
        <table className="w-full text-sm"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Fecha</th><th>Proveedor</th><th>Referencia</th><th>Líneas</th><th>Total</th></tr></thead>
          <tbody>{purchases.map((p) => <tr key={p.id} className="border-t border-border" data-testid="purchase-row"><td className="p-2">{day(p.purchasedAt)}</td><td>{p.supplier ?? "—"}</td><td>{p.reference ?? "—"}</td><td>{p.itemCount}</td><td>{formatSoles(p.totalCents)}</td></tr>)}
            {purchases.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">Sin compras registradas.</td></tr>}</tbody></table>
      </section>
    </div>
  );
}
