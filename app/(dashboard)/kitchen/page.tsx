import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { posReady } from "@/lib/pos/payments";
import { POS_HINT } from "@/lib/pos/tables";
import { kitchenBoard, kitchenNote } from "@/lib/pos/orders";
import { NEXT_ACTION, ORDER_LABEL, urgency, type OrderStatus } from "@/lib/pos/orders-pure";
import { advanceOrderAction } from "@/actions/pos";
import { AutoRefresh } from "@/components/dashboard/auto-refresh";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";
const COLUMNS: { title: string; statuses: OrderStatus[] }[] = [
  { title: "Por preparar", statuses: ["RECEIVED", "CONFIRMED"] },
  { title: "En preparación", statuses: ["PREPARING"] },
  { title: "Listos para entregar", statuses: ["READY"] },
];
const URG = { ok: "success", warn: "warning", late: "danger" } as const;
const URG_LABEL = { ok: "A tiempo", warn: "Demora", late: "Atrasada" } as const;

/** Pantalla de cocina: se actualiza sola cada 5 segundos (Vercel Hobby no ofrece conexiones permanentes; con sockets sería en vivo). Las esperas se calculan en el servidor. */
export default async function KitchenPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  await requireModule("POS");
  const { tenantId } = await requirePermission("kitchen:use");
  const { e, ok } = await searchParams;
  const ready = await posReady();
  const cards = await kitchenBoard(tenantId);
  return (
    <div className="space-y-4">
      <AutoRefresh seconds={5} />
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Cocina</h1><Link href="/pos" className="text-sm underline">Cafetería y mesas</Link></div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning">{POS_HINT}.</Alert>}
      <p className="text-xs text-muted-foreground">Se actualiza cada 5 segundos. {cards.length} comanda(s) activa(s).</p>
      <div className="grid gap-4 lg:grid-cols-3">
        {COLUMNS.map((c) => {
          const list = cards.filter((x) => c.statuses.includes(x.status));
          return (
            <section key={c.title} className="space-y-2" aria-label={c.title}>
              <h2 className="font-semibold">{c.title} <span className="text-muted-foreground">({list.length})</span></h2>
              {list.length === 0 && <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Nada por aquí.</p>}
              {list.map((o) => {
                const u = urgency(o.waitMin);
                return (
                  <article key={o.id} className="space-y-2 rounded-lg border border-border bg-card p-3" data-testid="kitchen-card" data-status={o.status}>
                    <header className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-lg font-bold">#{o.number} · {o.place}</p>
                      <span className="flex items-center gap-1"><Badge tone={URG[u]}>{o.waitMin} min · {URG_LABEL[u]}</Badge>{o.source === "QR" && <Badge tone="info">QR</Badge>}</span>
                    </header>
                    <ul className="space-y-1">
                      {o.items.map((i) => <li key={i.id} className="text-base"><span className="font-semibold">{i.quantity} ×</span> {i.description}
                        {i.options.length > 0 && <span className="block text-sm" data-testid="kitchen-options">{i.options.map((op, k) => <span key={k} className={op.isRemoval ? "mr-2 font-semibold text-danger-fg" : "mr-2 text-muted-foreground"}>{op.isRemoval ? "✕ " : "+ "}{op.text}</span>)}</span>}
                        {kitchenNote(i.notes, i.options.length > 0) && <span className="block text-sm text-warning-fg" data-testid="kitchen-note">⚠ {kitchenNote(i.notes, i.options.length > 0)}</span>}</li>)}
                    </ul>
                    {o.notes && <p className="rounded-md bg-muted p-2 text-sm">Nota: {o.notes}</p>}
                    <footer className="flex flex-wrap items-center gap-2">
                      <form action={advanceOrderAction}><input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="expect" value={o.status} /><input type="hidden" name="back" value="/kitchen" />
                        <Button size="lg" data-testid="kitchen-advance">{NEXT_ACTION[o.status]}</Button></form>
                      <Link href={`/kitchen/print/${o.id}`} target="_blank" className="text-sm underline">Imprimir</Link>
                      <span className="text-xs text-muted-foreground">{ORDER_LABEL[o.status]}</span>
                    </footer>
                  </article>
                );
              })}
            </section>
          );
        })}
      </div>
    </div>
  );
}
