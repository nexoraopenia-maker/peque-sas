import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { formatSoles } from "@/lib/billing/money";
import { AVAILABILITY_LABEL } from "@/lib/inventory/availability";
import { KIND_LABEL, KINDS, listCategories, loadCatalog, lowStock, priceHistory } from "@/lib/inventory/catalog";
import { formatMilliAsSoles } from "@/lib/inventory/pricing";
import { getStorage, STORAGE_HINT } from "@/lib/storage";
import { createCategoryAction, createProductAction, removeProductImageAction, setCategoryActiveAction, updateProductAction, uploadProductImageAction } from "@/actions/inventory";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import { DeleteProductButton, PurgeSampleCatalog } from "@/components/inventory/delete-product";
import { deletionBlockers, previewSampleCatalog } from "@/lib/inventory/delete";
import { BLOCKER_LABEL } from "@/lib/inventory/delete-pure";
import { db } from "@/lib/db";
import { ProductFields } from "@/components/inventory/product-fields";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";
const TONE = { AVAILABLE: "success", SOLD_OUT: "danger", HIDDEN: "warning", COMING_SOON: "info" } as const;
const dateLabel = (d: Date) => new Intl.DateTimeFormat("es-PE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Lima" }).format(d);

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; q?: string; kind?: string; cat?: string; state?: string; all?: string }> }) {
  await requireModule("INVENTORY");
  const { user, tenantId } = await requirePermission("inventory:manage");
  const canDelete = user.role === "OWNER" || user.role === "ADMIN";     // borrar de verdad: propietario o administración (el servidor lo vuelve a exigir)
  const { e, ok, q = "", kind = "", cat = "", state = "", all } = await searchParams;
  const [{ ready, rows: every }, categories] = await Promise.all([loadCatalog(tenantId, { includeInactive: all === "1" }), listCategories(tenantId, true)]);
  const nq = q.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const rows = every.filter((r) => (!nq || `${r.name} ${r.sku ?? ""}`.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().includes(nq)) && (!kind || r.kind === kind) && (!cat || (cat === "-" ? !r.categoryId : r.categoryId === cat)) && (!state || r.effective.state === state));
  const low = lowStock(every);
  const storage = getStorage();
  const history = new Map(await Promise.all(rows.slice(0, 60).map(async (r) => [r.id, await priceHistory(tenantId, r.id, 5)] as const)));
  const activeCats = categories.filter((c) => c.isActive);
  // V2-16: qué filas se pueden borrar (sin historia) y cuánto catálogo de ejemplo queda
  const blockers = ready && canDelete ? await deletionBlockers(db, tenantId, rows.slice(0, 200).map((r) => r.id), { together: false }) : new Map<string, string[]>();
  const sample = ready && canDelete ? await previewSampleCatalog(tenantId) : null;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Inventario</h1>
      <InventoryNav active="/products" />
      <ErrorBanner message={e} />
      <OkBanner message={ok} />
      {!ready && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg" data-testid="v2-migration-warning">Falta aplicar la migración <b>0027</b>: mientras tanto se muestra el inventario de siempre y las categorías, costos, disponibilidad, recetas y compras no están disponibles.</p>}

      {low.length > 0 && (
        <section aria-label="Stock bajo" data-testid="low-stock" className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3">
          <h2 className="font-semibold text-warning-fg">⚠ Stock bajo ({low.length})</h2>
          <ul className="grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {low.slice(0, 18).map((r) => <li key={r.id} className="flex justify-between gap-2"><span>{r.name}</span><b>{r.stock} {r.unit} <span className="font-normal text-muted-foreground">(mín. {r.minStock})</span></b></li>)}
          </ul>
          <p className="text-xs text-muted-foreground">Repón con una <Link href="/products/purchases" className="underline">compra</Link> o una <Link href="/products/movements" className="underline">entrada</Link>.</p>
        </section>
      )}

      {sample && sample.deletable.length > 0 && <PurgeSampleCatalog deletable={sample.deletable.map((p) => p.name)} kept={sample.kept.map((k) => ({ name: k.name, reason: k.reasons.map((b) => BLOCKER_LABEL[b]).join(", ") }))} />}

      {ready && (
        <details className="rounded-lg border border-border p-4" data-testid="new-product">
          <summary className="cursor-pointer font-semibold">Nuevo producto o insumo</summary>
          <form action={createProductAction} className="mt-3 space-y-3"><ProductFields categories={activeCats} /><Button>Crear</Button></form>
        </details>
      )}

      <form method="get" className="flex flex-wrap items-end gap-2" role="search" aria-label="Filtrar catálogo">
        <Field label="Buscar producto o SKU"><Input name="q" defaultValue={q} className="w-56" autoComplete="off" /></Field>
        <Field label="Tipo"><Select name="kind" defaultValue={kind}><option value="">Todos</option>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</Select></Field>
        <Field label="Categoría"><Select name="cat" defaultValue={cat}><option value="">Todas</option><option value="-">Sin categoría</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Disponibilidad"><Select name="state" defaultValue={state}><option value="">Todas</option>{(Object.keys(AVAILABILITY_LABEL) as (keyof typeof AVAILABILITY_LABEL)[]).map((a) => <option key={a} value={a}>{AVAILABILITY_LABEL[a]}</option>)}</Select></Field>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" name="all" value="1" defaultChecked={all === "1"} /> Incluir desactivados</label>
        <Button size="sm" variant="outline">Filtrar</Button>
      </form>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground"><tr><th className="p-2">Producto</th><th>Tipo</th><th>Categoría</th><th>Precio</th><th>Costo</th><th>Margen</th><th>Stock</th><th>Disponibilidad</th>{canDelete && <th className="relative"><span className="sr-only">Acciones</span></th>}</tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} className={`border-t border-border ${p.isActive ? "" : "opacity-60"}`} data-testid="product-row">
                <td className="p-2"><span className="font-medium">{p.name}</span>{p.sku && <span className="block text-xs text-muted-foreground">{p.sku}</span>}</td>
                <td>{KIND_LABEL[p.kind]}</td>
                <td>{p.categoryName ?? "—"}</td>
                <td>{formatSoles(p.priceCents)}</td>
                <td>{p.costCents === null ? "—" : formatSoles(p.costCents)}{p.costFromRecipe && <span className="block text-xs text-muted-foreground">por receta</span>}</td>
                <td>{p.margin ? `${formatSoles(p.margin.marginCents)}${p.margin.marginPercent !== null ? ` · ${p.margin.marginPercent} %` : ""}` : "—"}</td>
                <td className={p.low && p.stockMode === "OWN" ? "font-bold text-warning-fg" : ""}>{p.stockMode === "RECIPE" ? <>{p.makeable ?? 0} <span className="font-normal text-muted-foreground">preparables</span></> : <>{p.stock} {p.unit}{p.low && " ⚠"}</>}</td>
                <td><Badge tone={TONE[p.effective.state]}>{AVAILABILITY_LABEL[p.effective.state]}{p.effective.auto ? " (auto)" : ""}</Badge>{p.availabilityUntil && p.effective.state !== "AVAILABLE" && <span className="block text-xs text-muted-foreground">hasta {dateLabel(p.availabilityUntil)}</span>}</td>
                {canDelete && <td className="text-right">{(blockers.get(p.id) ?? []).length === 0
                  ? <DeleteProductButton id={p.id} name={p.name} />
                  : <span className="block max-w-44 text-xs text-muted-foreground" data-testid="product-delete-blocked" title={(blockers.get(p.id) ?? []).map((b) => BLOCKER_LABEL[b as keyof typeof BLOCKER_LABEL]).join(", ")}>Con historia: {p.isActive ? "desactívalo para ocultarlo" : "desactivado"}</span>}</td>}
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={canDelete ? 9 : 8} className="p-4 text-center text-muted-foreground">Ningún producto coincide.</td></tr>}
          </tbody>
        </table>
      </div>

      {ready && rows.length > 0 && (
        <section className="space-y-2" data-testid="edit-products">
          <h2 className="text-lg font-semibold">Editar precios, costos y disponibilidad</h2>
          <p className="text-sm text-muted-foreground">Los cambios de precio y de costo quedan en el historial con quién los hizo y por qué. El precio nuevo rige desde ya; lo ya vendido no cambia.</p>
          {rows.slice(0, 60).map((p) => (
            <details key={p.id} className="rounded-lg border border-border p-3" data-testid="edit-product">
              <summary className="cursor-pointer text-sm font-medium">Editar «{p.name}»</summary>
              <form action={updateProductAction} className="mt-3 space-y-3">
                <input type="hidden" name="id" value={p.id} />
                <ProductFields p={p} categories={activeCats} withReason />
                <Button size="sm">Guardar cambios</Button>
              </form>
              <div className="mt-3 grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Foto</h3>
                  {/* eslint-disable-next-line @next/next/no-img-element -- foto privada servida por una ruta autenticada; el optimizador de imágenes de Next la cachearía fuera de la sesión */}
                  {p.imageKey && <img src={`/products/${p.id}/image`} alt={`Foto de ${p.name}`} className="size-24 rounded-md border border-border object-cover" />}
                  {storage ? (
                    <form action={uploadProductImageAction} encType="multipart/form-data" className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={p.id} />
                      <Field label={`Foto de ${p.name} (JPG, PNG o WebP, hasta 2 MB)`}><Input name="image" type="file" accept="image/jpeg,image/png,image/webp" required /></Field>
                      <Button size="sm" variant="outline">Subir foto</Button>
                    </form>
                  ) : <p className="text-xs text-muted-foreground" data-testid="storage-hint">{STORAGE_HINT}</p>}
                  {p.imageKey && <form action={removeProductImageAction}><input type="hidden" name="id" value={p.id} /><Button size="sm" variant="ghost">Quitar foto</Button></form>}
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold">Historial de precios y costos</h3>
                  <ul className="space-y-0.5 text-xs text-muted-foreground" data-testid="price-history">
                    {(history.get(p.id) ?? []).map((h) => <li key={h.id}>{dateLabel(h.createdAt)} · {h.field === "PRICE" ? "Precio" : "Costo"}: {h.oldValue === null ? "—" : h.field === "PRICE" ? formatSoles(h.oldValue) : `S/ ${formatMilliAsSoles(h.oldValue)}`} → <b>{h.field === "PRICE" ? formatSoles(h.newValue) : `S/ ${formatMilliAsSoles(h.newValue)}`}</b> · {h.by}{h.reason ? ` · ${h.reason}` : ""}</li>)}
                    {(history.get(p.id) ?? []).length === 0 && <li>Sin cambios registrados.</li>}
                  </ul>
                </div>
              </div>
            </details>
          ))}
          {rows.length > 60 && <p className="text-xs text-muted-foreground">Se muestran las primeras 60 fichas; usa los filtros para acotar.</p>}
        </section>
      )}

      {ready && (
        <section className="space-y-2" data-testid="categories">
          <h2 className="text-lg font-semibold">Categorías</h2>
          <ul className="flex flex-wrap gap-2 text-sm">
            {categories.map((c) => (
              <li key={c.id} className={`flex items-center gap-1 rounded-full border border-border px-3 py-1 ${c.isActive ? "" : "opacity-60"}`}>
                {c.name}
                <form action={setCategoryActiveAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="active" value={c.isActive ? "0" : "1"} /><button className="text-xs underline">{c.isActive ? "desactivar" : "activar"}</button></form>
              </li>
            ))}
            {categories.length === 0 && <li className="text-muted-foreground">Aún no hay categorías (ej. Cafés, Helados, Waffles, Bebidas, Snacks, Toppings).</li>}
          </ul>
          <form action={createCategoryAction} className="flex flex-wrap items-end gap-2"><Field label="Nueva categoría"><Input name="name" required maxLength={60} /></Field><Button size="sm" variant="outline">Crear categoría</Button></form>
        </section>
      )}
    </div>
  );
}
