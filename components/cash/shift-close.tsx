import Link from "next/link";
import { randomUUID } from "node:crypto";
import { expectedCash, formatSoles } from "@/lib/billing/money";
import { sessionTotals } from "@/lib/billing/service";
import { cashMovementAction } from "@/actions/pos";
import { movementsNet, movementsOf, movementsReady } from "@/lib/pos/drawer";
import { differenceLabel } from "@/lib/pos/payments-pure";
import { userCan } from "@/lib/rbac";
import { db } from "@/lib/db";
import { CloseCashForm } from "@/components/dashboard/close-cash-form";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { formatLima } from "./format";

type Open = NonNullable<Awaited<ReturnType<typeof import("@/lib/billing/service").getOpenSession>>>;
const sel = "h-9 rounded-md border border-input bg-background px-2 text-sm";

/**
 * «Cierre de turno» (V2-23): SOLO el cuadre del efectivo del cajón — sencillo inicial, efectivo cobrado, gastos pagados con el cajón, ingresos/retiros, efectivo esperado — y el arqueo
 * (contado, diferencia y cierre). Sin indicadores de ventas ni desgloses por medio o por área: eso es de Reportes y de «Caja por áreas». Los gastos NO se registran aquí sino en su módulo
 * (Gastos); aquí solo se ve cuánto sumaron del cajón, porque entran en el efectivo esperado. El cierre sigue guardando en el servidor todos los totales del turno (`closeCashSession`).
 */
export async function ShiftClose({ user, tenantId, open }: { user: Parameters<typeof userCan>[0]; tenantId: string; open: Open | null }) {
  const [totals, history, users, mv, mvReady] = await Promise.all([
    open ? sessionTotals(tenantId, open.id) : null,
    db.cashRegisterSession.findMany({ where: { tenantId, status: "CLOSED" }, orderBy: { closedAt: "desc" }, take: 10 }),
    db.user.findMany({ where: { tenantId }, select: { id: true, name: true } }),
    open ? movementsNet(db, tenantId, open.id) : null,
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
          <section className="space-y-2" aria-label="Cuadre del efectivo">
            <h2 className="font-semibold">Cuadre del efectivo <span className="text-xs font-normal text-muted-foreground">· turno abierto desde {formatLima(open.openedAt)} · {who.get(open.openedById) ?? ""}</span></h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["Sencillo inicial", formatSoles(open.openingBalanceCents)],
                ["Efectivo cobrado", formatSoles(totals.cash)],
                ["Gastos pagados del cajón", formatSoles(open.cashExpensesCents)],
                ...(mvReady ? [["Ingresos / retiros del cajón", `${formatSoles(mv?.depositsCents ?? 0)} / ${formatSoles(mv?.withdrawalsCents ?? 0)}`]] : []),
                ["Efectivo esperado", formatSoles(expected)],
              ].map(([k, v]) => (
                <div key={k} className="rounded-lg border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{k}</p><p className="text-lg font-bold">{v}</p></div>
              ))}
            </div>
            {userCan(user, "expenses:record") && <p className="text-sm text-muted-foreground">Los gastos se registran en <Link href="/expenses" className="underline" data-testid="caja-gastos-link">Gastos</Link>; los pagados con el efectivo del cajón entran en el esperado.</p>}
          </section>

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

          <CloseCashForm s={{ openingCents: open.openingBalanceCents, cashSalesCents: totals.cash, refundsCents: open.cashRefundsCents, expensesCents: open.cashExpensesCents, movementsNetCents: net, expectedCents: expected }} />
        </>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">Cierres anteriores</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground"><tr><th className="p-2">Cierre</th><th>Responsable</th><th>Esperado</th><th>Declarado</th><th>Diferencia</th></tr></thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id} className="border-t border-border">
                  <td className="p-2">{formatLima(h.closedAt)}</td><td>{who.get(h.closedById ?? "") ?? "—"}</td>
                  <td>{formatSoles(h.expectedCashCents ?? 0)}</td><td>{formatSoles(h.declaredCashCents ?? 0)}</td>
                  <td className={(h.differenceCents ?? 0) !== 0 ? "font-bold text-warning-fg" : ""}>{formatSoles(h.differenceCents ?? 0)} <span className="text-xs font-normal">{differenceLabel(h.differenceCents ?? 0).label}</span></td>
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
