import Link from "next/link";
import { randomUUID } from "node:crypto";
import { requireModule, requirePermission } from "@/lib/rbac";
import { hasPermission } from "@/lib/rbac/permissions";
import { tenantHasModule } from "@/lib/plans/modules";
import { tenantDb } from "@/lib/db/tenant";
import { formatSoles } from "@/lib/billing/money";
import { getOpenSession } from "@/lib/billing/service";
import { accountsReady, ACCOUNTS_HINT, listStandaloneAccounts } from "@/lib/accounts/service";
import { KIND_LABEL, chargedCents, type AccountKind } from "@/lib/accounts/pure";
import { addAccountLineAction, closeEmptyAccountAction, openAccountAction, settleAccountAction, voidAccountLineAction } from "@/actions/accounts";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { PaymentFields } from "@/components/dashboard/payment-fields";
import { PromoFields } from "@/components/dashboard/promo-fields";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";

export const dynamic = "force-dynamic";
const when = (d: Date | null) => (d ? d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" }) : "—");

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const mu = await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("cash:use");
  const { e, ok } = await searchParams;
  const canVoid = hasPermission(user.role, "cash:use");
  const hasInventory = tenantHasModule(mu.tenant?.modules, "INVENTORY");
  const [ready, open, closed, openCash, products] = await Promise.all([
    accountsReady(), listStandaloneAccounts(tenantId, "OPEN"), listStandaloneAccounts(tenantId, "CLOSED"), getOpenSession(tenantId),
    hasInventory ? tenantDb(tenantId).product.findMany({ where: { isActive: true, stock: { gt: 0 } }, orderBy: { name: "asc" } }) : [],
  ]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Cuentas de consumo</h1>
        <Link href="/playground/live" className="text-sm underline">← Ludoteca en vivo</Link>
      </div>
      <p className="text-sm text-muted-foreground">Abre una cuenta para un apoderado o un grupo, carga gaseosas, golosinas o extras durante su estadía (el inventario se descuenta al cargar) y cóbrala toda junta al final. Los menores con sesión abierta tienen su cuenta en la pantalla en vivo y se cobra con su salida.</p>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning" data-testid="accounts-migration-warning">{ACCOUNTS_HINT}.</Alert>}
      {ready && !openCash && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg">No hay turno de caja abierto: se pueden cargar consumos, pero no cobrar. <Link href="/cash-register" className="underline">Abrir turno</Link></p>}

      {ready && (
        <form action={openAccountAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-4" data-testid="open-account-form">
          <Field label="Tipo"><Select name="kind" className="w-36"><option value="GUARDIAN">Apoderado</option><option value="GROUP">Grupo</option></Select></Field>
          <Field label="Nombre de la cuenta"><Input name="label" maxLength={120} placeholder="Familia Pérez, mesa 3…" className="w-56" /></Field>
          <Field label="DNI o teléfono del apoderado"><Input name="guardian" maxLength={20} className="w-48" autoComplete="off" /></Field>
          <Button>Abrir cuenta</Button>
        </form>
      )}

      <ul className="grid gap-3 md:grid-cols-2">
        {open.map((a) => {
          const live = a.lines.filter((l) => !l.voidedAt);
          const total = chargedCents(a.lines);
          return (
            <li key={a.id} className="space-y-2 rounded-lg border border-border p-4" data-testid="account-card">
              <div className="flex items-center justify-between"><p className="font-medium">{a.label} <span className="text-xs text-muted-foreground">{KIND_LABEL[a.kind as AccountKind]} · desde {when(a.openedAt)}</span></p></div>
              <ul className="space-y-1 text-sm">
                {live.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-2"><span>{l.description} × {l.quantity} · {formatSoles(l.totalCents)}</span>
                    {canVoid && (
                      <form action={voidAccountLineAction} className="flex items-center gap-1"><input type="hidden" name="lineId" value={l.id} /><input type="hidden" name="ctx" value="accounts" />
                        <label className="flex items-center gap-1 text-xs"><span>Motivo</span><Input name="reason" required minLength={3} maxLength={120} className="h-7 w-32 text-xs" /></label><Button size="sm" variant="outline" className="h-7">Anular</Button></form>
                    )}
                  </li>
                ))}
                {live.length === 0 && <li className="text-muted-foreground">Sin cargos todavía.</li>}
              </ul>
              {hasInventory && products.length > 0 && (
                <form action={addAccountLineAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="accountId" value={a.id} /><input type="hidden" name="mode" value="product" /><input type="hidden" name="key" value={randomUUID()} />
                  <Field label="Producto"><Select name="productId" className="w-52">{products.map((p) => <option key={p.id} value={p.id}>{p.name} · {formatSoles(p.priceCents)} ({p.stock})</option>)}</Select></Field>
                  <Field label="Cant."><Input name="quantity" type="number" min="1" max="1000" defaultValue={1} className="w-16" /></Field>
                  <Button size="sm" variant="outline">Cargar producto</Button></form>
              )}
              <form action={addAccountLineAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="accountId" value={a.id} /><input type="hidden" name="mode" value="extra" /><input type="hidden" name="key" value={randomUUID()} />
                <Field label="Cargo libre"><Input name="description" required minLength={3} maxLength={160} placeholder="Servicio o extra" className="w-40" /></Field>
                <Field label="Importe (S/)"><Input name="amount" inputMode="decimal" required className="w-24" /></Field>
                <Field label="Cant."><Input name="quantity" type="number" min="1" max="1000" defaultValue={1} className="w-16" /></Field>
                <Button size="sm" variant="outline">Cargar</Button></form>
              <p className="flex justify-between border-t border-border pt-1 font-semibold"><span>Total a cobrar</span><span data-testid="account-total">{formatSoles(total)}</span></p>
              {live.length > 0 ? (
                <form action={settleAccountAction} className="space-y-2"><input type="hidden" name="accountId" value={a.id} /><input type="hidden" name="key" value={randomUUID()} />
                  <PromoFields withGuardian={!a.guardianId} />
                  <PaymentFields />
                  <Button size="sm" disabled={!openCash}>Cobrar y cerrar cuenta</Button></form>
              ) : (
                <form action={closeEmptyAccountAction}><input type="hidden" name="accountId" value={a.id} /><ConfirmSubmit size="sm" variant="outline" message="¿Cerrar esta cuenta sin cobro? No tiene cargos.">Cerrar sin cobro</ConfirmSubmit></form>
              )}
            </li>
          );
        })}
      </ul>
      {ready && open.length === 0 && <p className="text-sm text-muted-foreground">No hay cuentas abiertas.</p>}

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
