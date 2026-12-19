import Link from "next/link";
import { randomUUID } from "node:crypto";
import { expectedCash, formatSoles } from "@/lib/billing/money";
import { sessionTotals } from "@/lib/billing/service";
import { cashMovementAction } from "@/actions/pos";
import { movementsNet, movementsOf, movementsReady } from "@/lib/pos/drawer";
import { sessionAreas } from "@/lib/pos/report";
import { differenceLabel } from "@/lib/pos/payments-pure";
import { userCan } from "@/lib/rbac";
import { getCashierLimit } from "@/lib/expenses/service";
import { db } from "@/lib/db";
import { CloseCashForm } from "@/components/dashboard/close-cash-form";
import { ExpenseForm } from "@/components/dashboard/expense-form";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { formatLima } from "./format";

type Open = NonNullable<Awaited<ReturnType<typeof import("@/lib/billing/service").getOpenSession>>>;
const sel = "h-9 rounded-md border border-input bg-background px-2 text-sm";

/**
 * «Resumen y cierre» (V2-22): todo lo analítico y de arqueo que antes saturaba la pantalla de Caja — indicadores del turno, ventas por área, ingresos/retiros, gastos,
 * cierre con arqueo y turnos cerrados. El contenido y los cálculos son los de siempre (`expectedCash`, `CloseCashForm`, `closeCashSession`); solo cambió el lugar.
 */
export async function ShiftSummary({ user, tenantId, open }: { user: Parameters<typeof userCan>[0]; tenantId: string; open: Open | null }) {
  const [totals, history, users, mv, areas, mvReady] = await Promise.all([
    open ? sessionTotals(tenantId, open.id) : null,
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
  const lastDiff = history[0]?.differenceCents;
  const alert = history[0] && lastDiff != null && Math.abs(lastDiff) > 500
    ? await db.whatsAppMessage.findFirst({ where: { tenantId, purpose: "CASH_ALERT", relatedId: history[0].id }, orderBy: { createdAt: "desc" }, select: { status: true, errorDetail: true } })
    : null;
  const expected = open && totals ? expectedCash(open.openingBalanceCents, totals.cash, open.cashRefundsCents, open.cashExpensesCents, net) : 0;

  return (
    <div className="space-y-6" data-testid="caja-resumen">
      {lastDiff != null && Math.abs(lastDiff) > 500 && (
        <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg">
          El último cierre tuvo una diferencia de {formatSoles(lastDiff)} (mayor a S/ 5.00).{" "}
          {alert ? (alert.status === "FAILED" ? `El aviso por WhatsApp al propietario falló: ${alert.errorDetail ?? "error"}.` : "Se avisó al propietario por WhatsApp.") : "No se envió aviso por WhatsApp (WhatsApp no está activo o falta el teléfono del propietario)."}
        </p>
      )}
      {!open && <p className="text-sm text-muted-foreground">No hay un turno abierto. Ábrelo desde «Cobrar».</p>}

      {open && totals && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Turno abierto", `${formatLima(open.openedAt)} · ${who.get(open.openedById) ?? ""}`],
              ["Sencillo inicial", formatSoles(open.openingBalanceCents)],
              ["Efectivo esperado", formatSoles(expected)],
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
                  {movements.rows.map((m) => <li key={m.id} className="flex justify-between gap-2 p-2"><span>{m.type === "DEPOSIT" ? "Ingreso" : "Retiro"} · {m.reason} · {who.get(m.createdById) ?? ""} · {formatLima(m.createdAt)}</span><span>{m.type === "DEPOSIT" ? "+" : "−"}{formatSoles(m.amountCents)}</span></li>)}
                </ul>
              )}
            </section>
          )}

          {userCan(user, "expenses:record") && (
            <section className="space-y-2">
              <h2 className="font-semibold">Gasto del turno</h2>
              <ExpenseForm canManage={userCan(user, "expenses:manage")} back="/cash-register?vista=resumen" limitCents={await getCashierLimit(tenantId)} />
            </section>
          )}

          <CloseCashForm s={{ openingCents: open.openingBalanceCents, cashSalesCents: totals.cash, refundsCents: open.cashRefundsCents, expensesCents: open.cashExpensesCents, movementsNetCents: net, expectedCents: expected, yapePlinCents: totals.yapePlin, cardCents: totals.card, transferCents: totals.transfer, salesCount: totals.count, totalCents: totals.total }} />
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
                  <td className="p-2">{formatLima(h.closedAt)}</td><td>{who.get(h.closedById ?? "") ?? "—"}</td>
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
