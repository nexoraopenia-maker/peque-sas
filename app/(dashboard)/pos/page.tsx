import Link from "next/link";
import { randomUUID } from "node:crypto";
import { requireModule, requirePermission } from "@/lib/rbac";
import { userCan } from "@/lib/rbac";
import { formatSoles } from "@/lib/billing/money";
import { getOpenSession } from "@/lib/billing/service";
import { posReady } from "@/lib/pos/payments";
import { POS_HINT } from "@/lib/pos/tables";
import { tableMap } from "@/lib/pos/tabs";
import { orderProducts } from "@/lib/pos/orders";
import { ORDER_LABEL, SERVICE_LABEL, TABLE_STATE_LABEL } from "@/lib/pos/orders-pure";
import { OrderBuilder } from "@/components/pos/order-builder";
import { STATE_TONE, TABLE_STYLE } from "@/components/pos/state-style";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { AutoRefresh } from "@/components/dashboard/auto-refresh";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";
const SHAPE: Record<string, string> = { SQUARE: "rounded-lg", ROUND: "rounded-full", RECT: "rounded-lg w-28" };

export default async function PosPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; mesa?: string; nuevo?: string }> }) {
  const user = await requireModule("POS");
  const { tenantId } = await requirePermission("pos:use");
  const { e, ok, mesa, nuevo } = await searchParams;
  const ready = await posReady();
  const [map, products, cash] = await Promise.all([tableMap(tenantId), ready ? orderProducts(tenantId) : [], getOpenSession(tenantId)]);
  const sel = map.tables.find((t) => t.id === mesa) ?? null;
  const kind = nuevo === "TAKEAWAY" || nuevo === "COUNTER" ? nuevo : null;
  const canManage = userCan(user, "pos:manage");
  return (
    <div className="space-y-5">
      <AutoRefresh seconds={20} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Cafetería y mesas</h1>
        <p className="flex flex-wrap gap-3 text-sm underline"><Link href="/kitchen">Pantalla de cocina</Link>{canManage && <Link href="/pos/tables">Configurar mesas</Link>}<Link href="/cash-register/areas">Caja por áreas</Link></p>
      </div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning" data-testid="pos-migration-warning">{POS_HINT}.</Alert>}
      {ready && !cash && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg">No hay turno de caja abierto: se pueden tomar pedidos, pero no cobrar. <Link href="/cash-register" className="underline">Abrir turno</Link></p>}

      {ready && (
        <>
          <div className="flex flex-wrap gap-2 text-sm">
            <Link href="/pos?nuevo=TAKEAWAY" className="rounded-md border border-border px-3 py-2 hover:bg-muted" data-testid="new-takeaway">Nuevo pedido para llevar</Link>
            <Link href="/pos?nuevo=COUNTER" className="rounded-md border border-border px-3 py-2 hover:bg-muted" data-testid="new-counter">Nuevo pedido en mostrador</Link>
          </div>

          <section aria-label="Mapa de mesas" className="space-y-2">
            <h2 className="font-semibold">Mesas</h2>
            {map.tables.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Aún no hay mesas. {canManage ? <Link href="/pos/tables" className="underline">Crea tus mesas</Link> : "Pide al administrador que cree las mesas"}; mientras tanto puedes usar pedidos para llevar y mostrador.</p>
            ) : (
              <div className="overflow-x-auto"><div className="relative h-[26rem] min-w-[40rem] rounded-lg border border-border bg-muted/30" data-testid="table-map">
                {map.tables.map((t) => (
                  <Link key={t.id} href={`/pos?mesa=${t.id}`} data-testid="table-card" data-state={t.state} aria-label={`Mesa ${t.name}: ${TABLE_STATE_LABEL[t.state]}`}
                    style={{ left: `${t.posX}%`, top: `${t.posY}%` }}
                    className={`absolute flex h-20 w-20 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center border-2 p-1 text-center text-xs ${SHAPE[t.shape] ?? SHAPE.SQUARE} ${TABLE_STYLE[t.state]} ${sel?.id === t.id ? "ring-2 ring-ring" : ""}`}>
                    <span className="font-bold">{t.name}</span><span className="leading-tight">{TABLE_STATE_LABEL[t.state]}</span>
                    {t.tabs.length > 0 && <span className="font-semibold">{formatSoles(t.tabs.reduce((n, x) => n + x.totalCents, 0))}</span>}
                  </Link>
                ))}
              </div></div>
            )}
            <p className="flex flex-wrap gap-2 text-xs">{(Object.keys(TABLE_STATE_LABEL) as (keyof typeof TABLE_STATE_LABEL)[]).map((s) => <Badge key={s} tone={STATE_TONE[s]}>{TABLE_STATE_LABEL[s]}</Badge>)}</p>
          </section>

          {sel && (
            <section className="space-y-3 rounded-lg border border-border p-4" data-testid="table-panel">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">Mesa {sel.name} <span className="text-xs font-normal text-muted-foreground">· {sel.zone ?? "Salón"} · {sel.capacity} personas</span></h2>
                <Badge tone={STATE_TONE[sel.state]}>{TABLE_STATE_LABEL[sel.state]}</Badge>
              </div>
              {sel.tabs.length > 0 && (
                <ul className="space-y-1 text-sm">
                  {sel.tabs.map((t) => (
                    <li key={t.accountId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2">
                      <Link href={`/pos/tab/${t.accountId}`} className="font-medium underline" data-testid="open-tab">{t.label}</Link>
                      <span className="text-muted-foreground">{t.orders.map((o) => `#${o.number} ${ORDER_LABEL[o.status]}`).join(" · ") || "Sin comandas"} · {formatSoles(t.totalCents)}{t.billRequested ? " · cuenta solicitada" : ""}</span>
                    </li>
                  ))}
                </ul>
              )}
              {sel.tabs.length > 1
                ? <p className="text-sm text-muted-foreground">La mesa tiene varias cuentas: abre la que corresponda para agregar una comanda.</p>
                : <OrderBuilder products={products} keyValue={randomUUID()} {...(sel.tabs[0] ? { accountId: sel.tabs[0].accountId } : { tableId: sel.id, kind: "TABLE" as const })} submitLabel={sel.tabs[0] ? "Agregar comanda a la cuenta" : "Abrir cuenta y enviar a cocina"} />}
            </section>
          )}

          {kind && (
            <section className="space-y-2 rounded-lg border border-border p-4" data-testid="new-order-panel">
              <h2 className="font-semibold">{SERVICE_LABEL[kind]}</h2>
              <OrderBuilder products={products} keyValue={randomUUID()} kind={kind} submitLabel="Enviar comanda a cocina" />
            </section>
          )}

          {map.loose.length > 0 && (
            <section className="space-y-2">
              <h2 className="font-semibold">Pedidos para llevar y de mostrador</h2>
              <ul className="grid gap-2 md:grid-cols-2">
                {map.loose.map((t) => (
                  <li key={t.accountId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-sm" data-testid="loose-tab">
                    <Link href={`/pos/tab/${t.accountId}`} className="font-medium underline">{t.label}</Link>
                    <span className="text-muted-foreground">{t.orders.map((o) => `#${o.number} ${ORDER_LABEL[o.status]}`).join(" · ") || "Sin comandas"} · {formatSoles(t.totalCents)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
