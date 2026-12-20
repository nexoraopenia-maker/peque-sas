import Link from "next/link";
import { posProducts } from "@/lib/inventory/catalog";
import { randomUUID } from "node:crypto";
import { requirePermission, userCan } from "@/lib/rbac";
import { formatSoles } from "@/lib/billing/money";
import { getOpenSession } from "@/lib/billing/service";
import { openCashAction, posSaleAction } from "@/actions/cash";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { AutoRefresh } from "@/components/dashboard/auto-refresh";
import { tenantHasModule } from "@/lib/plans/modules";
import { PromoFields } from "@/components/dashboard/promo-fields";
import { PaymentFields } from "@/components/dashboard/payment-fields";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/db";
import { Field } from "@/components/ui/field";
import { posReady, listMethods } from "@/lib/pos/payments";
import { chargeTargets, tabDetail, tableMap } from "@/lib/pos/tabs";
import { cashierSessions } from "@/lib/pos/caja";
import { orderForCashier, parseView, safeSaleId, tableTitle } from "@/lib/pos/caja-pure";
import { TABLE_STATE_LABEL } from "@/lib/pos/orders-pure";
import { TablePicker } from "@/components/cash/table-picker";
import { TabCheckout } from "@/components/cash/tab-checkout";
import { SessionsBoard } from "@/components/cash/sessions-board";
import { ShiftClose } from "@/components/cash/shift-close";
import { formatLima } from "@/components/cash/format";
import { Badge } from "@/components/ui/badge";
import { ORIGIN_LABEL, cashAccountBoard } from "@/lib/accounts/board";
import { accountsReady } from "@/lib/accounts/service";
import { ChargeDrawer } from "@/components/accounts/charge-drawer";
import { settleAccountAction } from "@/actions/accounts";
import { STATE_LABEL, type SessionState } from "@/lib/playground/time";

export const dynamic = "force-dynamic";
const KIND = { PLAYGROUND: "Ludoteca", PREPAID_PACKAGE: "Cuponera", DAYCARE_FEE: "Mensualidad", POS: "Venta", RESERVATION_PAYMENT: "Reserva", WORKSHOP: "Taller" } as const;
const STATE_TONE: Record<SessionState, "success" | "warning" | "danger"> = { ACTIVE: "success", DUE_SOON: "warning", TIME_UP: "danger", EXCEEDED: "danger" };
const left = (m: number) => (m >= 0 ? `Restan ${m} min` : `Pasado ${-m} min`);
const sel = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const tabLink = (on: boolean) => `inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium ${on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`;

/**
 * Caja (V2-22). Dos vistas: «Cobrar» (por defecto: sesiones en tiempo de uso, mesas y cuentas abiertas, venta directa) y «Cierre de turno» (cuadre del efectivo,
 * ingresos/retiros del cajón y arqueo; sin indicadores de ventas ni gastos: eso es de Reportes y de Gastos). El cobro de una mesa es el de Cafetería (`settleTab`); el estado de la mesa se deriva de sus cuentas abiertas, así que
 * al cobrar vuelve sola a «Disponible».
 */
export default async function CashRegisterPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; vista?: string; mesa?: string; pedido?: string; venta?: string; cuenta?: string }> }) {
  const { user, tenantId } = await requirePermission("cash:use");
  const sp = await searchParams;
  const { e, ok, cuenta } = sp;     // `pedido` = cuenta de un pedido para llevar/mostrador (selector de mesas); `cuenta` = cuenta por cobrar (Ludoteca/apoderado/grupo/evento) que se resalta
  const view = parseView(sp.vista);
  const open = await getOpenSession(tenantId);
  const ventaId = safeSaleId(sp.venta);

  const header = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Caja</h1>
        <nav aria-label="Vistas de Caja" className="flex flex-wrap gap-2">
          <Link href="/cash-register" className={tabLink(view === "cobrar")} aria-current={view === "cobrar" ? "page" : undefined} data-testid="caja-tab-cobrar">Cobrar</Link>
          <Link href="/cash-register?vista=resumen" className={tabLink(view === "resumen")} aria-current={view === "resumen" ? "page" : undefined} data-testid="caja-tab-resumen">Cierre de turno</Link>
        </nav>
      </div>
      <ErrorBanner message={e} />
      <OkBanner message={ok} />
      {ventaId && ok && <p className="text-sm"><Link href={`/cash-register/sales/${ventaId}`} className="underline" data-testid="caja-sale-link">Ver comprobante o imprimir</Link></p>}
    </>
  );

  const openForm = !open && (
    <form action={openCashAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-4">
      <label className="text-sm">Sencillo inicial (S/) <Input name="opening" inputMode="decimal" defaultValue="0.00" required /></label>
      <Button>Abrir turno</Button>
      <p className="w-full text-sm text-muted-foreground">Sin turno abierto no se pueden registrar cobros.</p>
    </form>
  );

  if (view === "resumen") {
    return (
      <div className="space-y-6">
        {header}
        {openForm}
        <ShiftClose user={user} tenantId={tenantId} open={open} />
      </div>
    );
  }

  // ---------- Vista «Cobrar» ----------
  const modules = user.tenant?.modules;
  const hasPos = tenantHasModule(modules, "POS") && userCan(user, "pos:use") && (await posReady());
  const hasPlay = tenantHasModule(modules, "PLAYGROUND") && userCan(user, "playground:use");
  const hasInventory = tenantHasModule(modules, "INVENTORY");
  const map = hasPos ? await tableMap(tenantId) : { tables: [], loose: [] };
  const selTable = hasPos ? map.tables.find((t) => t.id === sp.mesa) ?? null : null;
  const selLoose = hasPos && !selTable ? map.loose.find((t) => t.accountId === sp.pedido) ?? null : null;
  const selTabs = selTable ? orderForCashier(selTable.tabs) : selLoose ? [selLoose] : [];
  // «Cuentas por cobrar» (V2-16): ludoteca (estadía + consumos), apoderado, grupo y evento. Una sola lista junto con las sesiones: cada menor aparece UNA vez, con su semáforo.
  const wantAccounts = hasPlay && (await accountsReady());
  const pendingAccounts = wantAccounts ? await cashAccountBoard(tenantId, { events: tenantHasModule(modules, "RESERVATIONS") }) : [];
  const chargeProducts = wantAccounts && hasInventory ? (await posProducts(tenantId)).map((p) => ({ id: p.id, name: p.name, priceCents: p.priceCents, stock: p.stock })) : [];
  const [sessions, products, sales, methods, targets, details] = await Promise.all([
    hasPlay ? cashierSessions(tenantId) : [],
    open && hasInventory ? posProducts(tenantId) : [],
    open ? db.sale.findMany({ where: { tenantId, cashRegisterSessionId: open.id }, orderBy: { createdAt: "desc" }, take: 5 }) : [],
    hasPos && selTabs.length > 0 ? listMethods(tenantId) : [],
    hasPos && selTabs.length > 0 ? chargeTargets(tenantId, modules) : [],
    Promise.all(selTabs.map((t) => tabDetail(tenantId, t.accountId))),
  ]);
  const payMethods = methods.map((m) => ({ code: m.code, label: m.label, requiresReference: m.requiresReference }));
  const openedBy = open ? await db.user.findFirst({ where: { id: open.openedById, tenantId }, select: { name: true } }) : null;
  const openAccounts = map.tables.reduce((n, t) => n + t.tabs.length, 0) + map.loose.length;

  return (
    <div className="space-y-6">
      {!sp.mesa && !sp.pedido && <AutoRefresh seconds={30} />}
      {header}
      {openForm}
      {open && <p className="text-sm text-muted-foreground" data-testid="caja-turno">Turno abierto desde {formatLima(open.openedAt)}{openedBy ? ` · ${openedBy.name}` : ""}. El cuadre del efectivo y el cierre están en <Link href="/cash-register?vista=resumen" className="underline">Cierre de turno</Link>.</p>}

      {hasPlay && (
        <section className="space-y-2" aria-label="Sesiones y cuentas por cobrar" data-testid="caja-sessions-section">
          <h2 className="font-semibold">Sesiones y cuentas por cobrar{sessions.length + pendingAccounts.filter((a) => !a.sessionId).length > 0 ? ` (${sessions.length + pendingAccounts.filter((a) => !a.sessionId).length})` : ""} <span className="text-xs font-normal text-muted-foreground">· el cobro cierra la cuenta una sola vez</span></h2>
          {/* sesiones sin tarjeta de cuenta (p. ej. antes de aplicar la migración de cuentas): la lista simple de siempre */}
          <SessionsBoard sessions={sessions.filter((x) => !pendingAccounts.some((a) => a.sessionId === x.id))} canOpen />
          {pendingAccounts.length > 0 && (
            <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2" data-testid="cash-accounts">
              {pendingAccounts.map((a) => {
                const live = a.sessionId ? sessions.find((x) => x.id === a.sessionId) : undefined;
                return (
                  <li key={a.id} id={`cuenta-${a.id}`} className={`scroll-mt-20 rounded-xl border bg-card p-4 ${cuenta === a.id ? "border-primary ring-2 ring-primary" : "border-border"}`} data-testid="cash-account" data-origin={a.origin}>
                    <div className="space-y-2" {...(live ? { "data-testid": "caja-session", "data-state": live.state } : {})}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0"><p className="text-lg leading-tight font-bold break-words">{a.title}</p>{a.guardianName && <p className="text-sm break-words text-muted-foreground">Apoderado: {a.guardianName}</p>}
                          {live && <p className="text-xs text-muted-foreground">Pulsera {live.bracelet} · {live.contractedMinutes} min · {left(live.remainingMin)}{live.estimateCents !== null ? ` · estimado ${formatSoles(live.estimateCents)}` : ""}</p>}</div>
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          <Badge tone={a.origin === "SESSION" ? "success" : a.origin === "EVENT" ? "warning" : "info"}>{ORIGIN_LABEL[a.origin]}</Badge>
                          {live && <Badge tone={STATE_TONE[live.state]}>{STATE_LABEL[live.state]}</Badge>}
                        </span>
                      </div>
                      <dl className="grid grid-cols-3 gap-2 text-sm">
                        {a.stayCents !== null && <div><dt className="text-xs text-muted-foreground">Estadía (a esta hora)</dt><dd className="font-semibold tabular-nums" data-testid="cash-stay">{formatSoles(a.stayCents)}</dd></div>}
                        <div><dt className="text-xs text-muted-foreground">Consumos</dt><dd className="font-semibold tabular-nums" data-testid="cash-consumption">{formatSoles(a.consumptionCents)}</dd></div>
                        <div><dt className="text-xs text-muted-foreground">Total</dt><dd className="text-lg font-extrabold tabular-nums" data-testid="cash-total">{formatSoles((a.stayCents ?? 0) + a.consumptionCents)}</dd></div>
                      </dl>
                      {a.pendingOrders.length > 0 && (
                        <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-sm text-warning-fg" data-testid="cash-pending-orders">
                          Hay {a.pendingOrders.length === 1 ? "un pedido" : `${a.pendingOrders.length} pedidos`} sin entregar (#{a.pendingOrders.slice(0, 5).join(", #")}): no se puede cobrar ni cerrar hasta entregarlos o cancelarlos en <Link href="/kitchen" className="underline">Cocina</Link>.
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <ChargeDrawer accountId={a.id} title={`${a.title} · ${ORIGIN_LABEL[a.origin]}`} products={chargeProducts} back="caja" />
                        {live && <Link href={`/playground/live?q=${encodeURIComponent(live.bracelet)}`} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border bg-background px-3 text-sm font-semibold hover:bg-muted" data-testid="caja-session-charge">Cobrar y dar salida</Link>}
                        {a.origin === "SESSION" && !live && a.sessionId && <Link href={`/playground/live#sesion-${a.sessionId}`} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border bg-background px-3 text-sm font-semibold hover:bg-muted" data-testid="cash-go-live">Cobrar salida (estadía + consumos)</Link>}
                        {a.origin === "EVENT" && a.reservationId && <Link href={`/reservations/${a.reservationId}`} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border bg-background px-3 text-sm font-semibold hover:bg-muted">Cobrar y cerrar el evento</Link>}
                      </div>
                      {(a.origin === "GUARDIAN" || a.origin === "GROUP") && a.lineCount > 0 && (
                        <form action={settleAccountAction} className="space-y-2 border-t border-border pt-2"><input type="hidden" name="accountId" value={a.id} /><input type="hidden" name="key" value={randomUUID()} /><input type="hidden" name="back" value="caja" />
                          <PromoFields withGuardian={!a.guardianName} /><PaymentFields />
                          <Button size="lg" className="min-h-11" disabled={a.pendingOrders.length > 0} data-testid="cash-settle">Cobrar y cerrar cuenta</Button></form>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {hasPos && (
        <section className="space-y-3" aria-label="Mesas y cuentas abiertas" data-testid="caja-mesas-section">
          <h2 className="font-semibold">Mesas y cuentas abiertas{openAccounts > 0 ? ` (${openAccounts})` : ""}</h2>
          <TablePicker tables={map.tables} loose={map.loose} selectedTableId={selTable?.id ?? null} selectedAccountId={selLoose?.accountId ?? null} />
          {selTable && selTabs.length === 0 && (
            <p className="rounded-lg border border-border p-3 text-sm" data-testid="caja-table-free">{tableTitle(selTable.name)} está {TABLE_STATE_LABEL[selTable.state].toLowerCase()}: no tiene cuentas por cobrar. <Link href={`/pos?mesa=${selTable.id}`} className="underline">Tomar un pedido</Link></p>
          )}
          {selTable && selTabs.length > 1 && <p className="text-sm text-muted-foreground">{tableTitle(selTable.name)} tiene {selTabs.length} cuentas abiertas: cóbralas por separado.</p>}
          {details.map((d) => d && <TabCheckout key={d.account.id} d={d} methods={payMethods} targets={targets} cashOpen={!!open} />)}
        </section>
      )}

      {open && hasInventory && (
        <section className="space-y-2" aria-label="Venta directa">
          <h2 className="font-semibold">Venta directa <span className="text-xs font-normal text-muted-foreground">(sin abrir cuenta)</span></h2>
          <form action={posSaleAction} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3">
            <input type="hidden" name="key" value={randomUUID()} />
            <Field label="Producto"><select name="productId" required className={sel}>{products.map((p) => <option key={p.id} value={p.id}>{p.name} · {formatSoles(p.priceCents)} ({p.stock})</option>)}</select></Field>
            <Field label="Cantidad"><input name="quantity" type="number" min="1" defaultValue={1} className={sel + " w-16"} /></Field>
            <PromoFields />
            <PaymentFields />
            <Button disabled={products.length === 0}>Cobrar</Button>
          </form>
        </section>
      )}

      {open && (
        <section className="space-y-2">
          <h2 className="font-semibold">Últimas ventas</h2>
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {sales.map((s) => (
              <li key={s.id} className="flex justify-between p-2"><Link href={`/cash-register/sales/${s.id}`} className="underline">{KIND[s.kind]} · {formatLima(s.createdAt)}</Link><span>{formatSoles(s.totalCents)}</span></li>
            ))}
            {sales.length === 0 && <li className="p-2 text-muted-foreground">Sin ventas en este turno.</li>}
          </ul>
        </section>
      )}
    </div>
  );
}
