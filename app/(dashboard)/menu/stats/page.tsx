import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { formatSoles } from "@/lib/billing/money";
import { foodReport } from "@/lib/menu/report";
import { limaDate } from "@/lib/utils/date";
import { addDaysStr, mondayOf, validateRange } from "@/lib/reports/pure";
import { ErrorBanner } from "@/components/dashboard/banner";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export const dynamic = "force-dynamic";

/** Estadísticas de Food Experience: platos armados por canal y plantilla, opciones más pedidas, quitados e insumos consumidos. Hora de Lima. */
export default async function FoodStatsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  await requireModule("MENU");
  const { tenantId } = await requirePermission("menu:manage");
  const sp = await searchParams;
  const today = limaDate();
  const from = sp.from ?? `${today.slice(0, 7)}-01`, to = sp.to ?? today;
  const bad = validateRange(from, to);
  const r = bad ? null : await foodReport(tenantId, from, to);
  const presets: [string, string, string][] = [["Hoy", today, today], ["Ayer", addDaysStr(today, -1), addDaysStr(today, -1)], ["Esta semana", mondayOf(today), today], ["Este mes", `${today.slice(0, 7)}-01`, today]];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Estadísticas de Food Experience</h1><Link href="/menu" className="text-sm underline">← Carta digital</Link></div>
      <p className="text-sm text-muted-foreground">Platos armados en comandas confirmadas (por el personal o por QR), sin los anulados. «Valor pedido» es lo que valían al pedirlos; <b>no es lo cobrado</b> (descuentos, medios de pago y devoluciones están en «Caja por áreas»). El costo de insumos es una estimación y solo incluye los insumos con costo registrado. Hora de Lima.</p>
      <ErrorBanner message={bad ?? undefined} />
      <nav aria-label="Periodos" className="flex flex-wrap items-end gap-2 text-sm">
        {presets.map(([k, f, t]) => <Link key={k} href={`/menu/stats?from=${f}&to=${t}`} className={`rounded-md border px-3 py-2 ${f === from && t === to ? "border-primary bg-primary/10" : "border-border hover:bg-muted"}`}>{k}</Link>)}
        <form className="flex flex-wrap items-end gap-2"><Field label="Desde"><Input name="from" type="date" defaultValue={from} className="w-40" /></Field><Field label="Hasta"><Input name="to" type="date" defaultValue={to} className="w-40" /></Field><Button size="sm" variant="outline">Ver periodo</Button></form>
        <a href={`/menu/stats/export?from=${from}&to=${to}`} className="rounded-md border border-border px-3 py-2 hover:bg-muted" data-testid="food-csv">Descargar CSV</a>
      </nav>
      {r && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Resumen">
            {([["Comandas con platos armados", String(r.totals.orders)], ["Platos armados", String(r.totals.units)], ["Valor pedido", formatSoles(r.totals.valueCents)], ["De ello, extras de pago", formatSoles(r.totals.extrasCents)]] as const).map(([k, v]) => (
              <div key={k} className="rounded-lg border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{k}</p><p className="text-lg font-bold" data-testid={`food-${k}`}>{v}</p></div>
            ))}
          </section>
          {r.pendingQr > 0 && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg" data-testid="food-pending">Hay {r.pendingQr} pedido(s) por QR de este periodo sin confirmar: no cuentan hasta que el personal los confirme.</p>}
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="space-y-1" aria-label="Por canal"><h2 className="font-semibold">Por canal</h2>
              <table className="w-full text-sm" data-testid="food-channels"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Canal</th><th>Comandas</th><th>Platos</th><th>Valor pedido</th></tr></thead><tbody>
                {r.channels.map((c) => <tr key={c.source} className="border-t border-border"><td className="p-2">{c.label}</td><td>{c.orders}</td><td>{c.units}</td><td>{formatSoles(c.valueCents)}</td></tr>)}
                {r.channels.length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={4}>Sin platos armados en este periodo.</td></tr>}
              </tbody></table></section>
            <section className="space-y-1" aria-label="Por categoría"><h2 className="font-semibold">Por tipo de plato</h2>
              <table className="w-full text-sm" data-testid="food-templates"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Tipo</th><th>Platos</th><th>Valor pedido</th></tr></thead><tbody>
                {r.templates.map((t) => <tr key={t.template} className="border-t border-border"><td className="p-2">{t.label}</td><td>{t.units}</td><td>{formatSoles(t.valueCents)}</td></tr>)}
              </tbody></table></section>
          </div>
          <section className="space-y-1" aria-label="Platos"><h2 className="font-semibold">Platos más pedidos</h2>
            <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="food-dishes"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Plato</th><th>Unidades</th><th>Valor pedido</th><th>Extras</th></tr></thead><tbody>
              {r.dishes.map((d) => <tr key={d.productId} className="border-t border-border"><td className="p-2">{d.name}</td><td>{d.units}</td><td>{formatSoles(d.valueCents)}</td><td>{formatSoles(d.extrasCents)}</td></tr>)}
            </tbody></table></div></section>
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="space-y-1" aria-label="Opciones"><h2 className="font-semibold">Opciones e ingredientes más elegidos</h2>
              <table className="w-full text-sm" data-testid="food-options"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Grupo</th><th>Opción</th><th>Veces</th><th>Extras</th></tr></thead><tbody>
                {r.options.map((o) => <tr key={`${o.group}/${o.name}`} className="border-t border-border"><td className="p-2">{o.group}</td><td>{o.name}</td><td>{o.units}</td><td>{formatSoles(o.extrasCents)}</td></tr>)}
              </tbody></table></section>
            <section className="space-y-1" aria-label="Quitados"><h2 className="font-semibold">Lo que más se quita</h2>
              <table className="w-full text-sm" data-testid="food-removals"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Ingrediente</th><th>Veces</th></tr></thead><tbody>
                {r.removals.map((x) => <tr key={x.name} className="border-t border-border"><td className="p-2">{x.name}</td><td>{x.units}</td></tr>)}
                {r.removals.length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={2}>Nada quitado en este periodo.</td></tr>}
              </tbody></table></section>
          </div>
          <section className="space-y-1" aria-label="Insumos"><h2 className="font-semibold">Insumos consumidos por las opciones</h2>
            <p className="text-xs text-muted-foreground" data-testid="food-cost">Costo estimado: {formatSoles(r.cost.cents)} · {r.cost.coveredItems} de {r.cost.totalItems} insumos tienen costo registrado{r.cost.coveredItems < r.cost.totalItems ? " (el costo real es mayor)" : ""}.</p>
            <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="food-consumption"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Insumo</th><th>Cantidad</th><th>Costo estimado</th></tr></thead><tbody>
              {r.consumption.map((c) => <tr key={c.productId} className="border-t border-border"><td className="p-2">{c.name}</td><td>{c.quantity} {c.unit}</td><td>{c.costCents === null ? "sin costo" : formatSoles(c.costCents)}</td></tr>)}
            </tbody></table></div></section>
        </>
      )}
    </div>
  );
}
