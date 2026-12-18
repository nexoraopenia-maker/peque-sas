import Link from "next/link";
import { notFound } from "next/navigation";
import { publicMenu, loadProduct } from "@/lib/menu/service";
import { onColor } from "@/lib/menu/color";
import { ProductConfigurator, RememberTable } from "@/components/menu/cart";

export default async function CartaProductPage({ params, searchParams }: { params: Promise<{ slug: string; productId: string }>; searchParams: Promise<{ m?: string }> }) {
  const { slug, productId } = await params;
  const { m: mesa } = await searchParams;
  const menu = await publicMenu(slug);
  if (!menu) notFound();
  const lp = await loadProduct(menu.settings.tenantId, productId.replace(/[^\w-]/g, ""), { requireVisible: true });
  if (!lp) notFound();
  const s = menu.settings;
  return (
    <div className="space-y-3">
      <RememberTable slug={slug} tableId={mesa?.replace(/[^\w-]/g, "") || null} />
      <p className="text-sm"><Link href={`/carta/${slug}`} className="underline">← Volver a la carta</Link></p>
      <h2 className="text-xl font-bold" data-testid="carta-product-title">{lp.product.name}</h2>
      {lp.product.description && <p className="text-sm text-muted-foreground">{lp.product.description}</p>}
      {!lp.product.available ? <p className="rounded-lg border border-border p-4 text-sm" role="status">{lp.product.reason ?? "No disponible"} por ahora.</p> : (
        <ProductConfigurator slug={slug} productId={lp.product.id} name={lp.product.name} template={lp.template} config={lp.config} accent={s.accentColor} accentText={onColor(s.accentColor)} orderable={s.orderingEnabled}
          groups={lp.groups.map((g) => ({ id: g.id, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, allowHalves: g.allowHalves, options: g.options.map((o) => ({ id: o.id, name: o.name, priceCents: o.priceCents, includedQuantity: o.includedQuantity, maxQuantity: o.maxQuantity, isRequired: o.isRequired, isAvailable: o.isAvailable, presetKey: o.presetKey })) }))} />
      )}
    </div>
  );
}
