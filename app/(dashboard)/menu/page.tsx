import Link from "next/link";
import { BarChart3, ExternalLink, Palette, Upload, UtensilsCrossed } from "lucide-react";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";
import { db } from "@/lib/db";
import { getStorage, STORAGE_HINT } from "@/lib/storage";
import { MENU_HINT, TEMPLATES_HINT, defaultVisuals, getSettings, listMenuProducts, menuReady, suggestSlug, templatesReady } from "@/lib/menu/service";
import { TEMPLATES, TEMPLATES_0032, TEMPLATE_LABEL, isTemplate, type Template } from "@/lib/menu/presets";
import { illustrationFor, illustrationUrl } from "@/lib/menu/illustrations";
import { seedDemoMenuAction } from "@/actions/menu";
import { MenuBoard, type BoardProduct } from "@/components/menu/admin/menu-board";
import { AppearanceForm } from "@/components/menu/admin/appearance-form";
import { QrSvg } from "@/components/menu/qr-svg";
import { PrintButton } from "@/components/ui/print-button";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
const base = () => (process.env.APP_URL ?? "").replace(/\/$/, "");

export default async function MenuAdminPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; tab?: string }> }) {
  const user = await requireModule("MENU");
  const { tenantId } = await requirePermission("menu:manage");
  const { e, ok, tab: rawTab } = await searchParams;
  const tab = rawTab === "apariencia" ? "apariencia" : "productos";
  const ready = await menuReady();
  const [s, products, tables] = await Promise.all([getSettings(tenantId), listMenuProducts(tenantId), ready && tab === "apariencia" ? db.diningTable.findMany({ where: { tenantId, isActive: true }, orderBy: { name: "asc" } }).catch(() => []) : []]);
  const newTemplates = ready ? await templatesReady() : false;
  const slug = s?.slug ?? (ready ? await suggestSlug(user.tenant?.name ?? "mi-carta") : "");
  const url = `${base()}/carta/${slug}`;

  const storage = !!getStorage();
  const seePhotos = storage && (userCan(user, "inventory:manage") || userCan(user, "cash:use"));
  const canUpload = storage && userCan(user, "inventory:manage");
  const templateOf = (t: string | undefined): Template => (t && isTemplate(t) ? t : "GENERIC");
  const visuals = tab === "productos" ? await defaultVisuals(tenantId, products.filter((p) => p.groups > 0 && templateOf(p.menu?.template) !== "GENERIC").map((p) => p.id)) : new Map();
  const board: BoardProduct[] = products.map((p) => {
    const template = templateOf(p.menu?.template);
    return { id: p.id, name: p.name, categoryId: p.categoryId, categoryName: p.categoryName, priceCents: p.priceCents, promoPriceCents: p.menu?.promoPriceCents ?? null, promoLabel: p.menu?.promoLabel ?? null,
      visible: p.menu?.visible ?? false, featured: p.menu?.featured ?? false, template, allowHalves: p.menu?.allowHalves ?? false, groups: p.groups,
      photoUrl: seePhotos && p.imageKey ? `/products/${p.id}/image` : null, illustration: illustrationUrl(illustrationFor({ name: p.name, template, categoryName: p.categoryName })), visual: visuals.get(p.id) ?? null };
  });
  const templates = TEMPLATES.filter((t) => newTemplates || !TEMPLATES_0032.includes(t)).map((t) => ({ value: t, label: TEMPLATE_LABEL[t] }));
  const published = board.filter((p) => p.visible).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold">Carta digital
            {ready && (s?.enabled ? <Badge tone="success" data-testid="menu-state">Publicada</Badge> : <Badge tone="warning" data-testid="menu-state">No publicada</Badge>)}</h1>
          <p className="text-sm text-muted-foreground">{published} de {board.length} productos visibles para tus clientes{s?.orderingEnabled ? " · pedidos por QR activos" : ""}.</p>
        </div>
        <nav className="flex flex-wrap gap-2 text-sm" aria-label="Accesos de la carta">
          {s?.enabled && <Link href={`/carta/${s.slug}`} target="_blank" className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 hover:bg-muted"><ExternalLink className="size-4" aria-hidden />Ver carta pública</Link>}
          <Link href="/menu/import" className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 hover:bg-muted" data-testid="menu-import-link"><Upload className="size-4" aria-hidden />Importar carta</Link>
          <Link href="/menu/stats" className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 hover:bg-muted" data-testid="menu-stats-link"><BarChart3 className="size-4" aria-hidden />Estadísticas</Link>
          <Link href="/pos" className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 hover:bg-muted">Cafetería y mesas</Link>
        </nav>
      </div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning" data-testid="menu-migration-warning">{MENU_HINT}.</Alert>}
      {ready && !newTemplates && <Alert tone="warning" data-testid="menu-templates-warning">{TEMPLATES_HINT}.</Alert>}
      {ready && (
        <>
          <nav className="flex gap-1 border-b border-border" aria-label="Secciones de la carta">
            {[{ key: "productos", href: "/menu", label: "Productos", icon: UtensilsCrossed }, { key: "apariencia", href: "/menu?tab=apariencia", label: "Apariencia y QR", icon: Palette }].map((t) => (
              <Link key={t.key} href={t.href} aria-current={tab === t.key ? "page" : undefined} data-testid={`menu-tab-${t.key}`}
                className={cn("-mb-px inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors", tab === t.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                <t.icon className="size-4" aria-hidden />{t.label}
              </Link>
            ))}
          </nav>

          {tab === "productos" ? (
            <MenuBoard products={board} templates={templates} photos={{ canUpload, hint: storage ? (canUpload ? null : "Las fotos las gestiona quien administra el Inventario.") : `${STORAGE_HINT} Mientras tanto se usan ilustraciones automáticas.` }} />
          ) : (
            <div className="space-y-6">
              <AppearanceForm base={base()} s={{ slug, title: s?.title ?? "", tagline: s?.tagline ?? "", contactPhone: s?.contactPhone ?? "", primaryColor: s?.primaryColor ?? "#0f766e", accentColor: s?.accentColor ?? "#f59e0b", note: s?.note ?? "", enabled: s?.enabled ?? false, orderingEnabled: s?.orderingEnabled ?? false, takeawayEnabled: s?.takeawayEnabled ?? true }} />

              {s ? (
                <section className="space-y-3 rounded-xl border border-border p-4" aria-label="Códigos QR" data-testid="qr-section"><h2 className="font-semibold">Códigos QR</h2>
                  <div className="flex flex-wrap items-start gap-6">
                    <div className="space-y-1 text-center"><QrSvg text={url} label="Código QR de la carta" /><p className="max-w-48 text-xs break-all" data-testid="menu-url">{url}</p><p className="text-sm font-medium">Carta general</p></div>
                    {tables.map((t) => <div key={t.id} className="space-y-1 text-center"><QrSvg text={`${url}?m=${t.id}`} label={`Código QR de la mesa ${t.name}`} size={120} /><p className="text-sm font-medium">Mesa {t.name}</p></div>)}
                  </div>
                  <PrintButton label="Imprimir códigos QR" />
                  <p className="text-xs text-muted-foreground">El código de cada mesa lleva el pedido directamente a esa mesa. {!s.enabled ? "La carta aún no está publicada: actívala arriba." : ""}</p>
                </section>
              ) : <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Guarda los ajustes para generar los códigos QR.</p>}

              <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4" aria-label="Carta de ejemplo">
                <div><h2 className="font-semibold">Carta de ejemplo</h2><p className="text-sm text-muted-foreground">Agrega platos armables de demostración (hamburguesa, pizza, helado, waffle, malteada, postre, bebida y café) con sus insumos. No toca lo que ya existe.</p></div>
                <form action={seedDemoMenuAction}><ConfirmSubmit message="¿Crear la carta de ejemplo? Agrega platos e insumos de demostración (no toca lo que ya existe)." size="sm" variant="outline" data-testid="seed-demo">Crear carta de ejemplo</ConfirmSubmit></form>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
