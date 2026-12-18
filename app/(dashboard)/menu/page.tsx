import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { db } from "@/lib/db";
import { formatSoles } from "@/lib/billing/money";
import { MENU_HINT, TEMPLATES_HINT, getSettings, listMenuProducts, menuReady, suggestSlug, templatesReady } from "@/lib/menu/service";
import { TEMPLATES, TEMPLATES_0032, TEMPLATE_LABEL } from "@/lib/menu/presets";
import { saveMenuProductAction, saveMenuSettingsAction, seedDemoMenuAction } from "@/actions/menu";
import { QrSvg } from "@/components/menu/qr-svg";
import { PrintButton } from "@/components/ui/print-button";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";
const base = () => (process.env.APP_URL ?? "").replace(/\/$/, "");

export default async function MenuAdminPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const user = await requireModule("POS");
  const { tenantId } = await requirePermission("menu:manage");
  const { e, ok } = await searchParams;
  const ready = await menuReady();
  const [s, products, tables] = await Promise.all([getSettings(tenantId), listMenuProducts(tenantId), ready ? db.diningTable.findMany({ where: { tenantId, isActive: true }, orderBy: { name: "asc" } }).catch(() => []) : []]);
  const newTemplates = ready ? await templatesReady() : false;
  const slug = s?.slug ?? (ready ? await suggestSlug(user.tenant?.name ?? "mi-carta") : "");
  const url = `${base()}/carta/${slug}`;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Carta digital y configurador</h1><p className="flex gap-3 text-sm underline"><Link href="/pos">Cafetería y mesas</Link><Link href="/menu/stats" data-testid="menu-stats-link">Estadísticas</Link>{s?.enabled && <Link href={`/carta/${s.slug}`} target="_blank">Ver la carta pública</Link>}</p></div>
      <p className="text-sm text-muted-foreground">Publica tu carta con un código QR. Los clientes arman sus platos (hamburguesas, pizzas, helados, waffles, malteadas, postres, bebidas…), ven el precio al instante y envían el pedido: llega a Cafetería y mesas como «Pedido por QR» y, al confirmarlo, a cocina y al inventario. Las ilustraciones son de referencia, no fotografías.</p>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning" data-testid="menu-migration-warning">{MENU_HINT}.</Alert>}
      {ready && !newTemplates && <Alert tone="warning" data-testid="menu-templates-warning">{TEMPLATES_HINT}.</Alert>}
      {ready && (
        <>
          <section className="space-y-2 rounded-lg border border-border p-4" aria-label="Ajustes"><h2 className="font-semibold">Ajustes de la carta</h2>
            <form action={saveMenuSettingsAction} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" data-testid="menu-settings-form">
              <Field label="Dirección pública (letras, números y guiones)" hint={`${base()}/carta/…`}><Input name="slug" required defaultValue={slug} maxLength={40} /></Field>
              <Field label="Título de la carta"><Input name="title" maxLength={60} defaultValue={s?.title ?? ""} /></Field>
              <Field label="Frase corta"><Input name="tagline" maxLength={120} defaultValue={s?.tagline ?? ""} /></Field>
              <Field label="Teléfono de contacto"><Input name="contactPhone" maxLength={20} defaultValue={s?.contactPhone ?? ""} /></Field>
              <Field label="Color principal"><Input name="primaryColor" type="color" defaultValue={s?.primaryColor ?? "#0f766e"} className="h-11 w-24 p-1" /></Field>
              <Field label="Color de botones"><Input name="accentColor" type="color" defaultValue={s?.accentColor ?? "#f59e0b"} className="h-11 w-24 p-1" /></Field>
              <Field label="Aviso para los clientes (opcional)" className="sm:col-span-2"><Input name="note" maxLength={300} defaultValue={s?.note ?? ""} /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={s?.enabled ?? false} /> Carta publicada</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="orderingEnabled" defaultChecked={s?.orderingEnabled ?? false} /> Recibir pedidos por QR</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="takeawayEnabled" defaultChecked={s?.takeawayEnabled ?? true} /> Admitir pedidos para llevar (sin mesa)</label>
              <Button className="sm:col-span-2 lg:col-span-4">Guardar ajustes</Button>
            </form>
          </section>

          {s && (
            <section className="space-y-2 rounded-lg border border-border p-4" aria-label="Códigos QR" data-testid="qr-section"><h2 className="font-semibold">Códigos QR</h2>
              <div className="flex flex-wrap items-start gap-6">
                <div className="space-y-1 text-center"><QrSvg text={url} label="Código QR de la carta" /><p className="text-xs break-all" data-testid="menu-url">{url}</p><p className="text-sm font-medium">Carta general</p></div>
                {tables.map((t) => <div key={t.id} className="space-y-1 text-center"><QrSvg text={`${url}?m=${t.id}`} label={`Código QR de la mesa ${t.name}`} size={120} /><p className="text-sm font-medium">Mesa {t.name}</p></div>)}
              </div>
              <PrintButton label="Imprimir códigos QR" />
              <p className="text-xs text-muted-foreground">El código de cada mesa lleva el pedido directamente a esa mesa. {!s.enabled ? "La carta aún no está publicada: actívala en los ajustes." : ""}</p>
            </section>
          )}

          <section className="space-y-2" aria-label="Productos"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Productos de la carta</h2>
            <form action={seedDemoMenuAction}><ConfirmSubmit message="¿Crear la carta de ejemplo? Agrega platos e insumos de demostración (no toca lo que ya existe)." size="sm" variant="outline" data-testid="seed-demo">Crear carta de ejemplo</ConfirmSubmit></form></div>
            <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="menu-products"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Producto</th><th>Precio</th><th>En la carta</th><th>Plantilla y oferta</th><th></th></tr></thead><tbody>
              {products.map((p) => (
                <tr key={p.id} className="border-t border-border align-top" data-testid="menu-product-row"><td className="p-2 font-medium">{p.name}<span className="block text-xs text-muted-foreground">{p.categoryName ?? "Sin categoría"} · {p.groups} grupo(s)</span></td><td>{formatSoles(p.priceCents)}</td>
                  <td colSpan={3}><form action={saveMenuProductAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="productId" value={p.id} />
                    <label className="flex items-center gap-1"><input type="checkbox" name="visible" defaultChecked={p.menu?.visible ?? false} /> Publicado</label>
                    <label className="flex items-center gap-1"><input type="checkbox" name="featured" defaultChecked={p.menu?.featured ?? false} /> Destacado</label>
                    <Field label={`Plantilla de ${p.name}`}><Select name="template" defaultValue={p.menu?.template ?? "GENERIC"} className="w-64">{TEMPLATES.filter((t) => newTemplates || !TEMPLATES_0032.includes(t)).map((t) => <option key={t} value={t}>{TEMPLATE_LABEL[t]}</option>)}</Select></Field>
                    <label className="flex items-center gap-1"><input type="checkbox" name="allowHalves" defaultChecked={p.menu?.allowHalves ?? false} /> Mitades (pizza)</label>
                    <Field label={`Etiqueta de oferta de ${p.name}`}><Input name="promoLabel" maxLength={40} defaultValue={p.menu?.promoLabel ?? ""} className="w-32" /></Field>
                    <Field label={`Precio de oferta de ${p.name} (S/)`}><Input name="promoPrice" inputMode="decimal" defaultValue={p.menu?.promoPriceCents != null ? (p.menu.promoPriceCents / 100).toFixed(2) : ""} className="w-28" /></Field>
                    <Button size="sm" variant="outline">Guardar {p.name}</Button><Link href={`/menu/${p.id}`} className="text-sm underline">Opciones y vista previa</Link></form></td></tr>
              ))}
              {products.length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={5}>No hay productos terminados y vendibles. Crea productos en Inventario o usa «Crear carta de ejemplo».</td></tr>}
            </tbody></table></div></section>
        </>
      )}
    </div>
  );
}
