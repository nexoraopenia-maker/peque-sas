import Link from "next/link";
import { requirePermission } from "@/lib/rbac";
import { formatSoles } from "@/lib/billing/money";
import { areaReport } from "@/lib/pos/report";
import { limaDate } from "@/lib/utils/date";
import { addDaysStr, mondayOf, validateRange } from "@/lib/reports/pure";
import { ErrorBanner } from "@/components/dashboard/banner";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export const dynamic = "force-dynamic";
const BASE_NAME: Record<string, string> = { EFECTIVO: "Efectivo", YAPE_PLIN: "Billetera digital", TARJETA: "Tarjeta", TRANSFERENCIA: "Transferencia / otros" };

/** Caja central por áreas: ventas, devoluciones y cobros por área, medio de pago, trabajador y día. Diario, semanal, mensual o un rango propio. */
export default async function AreasPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const { tenantId } = await requirePermission("cash:use");
  const sp = await searchParams;
  const today = limaDate();
  const from = sp.from ?? today, to = sp.to ?? today;
  const bad = validateRange(from, to);
  const r = bad ? null : await areaReport(tenantId, from, to);
  const week = mondayOf(today), month = `${today.slice(0, 7)}-01`;
  const presets: [string, string, string][] = [["Hoy", today, today], ["Ayer", addDaysStr(today, -1), addDaysStr(today, -1)], ["Esta semana", week, today], ["Este mes", month, today]];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Caja por áreas</h1><Link href="/cash-register" className="text-sm underline">← Caja</Link></div>
      <p className="text-sm text-muted-foreground">Ventas = lo vendido; devoluciones = lo devuelto (la venta cerrada no cambia); neto = ventas − devoluciones. Los cobros se muestran por medio de pago. Hora de Lima. La utilidad (con egresos) está en Reportes.</p>
      <ErrorBanner message={bad ?? undefined} />
      <nav aria-label="Periodos" className="flex flex-wrap items-end gap-2 text-sm">
        {presets.map(([k, f, t]) => <Link key={k} href={`/cash-register/areas?from=${f}&to=${t}`} className={`rounded-md border px-3 py-2 ${f === from && t === to ? "border-primary bg-primary/10" : "border-border hover:bg-muted"}`}>{k}</Link>)}
        <form className="flex flex-wrap items-end gap-2">
          <Field label="Desde"><Input name="from" type="date" defaultValue={from} className="w-40" /></Field>
          <Field label="Hasta"><Input name="to" type="date" defaultValue={to} className="w-40" /></Field>
          <Button size="sm" variant="outline">Ver periodo</Button>
        </form>
        <a href={`/cash-register/areas/export?from=${from}&to=${to}`} className="rounded-md border border-border px-3 py-2 hover:bg-muted" data-testid="areas-csv">Descargar CSV</a>
      </nav>
      {r && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Resumen">
            {([["Ventas", `${r.salesCount} · ${formatSoles(r.salesCents)}`], ["Devoluciones", formatSoles(r.refundsCents)], ["Neto", formatSoles(r.netCents)], ["Ingresos / retiros de efectivo", `${formatSoles(r.deposits)} / ${formatSoles(r.withdrawals)}`]] as const).map(([k, v]) => (
              <div key={k} className="rounded-lg border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{k}</p><p className="text-lg font-bold" data-testid={`sum-${k}`}>{v}</p></div>
            ))}
          </section>
          <section className="space-y-1" aria-label="Por área"><h2 className="font-semibold">Por área</h2>
            <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="areas-table"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Área</th><th>Ventas</th><th>Devoluciones</th><th>Neto</th><th>Operaciones</th></tr></thead><tbody>
              {r.areas.map((a) => <tr key={a.key} className="border-t border-border" data-testid="area-row"><td className="p-2">{a.label}</td><td>{formatSoles(a.salesCents)}</td><td>{formatSoles(a.refundsCents)}</td><td className="font-medium">{formatSoles(a.netCents)}</td><td>{a.sales}</td></tr>)}
              {r.areas.length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={5}>Sin ventas en este periodo.</td></tr>}
            </tbody></table></div></section>
          <section className="space-y-1" aria-label="Por medio de pago"><h2 className="font-semibold">Cobros por medio de pago</h2>
            <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="methods-table"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Medio</th><th>Suma en caja como</th><th>Cobrado</th><th>Devuelto</th></tr></thead><tbody>
              {r.methods.map((m) => <tr key={m.code} className="border-t border-border" data-testid="method-row"><td className="p-2">{m.label}</td><td>{BASE_NAME[m.base] ?? m.base}</td><td>{formatSoles(m.cents)}</td><td>{formatSoles(m.refundsCents)}</td></tr>)}
              {r.methods.length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={4}>Sin cobros en este periodo.</td></tr>}
            </tbody></table></div></section>
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="space-y-1" aria-label="Por trabajador"><h2 className="font-semibold">Por trabajador</h2>
              <table className="w-full text-sm"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Trabajador</th><th>Ventas</th><th>Monto</th></tr></thead><tbody>
                {r.workers.map((w) => <tr key={w.userId} className="border-t border-border"><td className="p-2">{w.name}</td><td>{w.sales}</td><td>{formatSoles(w.cents)}</td></tr>)}
              </tbody></table></section>
            <section className="space-y-1" aria-label="Por día"><h2 className="font-semibold">Por día</h2>
              <table className="w-full text-sm"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Día</th><th>Ventas</th><th>Devoluciones</th></tr></thead><tbody>
                {r.days.map((d) => <tr key={d.day} className="border-t border-border"><td className="p-2">{d.day}</td><td>{formatSoles(d.salesCents)}</td><td>{formatSoles(d.refundsCents)}</td></tr>)}
              </tbody></table></section>
          </div>
        </>
      )}
    </div>
  );
}
