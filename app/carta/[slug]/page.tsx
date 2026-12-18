import Link from "next/link";
import { notFound } from "next/navigation";
import { publicMenu } from "@/lib/menu/service";
import { onColor } from "@/lib/menu/color";
import { CartLink, RememberTable } from "@/components/menu/cart";
import { Badge } from "@/components/ui/badge";

const soles = (c: number) => `S/ ${(c / 100).toFixed(2)}`;

export default async function CartaPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ m?: string }> }) {
  const { slug } = await params;
  const { m: mesa } = await searchParams;
  const menu = await publicMenu(slug);
  if (!menu) notFound();
  const { settings: s, items, categories } = menu;
  const groups = [{ id: "", name: "Destacados", items: items.filter((i) => i.featured) }, ...categories.map((c) => ({ id: c.id, name: c.name, items: items.filter((i) => i.categoryId === c.id && !i.featured) })), { id: "other", name: "Otros", items: items.filter((i) => !i.featured && !categories.some((c) => c.id === i.categoryId)) }].filter((g) => g.items.length > 0);
  return (
    <>
      <RememberTable slug={slug} tableId={mesa?.replace(/[^\w-]/g, "") || null} />
      {s.note && <p className="rounded-lg border border-border bg-muted/40 p-3 text-center text-sm">{s.note}</p>}
      {!s.orderingEnabled && <p className="text-center text-xs text-muted-foreground">Esta carta es informativa: pide en caja.</p>}
      {items.length === 0 && <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">La carta aún no tiene platos publicados.</p>}
      {groups.map((g) => (
        <section key={g.id || "feat"} className="space-y-2" aria-label={g.name}>
          <h2 className="text-lg font-semibold" style={{ color: "var(--carta-primary)" }}>{g.name}</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {g.items.map((i) => (
              <li key={i.id} className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-card p-4" data-testid="carta-item">
                <div><p className="flex flex-wrap items-center gap-2 font-medium">{i.name}{i.promoLabel && <Badge tone="warning">{i.promoLabel}</Badge>}{!i.available && <Badge tone="danger">Agotado</Badge>}</p>
                  {i.description && <p className="mt-1 text-sm text-muted-foreground">{i.description}</p>}</div>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold">{i.configurable ? "Desde " : ""}{soles(i.priceCents)}{i.promoLabel && i.listPriceCents !== i.priceCents && <span className="ml-2 text-xs font-normal text-muted-foreground line-through">{soles(i.listPriceCents)}</span>}</p>
                  {i.available && (i.configurable || s.orderingEnabled) && <Link href={`/carta/${slug}/p/${i.id}${mesa ? `?m=${mesa.replace(/[^\w-]/g, "")}` : ""}`} className="rounded-lg px-3 py-2 text-sm font-semibold" style={{ background: "var(--carta-accent)", color: onColor(s.accentColor) }} data-testid="carta-open">{i.configurable ? "Armar" : "Pedir"}<span className="sr-only"> {i.name}</span></Link>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {s.orderingEnabled && <CartLink slug={slug} color={s.accentColor} text={onColor(s.accentColor)} />}
    </>
  );
}
