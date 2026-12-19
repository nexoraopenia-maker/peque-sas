import Link from "next/link";
import { notFound } from "next/navigation";
import { publicMenu } from "@/lib/menu/service";
import { onColor } from "@/lib/menu/color";
import { CartLink, RememberTable } from "@/components/menu/cart";
import { ProductArt } from "@/components/menu/product-art";
import { Badge } from "@/components/ui/badge";

const soles = (c: number) => `S/ ${(c / 100).toFixed(2)}`;
const anchor = (id: string) => `cat-${id || "destacados"}`;

export default async function CartaPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ m?: string }> }) {
  const { slug } = await params;
  const { m: mesa } = await searchParams;
  const menu = await publicMenu(slug);
  if (!menu) notFound();
  const { settings: s, items, categories } = menu;
  const table = mesa?.replace(/[^\w-]/g, "") || null;
  const groups = [{ id: "", name: "Destacados", items: items.filter((i) => i.featured) }, ...categories.map((c) => ({ id: c.id, name: c.name, items: items.filter((i) => i.categoryId === c.id && !i.featured) })), { id: "other", name: "Otros", items: items.filter((i) => !i.featured && !categories.some((c) => c.id === i.categoryId)) }].filter((g) => g.items.length > 0);
  return (
    <>
      <RememberTable slug={slug} tableId={table} />
      {s.note && <p className="rounded-xl border border-border bg-muted/40 p-3 text-center text-sm">{s.note}</p>}
      {!s.orderingEnabled && <p className="text-center text-xs text-muted-foreground">Esta carta es informativa: pide en caja.</p>}
      {items.length === 0 && <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">La carta aún no tiene platos publicados.</p>}

      {groups.length > 1 && (
        <nav className="sticky top-0 z-10 -mx-4 flex gap-2 overflow-x-auto bg-background/90 px-4 py-2 backdrop-blur" aria-label="Categorías de la carta" data-testid="carta-categories">
          {groups.map((g) => <a key={g.id || "feat"} href={`#${anchor(g.id)}`} className="shrink-0 rounded-full border border-border bg-card px-3 py-1.5 text-sm font-medium hover:bg-muted">{g.name}</a>)}
        </nav>
      )}

      {groups.map((g) => (
        <section key={g.id || "feat"} id={anchor(g.id)} className="scroll-mt-16 space-y-3" aria-label={g.name}>
          <h2 className="text-lg font-semibold" style={{ color: "var(--carta-primary)" }}>{g.name}</h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {g.items.map((i) => {
              const href = `/carta/${slug}/p/${i.id}${table ? `?m=${table}` : ""}`;
              const open = i.available && (i.configurable || s.orderingEnabled);
              return (
                <li key={i.id} className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm transition-shadow hover:shadow-md" data-testid="carta-item">
                  <div className="relative">
                    <ProductArt name={i.name} photoUrl={i.hasPhoto ? `/carta/${slug}/img/${i.id}` : null} illustration={i.illustration} template={i.template} visual={i.visual} className={`aspect-[4/3] w-full ${i.available ? "" : "opacity-60 grayscale"}`} rounded="rounded-none" />
                    <div className="absolute top-2 left-2 flex flex-wrap gap-1">
                      {i.promoLabel && <Badge tone="warning" className="bg-background/90 shadow-sm">{i.promoLabel}</Badge>}
                      {!i.available && <Badge tone="danger" className="bg-background/90 shadow-sm">Agotado</Badge>}
                    </div>
                  </div>
                  <div className="flex flex-1 flex-col gap-2 p-3">
                    <p className="leading-tight font-semibold">{i.name}</p>
                    {i.description && <p className="line-clamp-2 text-xs text-muted-foreground">{i.description}</p>}
                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-bold tabular-nums">{i.configurable ? <span className="text-xs font-normal text-muted-foreground">Desde </span> : null}{soles(i.priceCents)}{i.promoLabel && i.listPriceCents !== i.priceCents && <span className="ml-1 text-xs font-normal text-muted-foreground line-through">{soles(i.listPriceCents)}</span>}</p>
                      {open && <Link href={href} className="rounded-lg px-3 py-1.5 text-sm font-semibold" style={{ background: "var(--carta-accent)", color: onColor(s.accentColor) }} data-testid="carta-open">{i.configurable ? "Armar" : "Pedir"}<span className="sr-only"> {i.name}</span></Link>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {s.orderingEnabled && <CartLink slug={slug} color={s.accentColor} text={onColor(s.accentColor)} />}
    </>
  );
}
