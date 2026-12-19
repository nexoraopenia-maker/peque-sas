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

export const dynamic = "force-dynamic";
const KIND = { PLAYGROUND: "Ludoteca", PREPAID_PACKAGE: "Cuponera", DAYCARE_FEE: "Mensualidad", POS: "Venta", RESERVATION_PAYMENT: "Reserva", WORKSHOP: "Taller" } as const;
const sel = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const tabLink = (on: boolean) => `inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium ${on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`;

/**
 * Caja (V2-22). Dos vistas: «Cobrar» (por defecto: sesiones en tiempo de uso, mesas y cuentas abiertas, venta directa) y «Cierre de turno» (cuadre del efectivo,
 * ingresos/retiros del cajón y arqueo; sin indicadores de ventas ni gastos: eso es de Reportes y de Gastos). El cobro de una mesa es el de Cafetería (`settleTab`); el estado de la mesa se deriva de sus cuentas abiertas, así que
 * al cobrar vuelve sola a «Disponible».
 */
export default async function CashRegisterPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; vista?: string; mesa?: string; pedido?: string; venta?: string }> }) {
  const { user, tenantId } = await requirePermission("cash:use");
  const sp = await searchParams;
  const { e, ok } = sp;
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
        <section className="space-y-2" aria-label="Sesiones y tiempo de uso" data-testid="caja-sessions-section">
          <h2 className="font-semibold">Sesiones y tiempo de uso{sessions.length > 0 ? ` (${sessions.length})` : ""}</h2>
          <SessionsBoard sessions={sessions} canOpen />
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
