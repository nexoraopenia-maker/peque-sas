import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { tenantDb } from "@/lib/db/tenant";
import { eventsReady, listCatalog } from "@/lib/reservations/events";
import { setCatalogActiveAction, saveExtraAction, savePackageAction } from "@/actions/event-catalog";
import { SERVICE_LABEL, type ReservationService } from "@/lib/reservations/status";
import { UNIT_LABEL, type LineUnit } from "@/lib/reservations/pricing";
import { formatSoles } from "@/lib/billing/money";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";
const SERVICES: ReservationService[] = ["CUMPLEANOS", "EVENTO", "LUDOTECA", "GUARDERIA"];
const soles = (c: number) => (c / 100).toFixed(2);

type Product = { id: string; name: string };
function ExtraFields({ products, x }: { products: Product[]; x?: { id: string; name: string; priceCents: number; unit: string; kit: { productId: string; quantity: number }[] } }) {
  return (
    <>
      {x && <input type="hidden" name="id" value={x.id} />}
      <label className="block space-y-1 text-sm"><span className="font-medium">Nombre</span><Input name="name" required minLength={2} maxLength={80} defaultValue={x?.name} /></label>
      <label className="block space-y-1 text-sm"><span className="font-medium">Precio (S/)</span><Input name="price" inputMode="decimal" required defaultValue={x ? soles(x.priceCents) : "0.00"} /></label>
      <label className="block space-y-1 text-sm"><span className="font-medium">Se cobra</span><Select name="unit" defaultValue={x?.unit ?? "FIXED"}>{(Object.keys(UNIT_LABEL) as LineUnit[]).map((u) => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}</Select></label>
      <fieldset className="grid gap-2 rounded-md border border-border p-2 sm:col-span-2">
        <legend className="px-1 text-xs font-medium">Insumos del kit que se descuentan del inventario al completar el evento (opcional)</legend>
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="flex items-end gap-2">
            <label className="block flex-1 space-y-1 text-xs"><span>Insumo {n}</span><Select name={`kitProduct${n}`} defaultValue={x?.kit[n - 1]?.productId ?? ""}><option value="">—</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></label>
            <label className="block w-24 space-y-1 text-xs"><span>Cantidad {n}</span><Input name={`kitQty${n}`} type="number" min="0" max="10000" defaultValue={x?.kit[n - 1]?.quantity ?? 0} /></label>
          </div>
        ))}
      </fieldset>
    </>
  );
}

export default async function CatalogPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  await requireModule("RESERVATIONS");
  const { tenantId } = await requirePermission("settings:limited");
  const q = await searchParams;
  const [{ packages, extras }, products, ready] = await Promise.all([
    listCatalog(tenantId), tenantDb(tenantId).product.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true }, take: 500 }),
    eventsReady(),
  ]);
  const prod = new Map(products.map((p) => [p.id, p.name]));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Paquetes, extras y kits de show</h1><span className="flex gap-3 text-sm"><Link href="/reservations/settings" className="underline">Espacios y bloqueos</Link><Link href="/reservations" className="underline">← Calendario</Link></span></div>
      <ErrorBanner message={q.e} /><OkBanner message={q.ok} />
      {!ready && <Alert tone="warning" data-testid="catalog-migration-warning">Falta aplicar la migración <b>0023</b> en la base de datos: por ahora no se puede guardar el catálogo. Las reservas siguen funcionando con su total manual.</Alert>}
      <p className="text-sm text-muted-foreground">Al reservar, el total se calcula con los precios de <b>hoy</b> y queda guardado en la reserva: cambiar un precio aquí no altera las reservas que ya existen. Lo que desactives deja de ofrecerse en reservas nuevas.</p>

      <section className="space-y-3" aria-labelledby="pk-h">
        <h2 id="pk-h" className="text-lg font-semibold">Paquetes</h2>
        <form action={savePackageAction} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-3" data-testid="new-package">
          <label className="block space-y-1 text-sm"><span className="font-medium">Nombre</span><Input name="name" required minLength={2} maxLength={80} /></label>
          <label className="block space-y-1 text-sm"><span className="font-medium">Servicio</span><Select name="serviceType" defaultValue="CUMPLEANOS">{SERVICES.map((s) => <option key={s} value={s}>{SERVICE_LABEL[s]}</option>)}</Select></label>
          <label className="block space-y-1 text-sm"><span className="font-medium">Precio base (S/)</span><Input name="price" inputMode="decimal" required defaultValue="0.00" /></label>
          <label className="block space-y-1 text-sm"><span className="font-medium">Duración (minutos)</span><Input name="duration" type="number" min="15" max="1440" defaultValue={120} /></label>
          <label className="block space-y-1 text-sm"><span className="font-medium">Invitados incluidos</span><Input name="guests" type="number" min="0" max="1000" defaultValue={0} /></label>
          <label className="block space-y-1 text-sm"><span className="font-medium">Adelanto sugerido (% del total)</span><Input name="advancePercent" type="number" min="0" max="100" step="0.01" defaultValue={50} /></label>
          <label className="block space-y-1 text-sm sm:col-span-3"><span className="font-medium">Checklist de preparación (una tarea por línea; se copia a cada reserva)</span><textarea name="checklist" rows={3} maxLength={2000} className="w-full rounded-md border border-input bg-card p-2 text-sm" placeholder={"Decorar el salón\nPreparar mesa de torta"} /></label>
          <Button disabled={!ready} className="sm:col-span-3">Crear paquete</Button>
        </form>
        {packages.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="no-packages">Aún no hay paquetes.</p> : (
          <ul className="divide-y divide-border rounded-lg border border-border" data-testid="package-list">
            {packages.map((p) => (
              <li key={p.id} className="space-y-2 p-3 text-sm" data-testid={`package-${p.id}`}>
                <div className="flex flex-wrap items-center gap-2"><b>{p.name}</b><Badge>{SERVICE_LABEL[p.serviceType as ReservationService]}</Badge><Badge tone={p.isActive ? "success" : "neutral"}>{p.isActive ? "Activo" : "Inactivo"}</Badge>
                  <span className="text-muted-foreground">{formatSoles(p.basePriceCents)} · {p.durationMinutes} min · {p.includedGuests} invitados incluidos · adelanto sugerido {p.advanceBp / 100} %{p.checklist.length ? ` · ${p.checklist.length} tareas` : ""}</span></div>
                <div className="flex flex-wrap items-start gap-3">
                  <form action={setCatalogActiveAction}><input type="hidden" name="kind" value="PACKAGE" /><input type="hidden" name="id" value={p.id} /><input type="hidden" name="active" value={p.isActive ? "0" : "1"} /><Button size="sm" variant="outline">{p.isActive ? "Desactivar" : "Activar"}</Button></form>
                  <details><summary className="cursor-pointer underline">Editar</summary>
                    <form action={savePackageAction} className="mt-2 grid gap-2 w-full max-w-lg sm:grid-cols-2">
                      <input type="hidden" name="id" value={p.id} />
                      <label className="block space-y-1"><span className="font-medium">Nombre</span><Input name="name" required defaultValue={p.name} maxLength={80} /></label>
                      <label className="block space-y-1"><span className="font-medium">Servicio</span><Select name="serviceType" defaultValue={p.serviceType}>{SERVICES.map((s) => <option key={s} value={s}>{SERVICE_LABEL[s]}</option>)}</Select></label>
                      <label className="block space-y-1"><span className="font-medium">Precio base (S/)</span><Input name="price" inputMode="decimal" required defaultValue={soles(p.basePriceCents)} /></label>
                      <label className="block space-y-1"><span className="font-medium">Duración (minutos)</span><Input name="duration" type="number" min="15" max="1440" defaultValue={p.durationMinutes} /></label>
                      <label className="block space-y-1"><span className="font-medium">Invitados incluidos</span><Input name="guests" type="number" min="0" max="1000" defaultValue={p.includedGuests} /></label>
                      <label className="block space-y-1"><span className="font-medium">Adelanto sugerido (%)</span><Input name="advancePercent" type="number" min="0" max="100" step="0.01" defaultValue={p.advanceBp / 100} /></label>
                      <label className="block space-y-1 sm:col-span-2"><span className="font-medium">Checklist (una tarea por línea)</span><textarea name="checklist" rows={3} maxLength={2000} defaultValue={p.checklist.join("\n")} className="w-full rounded-md border border-input bg-card p-2 text-sm" /></label>
                      <Button size="sm" className="sm:col-span-2">Guardar cambios</Button>
                    </form></details>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="ex-h">
        <h2 id="ex-h" className="text-lg font-semibold">Extras y kits de show</h2>
        <form action={saveExtraAction} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-3" data-testid="new-extra"><ExtraFields products={products} /><Button disabled={!ready} className="sm:col-span-3">Crear extra</Button></form>
        {extras.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="no-extras">Aún no hay extras.</p> : (
          <ul className="divide-y divide-border rounded-lg border border-border" data-testid="extra-list">
            {extras.map((x) => (
              <li key={x.id} className="space-y-2 p-3 text-sm" data-testid={`extra-${x.id}`}>
                <div className="flex flex-wrap items-center gap-2"><b>{x.name}</b><Badge tone={x.isActive ? "success" : "neutral"}>{x.isActive ? "Activo" : "Inactivo"}</Badge>
                  <span className="text-muted-foreground">{formatSoles(x.priceCents)} {UNIT_LABEL[x.unit as LineUnit]}{x.kit.length ? ` · kit: ${x.kit.map((k) => `${k.quantity} × ${prod.get(k.productId) ?? "insumo eliminado"}`).join(", ")}` : ""}</span></div>
                <div className="flex flex-wrap items-start gap-3">
                  <form action={setCatalogActiveAction}><input type="hidden" name="kind" value="EXTRA" /><input type="hidden" name="id" value={x.id} /><input type="hidden" name="active" value={x.isActive ? "0" : "1"} /><Button size="sm" variant="outline">{x.isActive ? "Desactivar" : "Activar"}</Button></form>
                  <details><summary className="cursor-pointer underline">Editar</summary><form action={saveExtraAction} className="mt-2 grid gap-2 w-full max-w-lg sm:grid-cols-2"><ExtraFields products={products} x={x} /><Button size="sm" className="sm:col-span-2">Guardar cambios</Button></form></details>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
