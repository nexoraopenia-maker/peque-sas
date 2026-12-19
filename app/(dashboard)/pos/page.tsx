import Link from "next/link";
import { randomUUID } from "node:crypto";
import { X } from "lucide-react";
import { requireModule, requirePermission } from "@/lib/rbac";
import { userCan } from "@/lib/rbac";
import { formatSoles } from "@/lib/billing/money";
import { getOpenSession } from "@/lib/billing/service";
import { listMethods, posReady } from "@/lib/pos/payments";
import { POS_HINT } from "@/lib/pos/tables";
import { chargeTargets, tableMap } from "@/lib/pos/tabs";
import { orderProducts, orderQueue } from "@/lib/pos/orders";
import { SERVICE_LABEL, SIMPLE_TABLE_LABEL, SIMPLE_TABLE_STATES, simpleTableState } from "@/lib/pos/orders-pure";
import { staffDishes } from "@/lib/menu/service";
import { tenantHasModule } from "@/lib/plans/modules";
import { OrderBuilder } from "@/components/pos/order-builder";
import { OrderQueue } from "@/components/pos/order-queue";
import { SIMPLE_STYLE, SIMPLE_TONE } from "@/components/pos/state-style";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { AutoRefresh } from "@/components/dashboard/auto-refresh";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";
const SHAPE: Record<string, string> = { SQUARE: "rounded-lg", ROUND: "rounded-full", RECT: "rounded-lg w-28" };

/**
 * Cafetería y mesas (V2-17, simplificada para tablet): 2 botones grandes de pedido, la cola en 2 listas (QR / en cola) con cobro o carga en 1 toque,
 * y el mapa de mesas con la leyenda mínima. Tocar una mesa o «Nuevo pedido…» abre directamente el cajón de productos con «Enviar pedido».
 */
export default async function PosPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; mesa?: string; nuevo?: string; cuenta?: string }> }) {
  const user = await requireModule("POS");
  const { tenantId } = await requirePermission("pos:use");
  const { e, ok, mesa, nuevo, cuenta } = await searchParams;
  const ready = await posReady();
  const [map, cash, queue] = await Promise.all([tableMap(tenantId), getOpenSession(tenantId), orderQueue(tenantId)]);
  const sel = map.tables.find((t) => t.id === mesa) ?? null;
  const kind = nuevo === "TAKEAWAY" || nuevo === "COUNTER" ? nuevo : null;
  const sheet = ready && (sel || kind);
  const [products, dishes, methods, targets] = await Promise.all([sheet ? orderProducts(tenantId) : [], sheet ? staffDishes(tenantId) : [], ready ? listMethods(tenantId) : [], ready ? chargeTargets(tenantId, user.tenant?.modules, { tables: true }) : []]);
  const canManage = userCan(user, "pos:manage");
  const couponEnabled = tenantHasModule(user.tenant?.modules, "MARKETING");
  const kitchenOn = tenantHasModule(user.tenant?.modules, "KITCHEN") && userCan(user, "kitchen:use");   // V2-16: «Cocina» es un módulo aparte (opcional)
  const openAccounts = [...map.tables.flatMap((t) => t.tabs), ...map.loose].map((t) => ({ accountId: t.accountId, label: t.label, totalCents: t.totalCents }));
  // mesa con varias cuentas: se elige a cuál va el pedido (por defecto la primera, marcada)
  const selTab = sel ? (sel.tabs.find((t) => t.accountId === cuenta) ?? sel.tabs[0] ?? null) : null;
  const bigBtn = "flex min-h-14 flex-1 items-center justify-center rounded-xl border-2 border-primary/40 bg-card px-4 text-base font-bold shadow-sm hover:bg-primary/5 sm:flex-none";

  return (
    <div className="space-y-5">
      {!sheet && <AutoRefresh seconds={20} showStatus />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Cafetería y mesas</h1>
        <p className="flex flex-wrap gap-3 text-sm underline">{kitchenOn && <Link href="/kitchen">Pantalla de cocina</Link>}{canManage && <Link href="/pos/tables">Configurar mesas</Link>}<Link href="/cash-register/areas">Caja por áreas</Link></p>
      </div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning" data-testid="pos-migration-warning">{POS_HINT}.</Alert>}
      {ready && !cash && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg">No hay turno de caja abierto: se pueden tomar pedidos, pero no cobrar. <Link href="/cash-register" className="underline">Abrir turno</Link></p>}

      {ready && (
        <>
          <div className="flex flex-wrap gap-2">
            <Link href="/pos?nuevo=TAKEAWAY" className={bigBtn} data-testid="new-takeaway">Nuevo pedido para llevar</Link>
            <Link href="/pos?nuevo=COUNTER" className={bigBtn} data-testid="new-counter">Nuevo pedido en mostrador</Link>
          </div>

          <OrderQueue cards={queue} back="/pos" variant="pos" methods={methods.map((m) => ({ code: m.code, label: m.label, requiresReference: m.requiresReference }))} targets={targets} cashOpen={!!cash} couponEnabled={couponEnabled} canCancel />

          <section aria-label="Mapa de mesas" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">Mesas</h2>
              <p className="flex flex-wrap gap-2 text-xs" data-testid="table-legend">{SIMPLE_TABLE_STATES.map((s) => <Badge key={s} tone={SIMPLE_TONE[s]}>{SIMPLE_TABLE_LABEL[s]}</Badge>)}</p>
            </div>
            {map.tables.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Aún no hay mesas. {canManage ? <Link href="/pos/tables" className="underline">Crea tus mesas</Link> : "Pide al administrador que cree las mesas"}; mientras tanto puedes usar pedidos para llevar y mostrador.</p>
            ) : (
              <div className="overflow-x-auto"><div className="relative h-[26rem] min-w-[40rem] rounded-lg border border-border bg-muted/30" data-testid="table-map">
                {map.tables.map((t) => {
                  const st = simpleTableState(t.state);
                  return (
                    <Link key={t.id} href={`/pos?mesa=${t.id}`} data-testid="table-card" data-state={t.state} data-simple={st} aria-label={`Mesa ${t.name}: ${SIMPLE_TABLE_LABEL[st]}`}
                      style={{ left: `${t.posX}%`, top: `${t.posY}%` }}
                      className={`absolute flex h-20 w-20 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center border-2 p-1 text-center text-xs ${SHAPE[t.shape] ?? SHAPE.SQUARE} ${SIMPLE_STYLE[st]} ${sel?.id === t.id ? "ring-2 ring-ring" : ""}`}>
                      <span className="text-sm font-bold">{t.name}</span><span className="leading-tight">{SIMPLE_TABLE_LABEL[st]}</span>
                      {t.tabs.length > 0 && <span className="font-semibold">{formatSoles(t.tabs.reduce((n, x) => n + x.totalCents, 0))}</span>}
                    </Link>
                  );
                })}
              </div></div>
            )}
          </section>

          {map.loose.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-lg font-bold">Cuentas para llevar y de mostrador</h2>
              <ul className="grid gap-2 md:grid-cols-2">
                {map.loose.map((t) => (
                  <li key={t.accountId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-sm" data-testid="loose-tab">
                    <Link href={`/pos/tab/${t.accountId}`} className="font-medium underline">{t.label}</Link>
                    <span className="font-semibold">{formatSoles(t.totalCents)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {/* Cajón de toma de pedido: directo a productos + «Enviar pedido» (sin pantallas intermedias). Cerrar vuelve a la cola. */}
      {sheet && (
        <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="order-sheet-title" data-testid="order-sheet">
          <div className="flex max-h-dvh w-full max-w-5xl flex-col overflow-hidden bg-background shadow-2xl sm:max-h-[94dvh] sm:rounded-2xl" data-testid={sel ? "table-panel" : "new-order-panel"}>
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div>
                <h2 id="order-sheet-title" className="text-xl font-bold">{sel ? `Mesa ${sel.name}` : SERVICE_LABEL[kind!]}</h2>
                {sel && <p className="text-xs text-muted-foreground">{sel.zone ?? "Salón"} · {sel.capacity} personas</p>}
              </div>
              <Link href="/pos" className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted" data-testid="order-sheet-close"><X className="size-4" aria-hidden />Cerrar</Link>
            </header>
            <div className="flex-1 overflow-y-auto px-4 py-3" data-testid="order-sheet-scroll">
              {sel && sel.tabs.length > 0 && (
                <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                  {sel.tabs.length > 1 && <span className="text-muted-foreground">¿A qué cuenta va?</span>}
                  {sel.tabs.map((t) => (
                    sel.tabs.length > 1
                      ? <Link key={t.accountId} href={`/pos?mesa=${sel.id}&cuenta=${t.accountId}`} aria-current={t.accountId === selTab?.accountId} className={`inline-flex min-h-10 items-center rounded-full border-2 px-3 font-semibold ${t.accountId === selTab?.accountId ? "border-primary bg-primary/10" : "border-border"}`} data-testid="pick-tab">{t.label} · {formatSoles(t.totalCents)}</Link>
                      : <span key={t.accountId}>Cuenta abierta: <strong>{formatSoles(t.totalCents)}</strong></span>
                  ))}
                  {selTab && <Link href={`/pos/tab/${selTab.accountId}`} className="underline" data-testid="open-tab">Ver cuenta y cobrar</Link>}
                </div>
              )}
              <OrderBuilder products={products} dishes={dishes} keyValue={randomUUID()} back="/pos" couponEnabled={couponEnabled} couponAccounts={openAccounts.filter((a) => a.accountId !== selTab?.accountId)}
                targets={targets.filter((t) => !t.value.startsWith("TABLE:"))} cashOpen={!!cash} inSheet
                {...(sel ? (selTab ? { accountId: selTab.accountId } : { tableId: sel.id, kind: "TABLE" as const }) : { kind: kind! })}
                submitLabel="Enviar pedido" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
