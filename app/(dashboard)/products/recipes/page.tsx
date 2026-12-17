import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { formatSoles } from "@/lib/billing/money";
import { loadCatalog } from "@/lib/inventory/catalog";
import { getRecipe } from "@/lib/inventory/recipes";
import { formatMilliAsSoles } from "@/lib/inventory/pricing";
import { deactivateRecipeAction } from "@/actions/inventory";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import { RecipeEditor } from "@/components/inventory/recipe-editor";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export default async function RecipesPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; p?: string }> }) {
  await requireModule("INVENTORY");
  const { tenantId } = await requirePermission("inventory:manage");
  const { e, ok, p } = await searchParams;
  const { ready, rows } = await loadCatalog(tenantId);
  const product = rows.find((r) => r.id === p);
  const recipe = product && ready ? await getRecipe(tenantId, product.id) : null;
  const withRecipe = rows.filter((r) => r.hasRecipe);
  // los ingredientes pueden ser cualquier producto activo que no tenga a su vez una receta ni sea el propio producto
  const options = rows.filter((r) => r.id !== product?.id && r.stockMode === "OWN").map((r) => ({ id: r.id, unit: r.unit, label: `${r.name} (${r.stock} ${r.unit})` }));

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Inventario</h1>
      <InventoryNav active="/products/recipes" />
      <ErrorBanner message={e} />
      <OkBanner message={ok} />
      {!ready ? <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg">Falta aplicar la migración <b>0027</b>: las recetas aún no están disponibles.</p> : (
        <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
          <aside className="space-y-3">
            <h2 className="font-semibold">Productos</h2>
            <p className="text-xs text-muted-foreground">Elige el producto cuya ficha técnica quieres crear o editar. Con receta activa, cada venta descuenta sus ingredientes (una sola vez por venta) y el producto aparece «agotado» si faltan insumos.</p>
            <ul className="max-h-[60vh] space-y-1 overflow-y-auto text-sm" data-testid="recipe-products">
              {rows.filter((r) => r.sellable).map((r) => (
                <li key={r.id}><Link href={`/products/recipes?p=${r.id}`} className={`flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-muted ${r.id === p ? "bg-accent font-medium" : ""}`}>{r.name}<span className="text-xs text-muted-foreground">{r.hasRecipe ? (r.stockMode === "RECIPE" ? "con receta" : "receta inactiva") : "sin receta"}</span></Link></li>
              ))}
              {rows.filter((r) => r.sellable).length === 0 && <li className="text-muted-foreground">Aún no hay productos vendibles.</li>}
            </ul>
            <p className="text-xs text-muted-foreground">{withRecipe.length} {withRecipe.length === 1 ? "producto con receta" : "productos con receta"}.</p>
          </aside>
          <section className="space-y-4">
            {!product ? <p className="text-muted-foreground">Elige un producto de la lista.</p> : (
              <>
                <h2 className="text-xl font-semibold">Ficha técnica de «{product.name}»</h2>
                {recipe && recipe.lines.length > 0 && (
                  <div className="space-y-1 rounded-lg border border-border p-3 text-sm" data-testid="recipe-summary">
                    <p>Costo por unidad: <b>{recipe.complete ? formatSoles(recipe.costCents) : `${formatSoles(recipe.costCents)} (parcial: faltan costos)`}</b> · Precio de venta {formatSoles(product.priceCents)}{recipe.complete && <> · Margen <b>{formatSoles(product.priceCents - recipe.costCents)}</b></>}</p>
                    <p>Se pueden preparar con los insumos actuales: <b data-testid="makeable">{recipe.makeable ?? 0}</b></p>
                    <table className="mt-2 w-full text-xs">
                      <thead className="text-left text-muted-foreground"><tr><th>Ingrediente</th><th>Cantidad</th><th>Hay</th><th>Costo unitario</th><th>Costo</th></tr></thead>
                      <tbody>{recipe.lines.map((l) => <tr key={l.ingredientId} className="border-t border-border"><td>{l.name}</td><td>{l.quantity} {l.unit}</td><td className={l.stock < l.quantity ? "text-danger-fg" : ""}>{l.stock} {l.unit}</td><td>{l.unitCostMilli === null ? "—" : `S/ ${formatMilliAsSoles(l.unitCostMilli)}`}</td><td>{l.lineCostCents === null ? "—" : formatSoles(l.lineCostCents)}</td></tr>)}</tbody>
                    </table>
                  </div>
                )}
                <RecipeEditor key={`${product.id}-${recipe?.lines.length ?? 0}`} productId={product.id} options={options} initial={recipe?.lines.map((l) => ({ ingredientId: l.ingredientId, quantity: l.quantity })) ?? []} notes={recipe?.notes ?? ""} deduct={recipe?.stockMode === "RECIPE"} />
                {recipe?.exists && recipe.isActive && <form action={deactivateRecipeAction}><input type="hidden" name="productId" value={product.id} /><Button variant="outline" size="sm">Desactivar la receta (vuelve al stock propio; el historial se conserva)</Button></form>}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
