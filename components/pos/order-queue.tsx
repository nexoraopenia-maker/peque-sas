import Link from "next/link";
import { randomUUID } from "node:crypto";
import { Printer, QrCode, Timer } from "lucide-react";
import { formatSoles } from "@/lib/billing/money";
import { QUEUE_TITLE, urgency, type QueueLane } from "@/lib/pos/orders-pure";
import type { QueueCard } from "@/lib/pos/orders";
import { kitchenNote } from "@/lib/pos/orders";
import { advanceOrderAction, cancelOrderAction, chargeTabToAction, dispatchOrderAction } from "@/actions/pos";
import type { PayMethod } from "@/components/pos/pay-lines";
import { QuickPay } from "@/components/pos/quick-pay";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const URG = { ok: "success", warn: "warning", late: "danger" } as const;
const URG_BORDER = { ok: "border-l-emerald-500", warn: "border-l-amber-500", late: "border-l-red-500" } as const;
const EMPTY: Record<QueueLane, string> = {
  QR: "Sin pedidos QR por confirmar. Los que hagan los clientes desde la carta aparecen aquí.",
  QUEUE: "Nada en cola. Los pedidos tomados por la moza y los QR confirmados aparecen aquí hasta despacharlos.",
};

/**
 * Cola simplificada (V2-17): 2 listas sin estados intermedios. «Pedidos QR» (por confirmar o rechazar) y «Tomados / en cola» (despachar en 1 toque).
 * En Cafetería y mesas cada pedido además se cobra («Cobrar ahora», venta directa) o se carga a otra cuenta (ludoteca, mesa o cumpleaños) en 1 toque;
 * la cocina ve la misma cola sin cobro. Cobrar o cargar actúa sobre la CUENTA del pedido (que puede tener varios pedidos) y la cierra: no hay doble cobro.
 */
export function OrderQueue({ cards, back, variant, methods = [], targets = [], cashOpen = false, couponEnabled = false, canCancel = false }: {
  cards: QueueCard[]; back: string; variant: "pos" | "kitchen"; methods?: PayMethod[]; targets?: { value: string; label: string }[];
  cashOpen?: boolean; couponEnabled?: boolean; canCancel?: boolean;
}) {
  const lanes: QueueLane[] = ["QR", "QUEUE"];
  const seenPay = new Set<string>();          // el cobro de una cuenta se ofrece en su pedido más reciente (no repetido en cada pedido)
  const payOn = new Set([...cards].reverse().filter((c) => c.lane === "QUEUE" && c.accountOpen && !seenPay.has(c.accountId) && seenPay.add(c.accountId)).map((c) => c.id));
  return (
    <div className="grid gap-4 md:grid-cols-2" data-testid="order-queue">
      {lanes.map((lane) => {
        const list = cards.filter((c) => c.lane === lane).sort((a, b) => b.waitMin - a.waitMin);     // lo que más espera, primero
        return (
          <section key={lane} aria-label={QUEUE_TITLE[lane]} data-testid={`queue-${lane.toLowerCase()}`}
            className={cn("flex flex-col gap-3 rounded-2xl border border-t-4 border-border bg-muted/30 p-3", lane === "QR" ? "border-t-sky-500" : "border-t-emerald-500")}>
            <h2 className="flex items-center justify-between gap-2 text-lg font-bold">
              <span className="flex items-center gap-2">{lane === "QR" && <QrCode className="size-5" aria-hidden />}{QUEUE_TITLE[lane]}</span>
              <Badge data-testid={`queue-count-${lane.toLowerCase()}`}>{list.length}</Badge>
            </h2>
            {list.length === 0 && <p className="rounded-xl border border-dashed border-border bg-card/60 p-4 text-center text-sm text-muted-foreground">{EMPTY[lane]}</p>}
            {list.map((o) => {
              const u = urgency(o.waitMin);
              const testid = variant === "kitchen" ? "kitchen-card" : lane === "QR" ? "qr-order" : "queue-card";
              return (
                <article key={o.id} className={cn("space-y-2 rounded-xl border border-l-8 border-border bg-card p-3 shadow-sm", URG_BORDER[u])} data-testid={testid} data-status={o.status} data-lane={lane}>
                  <header className="flex flex-wrap items-start justify-between gap-2">
                    <div><p className="text-2xl leading-none font-extrabold tabular-nums">#{o.number}</p><p className="mt-1 text-sm font-medium">{o.place}</p></div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge tone={URG[u]} className="gap-1"><Timer className="size-3.5" aria-hidden />{o.waitMin} min</Badge>
                      {o.source === "QR" && <Badge tone="info" className="gap-1"><QrCode className="size-3" aria-hidden />QR</Badge>}
                      {o.chargedTo && <Badge tone="info" data-testid="kitchen-account">Cuenta de {o.chargedTo}</Badge>}   {/* V2-16: comanda cargada a la cuenta de un niño o evento */}
                    </div>
                  </header>
                  <ul className="space-y-1">
                    {o.items.map((i) => (
                      <li key={i.id} className={variant === "kitchen" ? "text-base" : "text-sm"}>
                        <span className="font-semibold">{i.quantity} × {i.description}</span>
                        {i.options.length > 0 && <span className="block text-sm" data-testid="kitchen-options">{i.options.map((op, k) => <span key={k} className={op.isRemoval ? "mr-2 font-semibold text-danger-fg" : "mr-2 text-muted-foreground"}>{op.isRemoval ? "✕ " : "+ "}{op.text}</span>)}</span>}
                        {kitchenNote(i.notes, i.options.length > 0) && <span className="mt-0.5 block rounded bg-warning/15 px-1.5 py-0.5 text-sm font-medium text-warning-fg" data-testid="kitchen-note">⚠ {kitchenNote(i.notes, i.options.length > 0)}</span>}
                      </li>
                    ))}
                  </ul>
                  {o.notes && <p className="rounded-md bg-muted p-2 text-sm"><span className="font-semibold">Nota:</span> {o.notes}</p>}
                  <p className="text-sm text-muted-foreground">Pedido {formatSoles(o.orderTotalCents)}{variant === "pos" && <> · cuenta <Link href={`/pos/tab/${o.accountId}`} className="underline">{o.accountLabel}</Link>{o.accountOpen ? ` ${formatSoles(o.accountTotalCents)}` : ""}</>}{!o.accountOpen && <Badge tone="success" className="ml-1">Cobrado</Badge>}</p>

                  <footer className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
                    {lane === "QR" ? (
                      <>
                        <form action={advanceOrderAction} className="flex-1"><input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="expect" value="RECEIVED" /><input type="hidden" name="back" value={back} />
                          <Button size="lg" className="min-h-11 w-full" data-testid="qr-confirm">Confirmar el pedido #{o.number}</Button></form>
                        <details className="w-full text-sm"><summary className="cursor-pointer py-1 underline">Rechazar</summary>
                          <form action={cancelOrderAction} className="mt-1 flex flex-wrap items-end gap-2"><input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="back" value={back} />
                            <label className="text-xs">Motivo del rechazo<Input name="reason" required minLength={3} maxLength={120} className="h-10 w-48" /></label><Button size="sm" variant="outline">Rechazar el pedido #{o.number}</Button></form>
                        </details>
                      </>
                    ) : (
                      <>
                        <form action={dispatchOrderAction} className={variant === "kitchen" ? "flex-1" : ""}><input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="back" value={back} />
                          <Button size="lg" variant={variant === "kitchen" ? "default" : "outline"} className="min-h-11 w-full" data-testid="queue-dispatch">Despachar</Button></form>
                        {variant === "pos" && payOn.has(o.id) && (
                          <>
                            <QuickPay accountId={o.accountId} totalCents={o.accountTotalCents} methods={methods} keyValue={randomUUID()} cashOpen={cashOpen} couponEnabled={couponEnabled} />
                            {targets.length > 0 && (
                              <details className="w-full text-sm" data-testid="charge-to"><summary className="cursor-pointer py-1 font-medium underline">Cargar a cuenta (ludoteca, mesa o cumpleaños)</summary>
                                <form action={chargeTabToAction} className="mt-1 flex flex-wrap items-end gap-2"><input type="hidden" name="accountId" value={o.accountId} /><input type="hidden" name="back" value={back} />
                                  <label className="text-xs">Destino<Select name="target" className="h-11 w-72">{targets.filter((t) => t.value !== `TABLE:${o.tableId}`).map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select></label>
                                  <Button size="lg" variant="outline" className="min-h-11" data-testid="charge-to-submit">Cargar {formatSoles(o.accountTotalCents)}</Button>
                                </form>
                              </details>
                            )}
                          </>
                        )}
                        {variant === "pos" && canCancel && o.status === "CONFIRMED" && o.accountOpen && <Link href={`/pos/tab/${o.accountId}`} className="text-sm underline">Corregir o anular</Link>}
                      </>
                    )}
                    {variant === "kitchen" && <Link href={`/kitchen/print/${o.id}`} target="_blank" className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Imprimir comanda ${o.number}`}><Printer className="size-4" aria-hidden />Imprimir</Link>}
                  </footer>
                </article>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
