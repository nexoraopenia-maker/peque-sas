"use client";
import * as React from "react";
import Link from "next/link";
import { Pencil, Search, Sparkles, Star, Tag } from "lucide-react";
import { toggleMenuVisibleAction, saveMenuProductPanelAction, type MenuRowState } from "@/actions/menu";
import { removeProductImageAction, uploadProductImageAction } from "@/actions/inventory";
import { ProductArt } from "@/components/menu/product-art";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { VisualChoice } from "@/lib/menu/composition";
import type { Template } from "@/lib/menu/presets";
import { cn } from "@/lib/utils";

export type BoardProduct = {
  id: string; name: string; categoryId: string | null; categoryName: string | null; priceCents: number; promoPriceCents: number | null; promoLabel: string | null;
  visible: boolean; featured: boolean; template: Template; allowHalves: boolean; groups: number; photoUrl: string | null; illustration: string; visual: VisualChoice[] | null;
};
type Status = "all" | "visible" | "featured" | "promo";
const STATUS: { key: Status; label: string }[] = [{ key: "all", label: "Todos" }, { key: "visible", label: "Publicados" }, { key: "featured", label: "Destacados" }, { key: "promo", label: "En oferta" }];
const NONE = "__none";
const soles = (c: number) => `S/ ${(c / 100).toFixed(2)}`;
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const onPromo = (p: BoardProduct) => p.promoPriceCents != null || !!p.promoLabel;

export function MenuBoard({ products, templates, photos }: {
  products: BoardProduct[]; templates: { value: Template; label: string }[]; photos: { canUpload: boolean; hint: string | null };
}) {
  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState<string>("all");
  const [status, setStatus] = React.useState<Status>("all");
  const [editing, setEditing] = React.useState<string | null>(null);
  const [visible, setVisible] = React.useState<Record<string, boolean>>({});   // estado optimista del interruptor (se descarta cuando llega el dato del servidor)
  const [seen, setSeen] = React.useState(products);
  if (seen !== products) { setSeen(products); setVisible({}); }

  const isVisible = (p: BoardProduct) => visible[p.id] ?? p.visible;
  const categories = React.useMemo(() => {
    const m = new Map<string, string>();
    for (const p of products) m.set(p.categoryId ?? NONE, p.categoryName ?? "Sin categoría");
    return [...m].map(([id, name]) => ({ id, name, count: products.filter((p) => (p.categoryId ?? NONE) === id).length })).sort((a, b) => (a.id === NONE ? 1 : b.id === NONE ? -1 : a.name.localeCompare(b.name, "es")));
  }, [products]);
  const counts: Record<Status, number> = { all: products.length, visible: products.filter(isVisible).length, featured: products.filter((p) => p.featured).length, promo: products.filter(onPromo).length };
  const q = norm(query.trim());
  const shown = products.filter((p) =>
    (!q || norm(`${p.name} ${p.categoryName ?? ""}`).includes(q)) &&
    (category === "all" || (p.categoryId ?? NONE) === category) &&
    (status === "all" || (status === "visible" ? isVisible(p) : status === "featured" ? p.featured : onPromo(p))));
  const current = products.find((p) => p.id === editing) ?? null;
  const filtered = q !== "" || category !== "all" || status !== "all";

  return (
    <section className="space-y-4" aria-label="Productos de la carta">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="w-full space-y-1 lg:max-w-sm">
          <label htmlFor="menu-search" id="menu-search-label" className="text-xs font-medium text-muted-foreground">Buscar en la carta</label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="menu-search" aria-labelledby="menu-search-label" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Producto o categoría…" className="pl-9" data-testid="menu-search" />
          </div>
        </div>
        <div className="flex flex-wrap gap-1 rounded-xl border border-border bg-muted/40 p-1" role="group" aria-label="Filtrar por estado">
          {STATUS.map((s) => (
            <button key={s.key} type="button" aria-pressed={status === s.key} onClick={() => setStatus(s.key)} data-testid={`menu-status-${s.key}`}
              className={cn("rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", status === s.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {s.label} <span className="ml-1 text-xs tabular-nums opacity-70">{counts[s.key]}</span>
            </button>
          ))}
        </div>
      </div>

      {categories.length > 1 && (
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Filtrar por categoría" data-testid="menu-category-chips">
          {[{ id: "all", name: "Todas", count: products.length }, ...categories].map((c) => (
            <button key={c.id} type="button" aria-pressed={category === c.id} onClick={() => setCategory(c.id)}
              className={cn("shrink-0 rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", category === c.id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}>
              {c.name} <span className="text-xs tabular-nums opacity-70">{c.count}</span>
            </button>
          ))}
        </div>
      )}

      <p className="text-sm text-muted-foreground" aria-live="polite" data-testid="menu-count">{shown.length === products.length ? `${products.length} producto${products.length === 1 ? "" : "s"}` : `${shown.length} de ${products.length} productos`}</p>

      {products.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          No hay productos terminados y vendibles. Créalos en <Link href="/products" className="underline">Inventario</Link> o usa «Crear carta de ejemplo» en <Link href="/menu?tab=apariencia" className="underline">Apariencia y QR</Link>.
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          Ningún producto coincide con la búsqueda. {filtered && <button type="button" className="underline" onClick={() => { setQuery(""); setCategory("all"); setStatus("all"); }}>Quitar filtros</button>}
        </div>
      ) : (
        <ul className="grid gap-2" data-testid="menu-products">
          {shown.map((p) => (
            <li key={p.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-2 pr-3 transition-colors hover:border-primary/40" data-testid="menu-product-row">
              <ProductArt name={p.name} photoUrl={p.photoUrl} illustration={p.illustration} template={p.template} visual={p.visual} className="size-16 shrink-0 sm:size-20" rounded="rounded-lg" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{p.name}</p>
                <p className="truncate text-xs text-muted-foreground">{p.categoryName ?? "Sin categoría"}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {p.featured && <Badge tone="info" className="gap-1"><Star className="size-3" aria-hidden />Destacado</Badge>}
                  {onPromo(p) && <Badge tone="warning" className="gap-1"><Tag className="size-3" aria-hidden />{p.promoLabel ?? "Oferta"}</Badge>}
                  {p.groups > 0 && <Badge className="gap-1"><Sparkles className="size-3" aria-hidden />Armable</Badge>}
                </div>
              </div>
              <div className="hidden text-right sm:block">
                <p className="font-semibold tabular-nums">{soles(p.promoPriceCents ?? p.priceCents)}</p>
                {p.promoPriceCents != null && p.promoPriceCents !== p.priceCents && <p className="text-xs text-muted-foreground line-through tabular-nums">{soles(p.priceCents)}</p>}
              </div>
              <div className="flex flex-col items-end gap-2 sm:flex-row sm:items-center sm:gap-3">
                <p className="font-semibold tabular-nums sm:hidden">{soles(p.promoPriceCents ?? p.priceCents)}</p>
                <PublishToggle product={p} checked={isVisible(p)} onOptimistic={(v) => setVisible((s) => ({ ...s, [p.id]: v }))} />
                <Button type="button" size="sm" variant="outline" onClick={() => setEditing(p.id)} aria-label={`Editar ${p.name}`} data-testid="menu-edit"><Pencil className="size-4" aria-hidden /><span className="hidden sm:inline">Editar</span></Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {current && <EditPanel key={current.id} product={current} visibleNow={isVisible(current)} templates={templates} photos={photos} onClose={() => setEditing(null)} />}
    </section>
  );
}

/** Interruptor «Publicado»: guarda al instante (el servidor vuelve a validar permiso, módulo y producto) y muestra Guardando… / Guardado o el error en su sitio. */
function PublishToggle({ product, checked, onOptimistic }: { product: BoardProduct; checked: boolean; onOptimistic: (v: boolean) => void }) {
  const [pending, start] = React.useTransition();
  const [msg, setMsg] = React.useState<MenuRowState>(undefined);
  React.useEffect(() => { if (msg?.ok) { const t = setTimeout(() => setMsg(undefined), 1800); return () => clearTimeout(t); } }, [msg]);
  const flip = () => {
    const next = !checked;
    onOptimistic(next);
    start(async () => {
      const r = await toggleMenuVisibleAction(product.id, next);
      if (!r?.ok) onOptimistic(!next);
      setMsg(r);
    });
  };
  return (
    <div className="flex items-center gap-2">
      <span className={cn("hidden text-xs md:inline", msg && !msg.ok ? "text-danger-fg" : "text-muted-foreground")} aria-live="polite" data-testid="publish-status">
        {pending ? "Guardando…" : msg ? (msg.ok ? "Guardado ✓" : msg.error) : checked ? "Publicado" : "Oculto"}
      </span>
      <button type="button" role="switch" aria-checked={checked} aria-label={`Publicado: ${product.name}`} onClick={flip} disabled={pending} data-testid="publish-toggle"
        className={cn("relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border-2 border-transparent transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-70", checked ? "bg-success" : "bg-muted-foreground/30")}>
        <span className={cn("inline-block size-6 rounded-full bg-white shadow transition-transform", checked ? "translate-x-5" : "translate-x-0")} />
      </button>
      {msg && !msg.ok && <span className="sr-only" role="alert">{msg.error}</span>}
    </div>
  );
}

function EditPanel({ product: p, visibleNow, templates, photos, onClose }: {
  product: BoardProduct; visibleNow: boolean; templates: { value: Template; label: string }[]; photos: { canUpload: boolean; hint: string | null }; onClose: () => void;
}) {
  const [state, action, pending] = React.useActionState(saveMenuProductPanelAction, undefined);
  const [template, setTemplate] = React.useState<Template>(p.template);
  const formId = `menu-edit-${p.id}`;
  return (
    <Drawer open onOpenChange={(o) => { if (!o) onClose(); }} title={p.name} description={`${p.categoryName ?? "Sin categoría"} · ${soles(p.priceCents)}`}
      footer={<div className="flex items-center justify-between gap-3">
        <p className={cn("text-sm", state && !state.ok ? "text-danger-fg" : "text-success-fg")} role="status" data-testid="panel-status">{pending ? "Guardando…" : state ? (state.ok ? state.message : state.error) : ""}</p>
        <div className="flex gap-2"><Button type="button" variant="outline" onClick={onClose}>Cerrar</Button><Button type="submit" form={formId} disabled={pending} data-testid="panel-save">Guardar cambios</Button></div>
      </div>}>
      <div className="space-y-6">
        <section className="space-y-3" aria-label="Imagen">
          <ProductArt name={p.name} photoUrl={p.photoUrl} illustration={p.illustration} template={p.template} visual={p.visual} className="aspect-[4/3] w-full" />
          <p className="text-xs text-muted-foreground">{p.photoUrl ? "Foto propia del producto." : p.visual ? "Ilustración del plato armado con una composición de muestra; el cliente elige sus opciones al pedir." : "Ilustración automática según el nombre. Sube una foto para reemplazarla."}</p>
          {photos.canUpload ? (
            <div className="flex flex-wrap items-end gap-2">
              <form action={uploadProductImageAction} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={p.id} /><input type="hidden" name="back" value="/menu" />
                <Field label="Foto (JPG, PNG o WebP, hasta 2 MB)"><Input name="image" type="file" accept="image/jpeg,image/png,image/webp" required className="max-w-60" /></Field>
                <Button size="sm" variant="outline">{p.photoUrl ? "Cambiar foto" : "Subir foto"}</Button>
              </form>
              {p.photoUrl && <form action={removeProductImageAction}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="back" value="/menu" /><Button size="sm" variant="ghost">Quitar foto</Button></form>}
            </div>
          ) : photos.hint && <p className="rounded-lg border border-border bg-muted/40 p-2 text-xs text-muted-foreground" data-testid="panel-photo-hint">{photos.hint}</p>}
        </section>

        <form id={formId} action={action} className="space-y-5" data-testid="menu-edit-form">
          <input type="hidden" name="productId" value={p.id} />
          <fieldset className="space-y-2"><legend className="mb-1 text-sm font-semibold">En la carta</legend>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="visible" defaultChecked={visibleNow} className="size-4" /> Publicado</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="featured" defaultChecked={p.featured} className="size-4" /> Destacado (sale primero)</label>
          </fieldset>
          <fieldset className="space-y-2"><legend className="mb-1 text-sm font-semibold">Plantilla visual</legend>
            <Field label={`Plantilla de ${p.name}`}><Select name="template" value={template} onChange={(e) => setTemplate(e.target.value as Template)}>{templates.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select></Field>
            {template === "PIZZA" && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="allowHalves" defaultChecked={p.allowHalves} className="size-4" /> Mitades (pizza): el cliente puede pedir dos mitades distintas</label>}
          </fieldset>
          <fieldset className="grid gap-3 sm:grid-cols-2"><legend className="mb-1 text-sm font-semibold">Oferta</legend>
            <Field label={`Etiqueta de oferta de ${p.name}`} hint="Ej.: 2x1, -20 %, Nuevo"><Input name="promoLabel" maxLength={40} defaultValue={p.promoLabel ?? ""} /></Field>
            <Field label={`Precio de oferta de ${p.name} (S/)`} hint={`Precio normal: ${soles(p.priceCents)}`}><Input name="promoPrice" inputMode="decimal" defaultValue={p.promoPriceCents != null ? (p.promoPriceCents / 100).toFixed(2) : ""} /></Field>
          </fieldset>
          <fieldset className="space-y-2"><legend className="mb-1 text-sm font-semibold">Grupos y opciones</legend>
            <p className="text-sm text-muted-foreground">{p.groups > 0 ? `${p.groups} grupo(s) de opciones: el cliente arma su pedido y ve el precio al instante.` : "Sin opciones: se vende tal cual."}</p>
            <Link href={`/menu/${p.id}`} className="inline-flex text-sm font-medium underline">Opciones y vista previa</Link>
          </fieldset>
        </form>
      </div>
    </Drawer>
  );
}
