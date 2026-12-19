import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";
import { formatSoles } from "@/lib/billing/money";
import { getOpenSession } from "@/lib/billing/service";
import { chargedCents } from "@/lib/accounts/pure";
import { listMethods } from "@/lib/pos/payments";
import { listTables } from "@/lib/pos/tables";
import { chargeTargets, openTabs, tabDetail } from "@/lib/pos/tabs";
import { orderProducts } from "@/lib/pos/orders";
import { staffDishes } from "@/lib/menu/service";
import { SERVICE_LABEL, SIMPLE_LABEL, canDispatch, cancelNeedsAuthorization, isFinal, type ServiceKind } from "@/lib/pos/orders-pure";
import { cancelItemAction, dispatchOrderAction, chargeTabToAction, cancelOrderAction, closeEmptyTabAction, mergeTabsAction, requestBillAction, settleTabAction, splitTabAction, transferTabAction } from "@/actions/pos";
import { OrderBuilder } from "@/components/pos/order-builder";
import { PayLines } from "@/components/pos/pay-lines";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { AutoRefresh } from "@/components/dashboard/auto-refresh";
import { PromoFields } from "@/components/dashboard/promo-fields";
import { VoucherFields } from "@/components/dashboard/voucher-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";
const hhmm = (d: Date | null) => (d ? d.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" }) : "—");
const TONE = { RECEIVED: "info", CONFIRMED: "warning", PREPARING: "warning", READY: "warning", DELIVERED: "success", CANCELLED: "danger" } as const;

export default async function TabPage({ params, searchParams }: { params: Promise<{ accountId: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const user = await requireModule("POS");
  const { tenantId } = await requirePermission("pos:use");
  const { accountId } = await params;
  const { e, ok } = await searchParams;
  const d = await tabDetail(tenantId, accountId);
  if (!d || !d.info) notFound();
  const open = d.account.status === "OPEN";
  const back = `/pos/tab/${accountId}`;
  const [methods, products, tables, others, cash, targets, dishes] = await Promise.all([listMethods(tenantId), open ? orderProducts(tenantId) : [], open ? listTables(tenantId) : [], open ? openTabs(tenantId) : [], getOpenSession(tenantId), open ? chargeTargets(tenantId, user.tenant?.modules, { tables: true }) : [], open ? staffDishes(tenantId) : []]);
  const live = d.lines.filter((l) => !l.voidedAt);
  const total = chargedCents(d.lines);
  const kind = d.info.serviceKind as ServiceKind;
  const canAuthorize = userCan(user, "pos:authorize");
  const lineOrder = new Map(d.orders.flatMap((o) => o.items.filter((i) => i.accountLineId).map((i) => [i.accountLineId!, o.number] as const)));
  const hasLive = live.length > 0;
  const dest = targets.filter((t) => t.value !== `TABLE:${d.info?.tableId}`);
  return (
    <div className="space-y-5">
      <AutoRefresh seconds={15} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold" data-testid="tab-title">{d.account.label}</h1>
        <p className="text-sm underline"><Link href={d.info.tableId ? `/pos?mesa=${d.info.tableId}` : "/pos"}>← Cafetería y mesas</Link></p>
      </div>
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><Badge tone="info">{SERVICE_LABEL[kind]}</Badge>{d.table && <span>Mesa {d.table.name}</span>}{d.info.customerName && <span>· {d.info.customerName}</span>}{d.info.guests && <span>· {d.info.guests} personas</span>}{d.info.billRequestedAt && <Badge tone="danger">Cuenta solicitada</Badge>}{!open && <Badge tone="neutral">Cerrada</Badge>}</p>
      <ErrorBanner message={e} /><OkBanner message={ok} />

      <section className="space-y-2" aria-label="Comandas">
        <h2 className="font-semibold">Comandas</h2>
        {d.orders.length === 0 && <p className="text-sm text-muted-foreground">Aún no hay comandas en esta cuenta.</p>}
        <ul className="space-y-2">
          {d.orders.map((o) => (
            <li key={o.id} className="space-y-2 rounded-lg border border-border p-3" data-testid="tab-order" data-status={o.status}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">Comanda #{o.number} <Badge tone={TONE[o.status]} data-testid="order-status">{SIMPLE_LABEL[o.status]}</Badge> <span className="text-xs text-muted-foreground">{hhmm(o.createdAt)}{o.deliveredAt ? ` · entregada ${hhmm(o.deliveredAt)}` : ""}</span></p>
                <span className="flex flex-wrap gap-2 text-sm">
                  <Link href={`/kitchen/print/${o.id}`} className="underline" target="_blank">Imprimir comanda</Link>
                  {canDispatch(o.status) && <form action={dispatchOrderAction}><input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="back" value={back} /><Button size="sm" data-testid="tab-dispatch">Despachar</Button></form>}
                </span>
              </div>
              <ul className="space-y-1 text-sm">
                {o.items.map((i) => {
                  const line = d.lines.find((l) => l.id === i.accountLineId);
                  const voided = !!line?.voidedAt;
                  return (
                    <li key={i.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span className={voided ? "text-muted-foreground line-through" : ""}>{i.description} × {i.quantity}{i.notes ? ` — ${i.notes}` : ""} · {formatSoles(i.unitPriceCents * i.quantity)}</span>
                      {!voided && !isFinal(o.status) && open && (
                        <form action={cancelItemAction} className="flex items-center gap-1"><input type="hidden" name="itemId" value={i.id} /><input type="hidden" name="back" value={back} />
                          <label className="flex items-center gap-1 text-xs"><span>Motivo</span><Input name="reason" required minLength={3} maxLength={120} className="h-7 w-32 text-xs" /></label>
                          <Button size="sm" variant="outline" className="h-7" disabled={cancelNeedsAuthorization(o.status) && !canAuthorize} title={cancelNeedsAuthorization(o.status) && !canAuthorize ? "En preparación: necesita un administrador" : undefined}>Anular ítem</Button></form>
                      )}
                    </li>
                  );
                })}
              </ul>
              {!isFinal(o.status) && open && (
                <form action={cancelOrderAction} className="flex flex-wrap items-center gap-2"><input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="back" value={back} />
                  <label className="flex items-center gap-1 text-xs"><span>Motivo de la cancelación</span><Input name="reason" required minLength={3} maxLength={120} className="h-8 w-48 text-xs" /></label>
                  <ConfirmSubmit message={`¿Cancelar la comanda #${o.number}? El inventario volverá al stock.`} size="sm" variant="outline" disabled={cancelNeedsAuthorization(o.status) && !canAuthorize}>Cancelar comanda</ConfirmSubmit>
                  {cancelNeedsAuthorization(o.status) && !canAuthorize && <span className="text-xs text-warning-fg">Ya está en preparación: la cancelación necesita la autorización de un administrador.</span>}
                </form>
              )}
              {o.status === "CANCELLED" && <p className="text-xs text-muted-foreground">Cancelada: {o.cancelReason}{o.authorizedById ? " (autorizada)" : ""}</p>}
            </li>
          ))}
        </ul>
      </section>

      {open && (
        <section className="space-y-2" aria-label="Agregar comanda">
          <h2 className="font-semibold">Agregar comanda</h2>
          <OrderBuilder products={products} dishes={dishes} accountId={accountId} keyValue={randomUUID()} submitLabel="Agregar comanda a la cuenta" cashOpen={!!cash} />
        </section>
      )}

      <section className="space-y-2" aria-label="Cuenta">
        <h2 className="font-semibold">Cuenta</h2>
        <form action={splitTabAction} className="space-y-2 rounded-lg border border-border p-3">
          <input type="hidden" name="accountId" value={accountId} />
          <ul className="space-y-1 text-sm">
            {d.lines.map((l) => (
              <li key={l.id} className={`flex items-center justify-between gap-2 ${l.voidedAt ? "text-muted-foreground line-through" : ""}`}>
                <label className="flex items-center gap-2">{open && !l.voidedAt && live.length > 1 && <input type="checkbox" name="lineId" value={l.id} aria-label={`Pasar a otra cuenta: ${l.description}`} />}<span>{l.description} × {l.quantity}{lineOrder.get(l.id) ? ` (comanda #${lineOrder.get(l.id)})` : ""}</span></label>
                <span>{formatSoles(l.totalCents)}</span>
              </li>
            ))}
            {d.lines.length === 0 && <li className="text-muted-foreground">Sin cargos todavía.</li>}
          </ul>
          <p className="flex justify-between border-t border-border pt-2 text-base font-bold"><span>Total</span><span data-testid="tab-total">{formatSoles(total)}</span></p>
          {open && live.length > 1 && <Button size="sm" variant="outline" data-testid="split-submit">Dividir: pasar lo marcado a una cuenta nueva (se cobra aparte)</Button>}
        </form>
        {d.moves.length > 0 && <p className="text-xs text-muted-foreground">Esta cuenta tuvo {d.moves.length} cargo(s) movidos por división o unión de cuentas (queda registro de cada uno).</p>}
      </section>

      {open && (
        <section className="grid gap-3 md:grid-cols-3" aria-label="Acciones de la cuenta">
          <form action={requestBillAction} className="space-y-2 rounded-lg border border-border p-3"><input type="hidden" name="accountId" value={accountId} />
            <p className="text-sm font-medium">Cuenta</p><Button size="sm" variant="outline" disabled={!!d.info.billRequestedAt}>{d.info.billRequestedAt ? "Cuenta ya solicitada" : "Marcar «cuenta solicitada»"}</Button></form>
          <form action={transferTabAction} className="space-y-2 rounded-lg border border-border p-3"><input type="hidden" name="accountId" value={accountId} />
            <Field label="Transferir a la mesa"><Select name="tableId">{tables.filter((t) => t.id !== d.info?.tableId).map((t) => <option key={t.id} value={t.id}>{t.name}{t.zone ? ` (${t.zone})` : ""}</option>)}</Select></Field>
            <Button size="sm" variant="outline" disabled={tables.length < 2 && !!d.info.tableId}>Transferir cuenta</Button></form>
          <form action={mergeTabsAction} className="space-y-2 rounded-lg border border-border p-3"><input type="hidden" name="accountId" value={accountId} />
            <Field label="Unir con la cuenta (se suma a esta)"><Select name="fromId">{others.filter((t) => t.accountId !== accountId).map((t) => <option key={t.accountId} value={t.accountId}>{t.label} · {formatSoles(t.totalCents)}</option>)}</Select></Field>
            <ConfirmSubmit message="¿Unir esa cuenta con esta? Sus cargos pasarán a esta cuenta." size="sm" variant="outline" disabled={others.length < 2}>Unir cuentas</ConfirmSubmit></form>
        </section>
      )}

      {open && hasLive && dest.length > 0 && (
        <form action={chargeTabToAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3" data-testid="charge-to-form">
          <input type="hidden" name="accountId" value={accountId} />
          <Field label="Cargar toda la cuenta a (ludoteca, mesa o cumpleaños)"><Select name="target" className="w-80">{dest.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select></Field>
          <ConfirmSubmit message="¿Pasar toda esta cuenta a la cuenta elegida? Se cobrará junto con ella." size="sm" variant="outline">Cargar a esa cuenta</ConfirmSubmit>
        </form>
      )}

      {open && hasLive && (
        <form action={settleTabAction} id="cobrar" className="scroll-mt-4 space-y-3 rounded-lg border-2 border-primary/40 p-4" data-testid="settle-form">
          <input type="hidden" name="accountId" value={accountId} /><input type="hidden" name="key" value={randomUUID()} />
          <h2 className="font-semibold">Cobrar {formatSoles(total)}</h2>
          {!cash && <p className="text-sm text-warning-fg">No hay turno de caja abierto: <Link href="/cash-register" className="underline">abre el turno</Link> para cobrar.</p>}
          <PayLines methods={methods.map((m) => ({ code: m.code, label: m.label, requiresReference: m.requiresReference }))} totalCents={total} />
          <PromoFields />
          <VoucherFields />
          <Button size="lg" disabled={!cash} data-testid="settle-submit">Cobrar y cerrar la cuenta</Button>
        </form>
      )}
      {open && !hasLive && (
        <form action={closeEmptyTabAction} className="rounded-lg border border-border p-3"><input type="hidden" name="accountId" value={accountId} /><Button size="sm" variant="outline">Cerrar cuenta sin cobro</Button></form>
      )}
    </div>
  );
}
