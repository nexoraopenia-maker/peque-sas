import Link from "next/link";
import { AlarmClock, ChefHat, CheckCircle2, ClipboardList, Flame, Printer, QrCode, Timer, UtensilsCrossed } from "lucide-react";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";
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
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
type Col = { key: string; title: string; statuses: OrderStatus[]; tone: string; icon: typeof ClipboardList; empty: string };
const COLUMNS: Col[] = [
  { key: "todo", title: "Por preparar", statuses: ["RECEIVED", "CONFIRMED"], tone: "border-t-sky-500", icon: ClipboardList, empty: "Sin comandas pendientes. Lo que se pida en Cafetería y mesas o por la carta QR aparece aquí al instante." },
  { key: "doing", title: "En preparación", statuses: ["PREPARING"], tone: "border-t-amber-500", icon: Flame, empty: "Nada en el fuego. Pulsa «Empezar a preparar» en una comanda para traerla aquí." },
  { key: "done", title: "Listos para entregar", statuses: ["READY"], tone: "border-t-emerald-500", icon: CheckCircle2, empty: "Nada esperando en el pase. Las comandas listas aparecen aquí hasta que se entregan." },
];
const URG = { ok: "success", warn: "warning", late: "danger" } as const;
const URG_LABEL = { ok: "A tiempo", warn: "Demora", late: "Atrasada" } as const;
const URG_BORDER = { ok: "border-l-emerald-500", warn: "border-l-amber-500", late: "border-l-red-500" } as const;
const items = (o: { items: { quantity: number }[] }) => o.items.reduce((s, i) => s + i.quantity, 0);

/** Pantalla de cocina: se actualiza sola cada 5 segundos (Vercel Hobby no ofrece conexiones permanentes; con sockets sería en vivo). Las esperas se calculan en el servidor. */
export default async function KitchenPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const user = await requireModule("KITCHEN");
  const { tenantId } = await requirePermission("kitchen:use");
  const { e, ok } = await searchParams;
  const ready = await posReady();
  const cards = await kitchenBoard(tenantId);
  const pending = cards.filter((c) => c.status !== "READY");
  const late = pending.filter((c) => urgency(c.waitMin) === "late").length;
  const oldest = pending.reduce((m, c) => Math.max(m, c.waitMin), 0);
  const canPos = userCan(user, "pos:use"), canMenu = userCan(user, "menu:manage");
  return (
    <div className="space-y-4">
      <AutoRefresh seconds={5} showStatus />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold"><ChefHat className="size-7" aria-hidden />Cocina</h1>
        {canPos && <Link href="/pos" className="text-sm underline">Cafetería y mesas</Link>}
      </div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning">{POS_HINT}.</Alert>}

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Resumen de cocina" data-testid="kitchen-summary">
        {[
          { k: "Comandas activas", v: cards.length, icon: ClipboardList, tone: "" },
          { k: "Ítems por sacar", v: pending.reduce((s, c) => s + items(c), 0), icon: UtensilsCrossed, tone: "" },
          { k: "Espera más larga", v: pending.length ? `${oldest} min` : "—", icon: Timer, tone: pending.length && urgency(oldest) === "late" ? "text-danger-fg" : pending.length && urgency(oldest) === "warn" ? "text-warning-fg" : "" },
          { k: "Atrasadas (20+ min)", v: late, icon: AlarmClock, tone: late ? "text-danger-fg" : "" },
        ].map((s) => (
          <div key={s.k} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
            <s.icon className={cn("size-6 shrink-0 text-muted-foreground", s.tone)} aria-hidden />
            <div><dt className="text-xs text-muted-foreground">{s.k}</dt><dd className={cn("text-xl font-bold tabular-nums", s.tone)}>{s.v}</dd></div>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">Verde: menos de 10 min · ámbar: 10–19 min · rojo: 20 min o más.</p>

      <div className="grid gap-4 lg:grid-cols-3">
        {COLUMNS.map((c) => {
          const list = cards.filter((x) => c.statuses.includes(x.status)).sort((a, b) => b.waitMin - a.waitMin);   // lo que más espera, primero
          return (
            <section key={c.key} className={cn("flex flex-col gap-3 rounded-2xl border border-t-4 border-border bg-muted/30 p-3", c.tone)} aria-label={c.title} data-testid={`kitchen-col-${c.key}`}>
              <h2 className="flex items-center justify-between gap-2 font-semibold">
                <span className="flex items-center gap-2"><c.icon className="size-5" aria-hidden />{c.title}</span>
                <span className="flex shrink-0 gap-1 text-xs font-medium whitespace-nowrap"><Badge>{list.length} comanda{list.length === 1 ? "" : "s"}</Badge><Badge>{(() => { const n = list.reduce((s, o) => s + items(o), 0); return `${n} ítem${n === 1 ? "" : "s"}`; })()}</Badge></span>
              </h2>
              {list.length === 0 && (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-card/60 p-6 text-center" data-testid="kitchen-empty">
                  <c.icon className="size-8 text-muted-foreground/70" aria-hidden />
                  <p className="text-sm text-muted-foreground">{c.empty}</p>
                  {c.key === "todo" && (canPos || canMenu) && (
                    <div className="flex flex-wrap justify-center gap-2">
                      {canPos && <Link href="/pos" className="rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-medium hover:bg-muted">Tomar un pedido</Link>}
                      {canMenu && <Link href="/menu" className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-medium hover:bg-muted"><QrCode className="size-4" aria-hidden />Carta QR</Link>}
                    </div>
                  )}
                </div>
              )}
              {list.map((o) => {
                const u = urgency(o.waitMin);
                return (
                  <article key={o.id} className={cn("space-y-3 rounded-xl border border-l-8 border-border bg-card p-3 shadow-sm", URG_BORDER[u], u === "late" && o.status !== "READY" && "motion-safe:animate-[pulse_2.5s_ease-in-out_infinite]")} data-testid="kitchen-card" data-status={o.status} data-urgency={u}>
                    <header className="flex flex-wrap items-start justify-between gap-2">
                      <div><p className="text-2xl leading-none font-extrabold tabular-nums">#{o.number}</p><p className="mt-1 text-sm font-medium">{o.place}</p></div>
                      <div className="flex flex-col items-end gap-1">
                        <Badge tone={URG[u]} className="gap-1 text-sm"><Timer className="size-3.5" aria-hidden />{o.waitMin} min · {URG_LABEL[u]}</Badge>
                        <span className="flex gap-1">{o.source === "QR" && <Badge tone="info" className="gap-1"><QrCode className="size-3" aria-hidden />QR</Badge>}{o.chargedTo && <Badge tone="info" data-testid="kitchen-account">Cuenta de {o.chargedTo}</Badge>}<Badge>{items(o)} ítem{items(o) === 1 ? "" : "s"}</Badge></span>
                      </div>
                    </header>
                    <ul className="space-y-2">
                      {o.items.map((i) => (
                        <li key={i.id} className="flex gap-2 text-base">
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-sm font-bold text-background tabular-nums" aria-hidden>{i.quantity}</span>
                          <span className="min-w-0"><span className="font-semibold"><span className="sr-only">{i.quantity} × </span>{i.description}</span>
                            {i.options.length > 0 && <span className="block text-sm" data-testid="kitchen-options">{i.options.map((op, k) => <span key={k} className={op.isRemoval ? "mr-2 font-semibold text-danger-fg" : "mr-2 text-muted-foreground"}>{op.isRemoval ? "✕ " : "+ "}{op.text}</span>)}</span>}
                            {kitchenNote(i.notes, i.options.length > 0) && <span className="mt-0.5 block rounded bg-warning/15 px-1.5 py-0.5 text-sm font-medium text-warning-fg" data-testid="kitchen-note">⚠ {kitchenNote(i.notes, i.options.length > 0)}</span>}</span>
                        </li>
                      ))}
                    </ul>
                    {o.notes && <p className="rounded-md bg-muted p-2 text-sm"><span className="font-semibold">Nota:</span> {o.notes}</p>}
                    <footer className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                      <form action={advanceOrderAction} className="flex-1"><input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="expect" value={o.status} /><input type="hidden" name="back" value="/kitchen" />
                        <Button size="lg" className="w-full" data-testid="kitchen-advance">{NEXT_ACTION[o.status]}</Button></form>
                      <Link href={`/kitchen/print/${o.id}`} target="_blank" className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Imprimir comanda ${o.number}`}><Printer className="size-4" aria-hidden />Imprimir</Link>
                      <span className="sr-only">{ORDER_LABEL[o.status]}</span>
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
