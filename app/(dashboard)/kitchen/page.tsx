import Link from "next/link";
import { AlarmClock, ChefHat, ClipboardList, QrCode, Timer, UtensilsCrossed } from "lucide-react";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";
import { posReady } from "@/lib/pos/payments";
import { POS_HINT } from "@/lib/pos/tables";
import { orderQueue } from "@/lib/pos/orders";
import { urgency } from "@/lib/pos/orders-pure";
import { AutoRefresh } from "@/components/dashboard/auto-refresh";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { OrderQueue } from "@/components/pos/order-queue";
import { Alert } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
const items = (o: { items: { quantity: number }[] }) => o.items.reduce((s, i) => s + i.quantity, 0);

/**
 * Pantalla de cocina (V2-17): la misma cola simplificada de Cafetería y mesas, en 2 listas —«Pedidos QR» por confirmar y «Tomados / en cola»— con «Despachar»
 * en 1 toque (sin el embudo «en preparación / listo»). Se actualiza sola cada 5 segundos (Vercel Hobby no ofrece conexiones permanentes). Las esperas se calculan en el servidor.
 */
export default async function KitchenPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const user = await requireModule("POS");
  const { tenantId } = await requirePermission("kitchen:use");
  const { e, ok } = await searchParams;
  const ready = await posReady();
  const cards = await orderQueue(tenantId);
  const late = cards.filter((c) => urgency(c.waitMin) === "late").length;
  const oldest = cards.reduce((m, c) => Math.max(m, c.waitMin), 0);
  const canPos = userCan(user, "pos:use"), canMenu = userCan(user, "menu:manage");
  return (
    <div className="space-y-4">
      <AutoRefresh seconds={5} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold"><ChefHat className="size-7" aria-hidden />Cocina</h1>
        <p className="flex flex-wrap gap-3 text-sm underline">{canPos && <Link href="/pos">Tomar un pedido</Link>}{canMenu && <Link href="/menu" className="inline-flex items-center gap-1"><QrCode className="size-4" aria-hidden />Carta QR</Link>}</p>
      </div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning">{POS_HINT}.</Alert>}

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Resumen de cocina" data-testid="kitchen-summary">
        {[
          { k: "Comandas activas", v: cards.length, icon: ClipboardList, tone: "" },
          { k: "Ítems por sacar", v: cards.reduce((s, c) => s + items(c), 0), icon: UtensilsCrossed, tone: "" },
          { k: "Espera más larga", v: cards.length ? `${oldest} min` : "—", icon: Timer, tone: cards.length && urgency(oldest) === "late" ? "text-danger-fg" : cards.length && urgency(oldest) === "warn" ? "text-warning-fg" : "" },
          { k: "Atrasadas (20+ min)", v: late, icon: AlarmClock, tone: late ? "text-danger-fg" : "" },
        ].map((s) => (
          <div key={s.k} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
            <s.icon className={cn("size-6 shrink-0 text-muted-foreground", s.tone)} aria-hidden />
            <div><dt className="text-xs text-muted-foreground">{s.k}</dt><dd className={cn("text-xl font-bold tabular-nums", s.tone)}>{s.v}</dd></div>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">Se actualiza cada 5 segundos. Verde: menos de 10 min · ámbar: 10–19 min · rojo: 20 min o más.</p>

      <OrderQueue cards={cards} back="/kitchen" variant="kitchen" />
    </div>
  );
}
