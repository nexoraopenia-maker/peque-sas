import Link from "next/link";
import { posProducts } from "@/lib/inventory/catalog";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";

import { tenantHasModule } from "@/lib/plans/modules";
import { formatSoles } from "@/lib/billing/money";
import { getOpenSession } from "@/lib/billing/service";
import { accountsReady, ACCOUNTS_HINT, listStandaloneAccounts } from "@/lib/accounts/service";
import { ORIGIN_LABEL, openAccountBoard } from "@/lib/accounts/board";
import { ChargeDrawer } from "@/components/accounts/charge-drawer";
import { chargedCents } from "@/lib/accounts/pure";
import { closeEmptyAccountAction, openAccountAction } from "@/actions/accounts";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";

export const dynamic = "force-dynamic";
const when = (d: Date | null) => (d ? d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" }) : "—");

const ORIGIN_TONE = { SESSION: "success", GUARDIAN: "info", GROUP: "info", EVENT: "warning" } as const;
const hm = (d: Date | null) => (d ? d.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Lima" }) : "—");

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const mu = await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("cash:use");
  const { e, ok } = await searchParams;
  const hasInventory = tenantHasModule(mu.tenant?.modules, "INVENTORY");
  const [ready, board, closed, openCash, products] = await Promise.all([
    accountsReady(), openAccountBoard(tenantId), listStandaloneAccounts(tenantId, "CLOSED"), getOpenSession(tenantId),
    hasInventory ? posProducts(tenantId) : [],
  ]);
  const chargeProducts = products.map((p) => ({ id: p.id, name: p.name, priceCents: p.priceCents, stock: p.stock }));
  const canEvents = tenantHasModule(mu.tenant?.modules, "RESERVATIONS") && userCan(user, "reservations:write");
  const cards = board.filter((c) => c.origin !== "EVENT" || canEvents);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Cuentas de consumo</h1>
        <Link href="/playground/live" className="text-sm underline">← Ludoteca en vivo</Link>
      </div>
      <p className="text-sm text-muted-foreground">Cada niño que ingresa a la ludoteca tiene su cuenta abierta desde el primer minuto. Carga gaseosas, golosinas o extras (el inventario se descuenta al cargar) y cóbralos en Caja junto con su salida.</p>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning" data-testid="accounts-migration-warning">{ACCOUNTS_HINT}.</Alert>}
      {ready && !openCash && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg">No hay turno de caja abierto: se pueden cargar consumos, pero no cobrar. <Link href="/cash-register" className="underline">Abrir turno</Link></p>}

      {ready && (
        <details className="rounded-lg border border-border" data-testid="open-account-details">
          <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold marker:content-none hover:bg-muted">+ Abrir cuenta de apoderado o grupo</summary>
          <form action={openAccountAction} className="flex flex-wrap items-end gap-2 border-t border-border p-4" data-testid="open-account-form">
            <Field label="Tipo"><select name="kind" className="h-11 w-36 rounded-md border border-input bg-background px-2 text-sm"><option value="GUARDIAN">Apoderado</option><option value="GROUP">Grupo</option></select></Field>
            <Field label="Nombre de la cuenta"><Input name="label" maxLength={120} placeholder="Familia Pérez, mesa 3…" className="h-11 w-56" /></Field>
            <Field label="DNI o teléfono del apoderado"><Input name="guardian" maxLength={20} className="h-11 w-48" autoComplete="off" /></Field>
            <Button size="lg" className="min-h-11">Abrir cuenta</Button>
          </form>
        </details>
      )}

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="account-board">
        {cards.map((a) => (
          <li key={a.id} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm" data-testid="account-card" data-origin={a.origin}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0"><p className="text-lg leading-tight font-bold break-words" data-testid="account-title">{a.title}</p>
                {a.guardianName && <p className="text-sm break-words text-muted-foreground">Apoderado: {a.guardianName}</p>}</div>
              <Badge tone={ORIGIN_TONE[a.origin]} className="shrink-0" data-testid="account-origin">{ORIGIN_LABEL[a.origin]}</Badge>
            </div>
            <p className="text-sm text-muted-foreground" data-testid="account-times">
              {a.checkInAt ? <>Ingreso <b className="text-foreground">{hm(a.checkInAt)}</b> · Salida prevista <b className="text-foreground">{hm(a.plannedOutAt)}</b></> : a.eventWhen ? <>Evento <b className="text-foreground">{a.eventWhen}</b></> : <>Abierta desde <b className="text-foreground">{when(a.openedAt)}</b></>}
            </p>
            <p className="flex items-baseline justify-between border-t border-border pt-2"><span className="text-sm text-muted-foreground">{a.lineCount} cargo{a.lineCount === 1 ? "" : "s"}</span><span className="text-2xl font-extrabold tabular-nums" data-testid="account-total">{formatSoles(a.totalCents)}</span></p>
            <div className="flex flex-wrap gap-2">
              <ChargeDrawer accountId={a.id} title={`${a.title} · ${ORIGIN_LABEL[a.origin]}`} products={chargeProducts} />
              <Link href={`/cash-register?cuenta=${a.id}#cuenta-${a.id}`} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border bg-background px-3 text-sm font-semibold whitespace-nowrap hover:bg-muted" data-testid="go-cash">Ir a cobrar en Caja</Link>
            </div>
            {(a.origin === "GUARDIAN" || a.origin === "GROUP") && a.lineCount === 0 && (
              <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Más acciones</summary>
                <form action={closeEmptyAccountAction} className="mt-2"><input type="hidden" name="accountId" value={a.id} /><ConfirmSubmit size="sm" variant="outline" message="¿Cerrar esta cuenta sin cobro? No tiene cargos.">Cerrar sin cobro</ConfirmSubmit></form></details>
            )}
          </li>
        ))}
      </ul>
      {ready && cards.length === 0 && <p className="text-sm text-muted-foreground">No hay cuentas abiertas. Se abren solas al registrar el ingreso de un niño.</p>}

      {closed.length > 0 && (
        <section className="space-y-2" aria-labelledby="closed-h">
          <h2 id="closed-h" className="font-semibold">Cerradas recientemente</h2>
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {closed.map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-2 p-2"><span>{a.label} · {when(a.closedAt)}</span>
                <span>{formatSoles(chargedCents(a.lines))}{a.saleId ? <> · <Link href={`/cash-register/sales/${a.saleId}`} className="underline">ver venta</Link></> : " · sin cobro"}</span></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
