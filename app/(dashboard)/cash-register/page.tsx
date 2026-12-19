import Link from "next/link";
import { posProducts } from "@/lib/inventory/catalog";
import { randomUUID } from "node:crypto";
import { requirePermission } from "@/lib/rbac";
import { expectedCash, formatSoles } from "@/lib/billing/money";
import { getOpenSession, sessionTotals } from "@/lib/billing/service";
import { openCashAction, posSaleAction } from "@/actions/cash";
import { cashMovementAction } from "@/actions/pos";
import { movementsNet, movementsOf, movementsReady } from "@/lib/pos/drawer";
import { sessionAreas } from "@/lib/pos/report";
import { differenceLabel } from "@/lib/pos/payments-pure";
import { userCan } from "@/lib/rbac";
import { CloseCashForm } from "@/components/dashboard/close-cash-form";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { ExpenseForm } from "@/components/dashboard/expense-form";

import { tenantHasModule } from "@/lib/plans/modules";
import { getCashierLimit } from "@/lib/expenses/service";
import { PromoFields } from "@/components/dashboard/promo-fields";
import { PaymentFields } from "@/components/dashboard/payment-fields";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/db";
import { Field } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { ORIGIN_LABEL, cashAccountBoard } from "@/lib/accounts/board";
import { accountsReady } from "@/lib/accounts/service";
import { ChargeDrawer } from "@/components/accounts/charge-drawer";
import { settleAccountAction } from "@/actions/accounts";

export const dynamic = "force-dynamic";
const when = (d: Date | null) => (d ? d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" }) : "—");
const KIND = { PLAYGROUND: "Ludoteca", PREPAID_PACKAGE: "Cuponera", DAYCARE_FEE: "Mensualidad", POS: "Venta", RESERVATION_PAYMENT: "Reserva", WORKSHOP: "Taller" } as const;

export default async function CashRegisterPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; cuenta?: string }> }) {
  const { user, tenantId } = await requirePermission("cash:use");
  const { e, ok, cuenta } = await searchParams;
  const open = await getOpenSession(tenantId);
  const modules = user.tenant?.modules;
  const wantAccounts = tenantHasModule(modules, "PLAYGROUND") && (await accountsReady());
  const pendingAccounts = wantAccounts ? await cashAccountBoard(tenantId, { events: tenantHasModule(modules, "RESERVATIONS") }) : [];
  const chargeProducts = wantAccounts && tenantHasModule(modules, "INVENTORY") ? (await posProducts(tenantId)).map((p) => ({ id: p.id, name: p.name, priceCents: p.priceCents, stock: p.stock })) : [];
  const [totals, sales, products, history, users, mv, areas, mvReady] = await Promise.all([
    open ? sessionTotals(tenantId, open.id) : null,
    open ? db.sale.findMany({ where: { tenantId, cashRegisterSessionId: open.id }, orderBy: { createdAt: "desc" }, take: 15 }) : [],
    posProducts(tenantId),
    db.cashRegisterSession.findMany({ where: { tenantId, status: "CLOSED" }, orderBy: { closedAt: "desc" }, take: 10 }),
    db.user.findMany({ where: { tenantId }, select: { id: true, name: true } }),
    open ? movementsNet(db, tenantId, open.id) : null,
    open ? sessionAreas(tenantId, open.id) : [],
    movementsReady(),
  ]);
  const movements = open && mvReady ? await movementsOf(db, tenantId, open.id) : null;
  const net = mv?.netCents ?? 0;
  const canAuthorize = userCan(user, "cash:authorize");
  const who = new Map(users.map((u) => [u.id, u.name]));
  const sel = "h-9 rounded-md border border-input bg-background px-2 text-sm";
  const lastDiff = history[0]?.differenceCents;
  const alert = history[0] && lastDiff != null && Math.abs(lastDiff) > 500
    ? await db.whatsAppMessage.findFirst({ where: { tenantId, purpose: "CASH_ALERT", relatedId: history[0].id }, orderBy: { createdAt: "desc" }, select: { status: true, errorDetail: true } })
    : null;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Caja</h1>
      <ErrorBanner message={e} />
      <OkBanner message={ok} />
      {lastDiff != null && Math.abs(lastDiff) > 500 && (
        <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg">
          El último cierre tuvo una diferencia de {formatSoles(lastDiff)} (mayor a S/ 5.00).{" "}
          {alert ? (alert.status === "FAILED" ? `El aviso por WhatsApp al propietario falló: ${alert.errorDetail ?? "error"}.` : "Se avisó al propietario por WhatsApp.") : "No se envió aviso por WhatsApp (WhatsApp no está activo o falta el teléfono del propietario)."}
        </p>
      )}

      {!open && (
        <form action={openCashAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-4">
          <label className="text-sm">Sencillo inicial (S/) <Input name="opening" inputMode="decimal" defaultValue="0.00" required /></label>
          <Button>Abrir turno</Button>
          <p className="w-full text-sm text-muted-foreground">Sin turno abierto no se pueden registrar cobros.</p>
        </form>
      )}

      {open && totals && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Turno abierto", `${when(open.openedAt)} · ${who.get(open.openedById) ?? ""}`],
              ["Sencillo inicial", formatSoles(open.openingBalanceCents)],
              ["Efectivo esperado", formatSoles(expectedCash(open.openingBalanceCents, totals.cash, open.cashRefundsCents, open.cashExpensesCents, net))],
              ["Ventas del turno", `${totals.count} · ${formatSoles(totals.total)}`],
              ["Efectivo", formatSoles(totals.cash)], ["Gastos del cajón", formatSoles(open.cashExpensesCents)], ...(mvReady ? [["Ingresos / retiros del cajón", `${formatSoles(mv?.depositsCents ?? 0)} / ${formatSoles(mv?.withdrawalsCents ?? 0)}`]] : []), ["Yape/Plin", formatSoles(totals.yapePlin)],
              ["Tarjeta", formatSoles(totals.card)], ["Transferencia", formatSoles(totals.transfer)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{k}</p><p className="text-lg font-bold">{v}</p></div>
            ))}
          </section>

          {areas.length > 0 && (
            <section className="space-y-1" aria-label="Ventas del turno por área" data-testid="session-areas">
              <h2 className="font-semibold">Ventas del turno por área <Link href="/cash-register/areas" className="text-xs font-normal underline">Ver periodos</Link></h2>
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{areas.map((a) => <li key={a.key} className="rounded-lg border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{a.label}</p><p className="text-lg font-bold">{formatSoles(a.cents)}</p></li>)}</ul>
            </section>
          )}

          {mvReady && canAuthorize && (
            <section className="space-y-2" aria-label="Ingresos y retiros de efectivo">
              <h2 className="font-semibold">Ingreso o retiro de efectivo del cajón</h2>
              <form action={cashMovementAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3" data-testid="cash-movement-form">
                <input type="hidden" name="key" value={randomUUID()} />
                <Field label="Operación"><select name="type" className={sel}><option value="WITHDRAWAL">Retiro</option><option value="DEPOSIT">Ingreso</option></select></Field>
                <Field label="Importe (S/)"><input name="amount" inputMode="decimal" required className={sel + " w-28"} /></Field>
                <Field label="Motivo"><input name="reason" required minLength={3} maxLength={120} className={sel + " w-64"} /></Field>
                <Button variant="outline">Registrar</Button>
              </form>
              {movements && movements.rows.length > 0 && (
                <ul className="divide-y divide-border rounded-lg border border-border text-sm" data-testid="cash-movements">
                  {movements.rows.map((m) => <li key={m.id} className="flex justify-between gap-2 p-2"><span>{m.type === "DEPOSIT" ? "Ingreso" : "Retiro"} · {m.reason} · {who.get(m.createdById) ?? ""} · {when(m.createdAt)}</span><span>{m.type === "DEPOSIT" ? "+" : "−"}{formatSoles(m.amountCents)}</span></li>)}
                </ul>
              )}
            </section>
          )}


          {pendingAccounts.length > 0 && (
            <section className="space-y-2" aria-label="Cuentas por cobrar" data-testid="cash-accounts">
              <h2 className="font-semibold">Cuentas y estadías por cobrar <span className="text-xs font-normal text-muted-foreground">({pendingAccounts.length}) · el cobro cierra la cuenta una sola vez</span></h2>
              <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {pendingAccounts.map((a) => (
                  <li key={a.id} id={`cuenta-${a.id}`} className={`scroll-mt-20 space-y-2 rounded-xl border bg-card p-4 ${cuenta === a.id ? "border-primary ring-2 ring-primary" : "border-border"}`} data-testid="cash-account" data-origin={a.origin}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0"><p className="text-lg leading-tight font-bold break-words">{a.title}</p>{a.guardianName && <p className="text-sm break-words text-muted-foreground">Apoderado: {a.guardianName}</p>}</div>
                      <Badge tone={a.origin === "SESSION" ? "success" : a.origin === "EVENT" ? "warning" : "info"} className="shrink-0">{ORIGIN_LABEL[a.origin]}</Badge>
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
                      {a.origin === "SESSION" && a.sessionId && <Link href={`/playground/live#sesion-${a.sessionId}`} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border bg-background px-3 text-sm font-semibold hover:bg-muted" data-testid="cash-go-live">Cobrar salida (estadía + consumos)</Link>}
                      {a.origin === "EVENT" && a.reservationId && <Link href={`/reservations/${a.reservationId}`} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border bg-background px-3 text-sm font-semibold hover:bg-muted">Cobrar y cerrar el evento</Link>}
                    </div>
                    {(a.origin === "GUARDIAN" || a.origin === "GROUP") && a.lineCount > 0 && (
                      <form action={settleAccountAction} className="space-y-2 border-t border-border pt-2"><input type="hidden" name="accountId" value={a.id} /><input type="hidden" name="key" value={randomUUID()} /><input type="hidden" name="back" value="caja" />
                        <PromoFields withGuardian={!a.guardianName} /><PaymentFields />
                        <Button size="lg" className="min-h-11" disabled={a.pendingOrders.length > 0} data-testid="cash-settle">Cobrar y cerrar cuenta</Button></form>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {tenantHasModule(user.tenant?.modules, "INVENTORY") && (
          <section className="space-y-2">
            <h2 className="font-semibold">Venta de productos</h2>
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

          {userCan(user, "expenses:record") && (
            <section className="space-y-2">
              <h2 className="font-semibold">Gasto del turno</h2>
              <ExpenseForm canManage={userCan(user, "expenses:manage")} back="/cash-register" limitCents={await getCashierLimit(tenantId)} />
            </section>
          )}

          <section className="space-y-2">
            <h2 className="font-semibold">Últimas ventas</h2>
            <ul className="divide-y divide-border rounded-lg border border-border text-sm">
              {sales.map((s) => (
                <li key={s.id} className="flex justify-between p-2"><Link href={`/cash-register/sales/${s.id}`} className="underline">{KIND[s.kind]} · {when(s.createdAt)}</Link><span>{formatSoles(s.totalCents)}</span></li>
              ))}
              {sales.length === 0 && <li className="p-2 text-muted-foreground">Sin ventas en este turno.</li>}
            </ul>
          </section>

          <CloseCashForm s={{ openingCents: open.openingBalanceCents, cashSalesCents: totals.cash, refundsCents: open.cashRefundsCents, expensesCents: open.cashExpensesCents, movementsNetCents: net, expectedCents: expectedCash(open.openingBalanceCents, totals.cash, open.cashRefundsCents, open.cashExpensesCents, net), yapePlinCents: totals.yapePlin, cardCents: totals.card, transferCents: totals.transfer, salesCount: totals.count, totalCents: totals.total }} />
        </>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">Turnos cerrados</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground"><tr><th className="p-2">Cierre</th><th>Responsable</th><th>Esperado</th><th>Declarado</th><th>Diferencia</th><th>Efectivo</th><th>Yape/Plin</th><th>Tarjeta</th><th>Transf.</th></tr></thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id} className="border-t border-border">
                  <td className="p-2">{when(h.closedAt)}</td><td>{who.get(h.closedById ?? "") ?? "—"}</td>
                  <td>{formatSoles(h.expectedCashCents ?? 0)}</td><td>{formatSoles(h.declaredCashCents ?? 0)}</td>
                  <td className={(h.differenceCents ?? 0) !== 0 ? "font-bold text-warning-fg" : ""}>{formatSoles(h.differenceCents ?? 0)} <span className="text-xs font-normal">{differenceLabel(h.differenceCents ?? 0).label}</span></td>
                  <td>{formatSoles(h.cashSalesCents ?? 0)}</td><td>{formatSoles(h.yapePlinSalesCents ?? 0)}</td><td>{formatSoles(h.cardSalesCents ?? 0)}</td><td>{formatSoles(h.transferSalesCents ?? 0)}</td>
                </tr>
              ))}
              {history.length === 0 && <tr><td className="p-2 text-muted-foreground">Sin cierres.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
